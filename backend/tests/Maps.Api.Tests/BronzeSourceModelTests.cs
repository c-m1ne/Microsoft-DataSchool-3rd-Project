// 2026-11-23(Mon) [Fabric Bronze columns must reach the existing single and all-column recommendation paths] added mocked-model tests for Bronze source previews
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Azure.Core;
using Maps.Api.Data;
using Maps.Api.Endpoints;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Xunit;

namespace Maps.Api.Tests;

public sealed class BronzeSourceModelTests
{
    static readonly string[] Names = ["inbound_type", .. Enumerable.Range(2, 21).Select(i => $"FABRIC_FIELD_{i}")];

    sealed class ModelHandler(string content) : HttpMessageHandler
    {
        public int Count { get; private set; }
        public string? Body { get; private set; }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Count++;
            Body = await request.Content!.ReadAsStringAsync(token);
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(content) };
        }
    }

    sealed class SyntheticCredential : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext requestContext, CancellationToken cancellationToken) => new("synthetic", DateTimeOffset.UtcNow.AddHours(1));
        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext requestContext, CancellationToken cancellationToken) => new(GetToken(requestContext, cancellationToken));
    }

    static string Reply(object content) => JsonSerializer.Serialize(new { choices = new[] { new { message = new { content = JsonSerializer.Serialize(content) } } } });

    sealed record Prepared(WebApplicationFactory<Program> App, HttpClient Client, string PreviewId, string Batch, string File, string Revision);

    static async Task<Prepared> Prepare(ModelHandler handler, string database)
    {
        var fabric = new FabricStartTests.FakeFabric();
        var bronze = new BronzeResultTests.FakeBronze();
        var schema = new BronzeSourceTests.FakeSchemaReader();
        var app = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["DirectSourceCsv:Enabled"] = "true",
                ["DirectSourceCsv:AllowDevelopmentAuth"] = "true",
                ["Ai:OpenAiEnabled"] = "true",
                ["Ai:OpenAiEndpoint"] = "https://synthetic-openai.openai.azure.com",
                ["Ai:OpenAiDeployment"] = "synthetic-deployment",
            }))
            .ConfigureTestServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase(database));
                s.AddSingleton<IFabricGateway>(fabric);
                s.AddSingleton<IBronzeReader>(bronze);
                s.AddSingleton<ISourceSchemaReader>(schema);
                s.AddSingleton<TokenCredential>(new SyntheticCredential());
                s.AddHttpClient("maps-openai").ConfigurePrimaryHttpMessageHandler(() => handler);
            }));
        HttpClient As(string role)
        {
            var c = app.CreateClient();
            c.DefaultRequestHeaders.Add("X-Dev-Role", role);
            return c;
        }
        await As("admin").PostAsJsonAsync("/api/companies", new { name = "모델소스", industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] });
        var members = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        var companyId = members.EnumerateArray().First(t => t.GetProperty("company").GetString() == "모델소스").GetProperty("id").GetString()!;
        var batch = JsonDocument.Parse(await (await As("requester").PostAsJsonAsync("/api/batches", new { companyId })).Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetString()!;
        await As("requester").PostAsync($"/api/batches/{batch}/upload/complete", null);
        await As("admin").PostAsync($"/api/batches/{batch}/start", null);
        fabric.Run = new("succeeded", DateTime.UtcNow, DateTime.UtcNow, null, []);

        var file = Guid.NewGuid().ToString("D");
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            db.BatchFiles.Add(new Maps.Api.Domain.BatchFile { Id = Guid.Parse(file), BatchId = Guid.Parse(batch), Name = "synthetic_source.csv", OriginalName = "synthetic_source.csv", Format = "CSV" });
            await db.SaveChangesAsync();
        }
        var table = "bronze_file_" + file.Replace("-", "");
        bronze.Tables = [new BronzeTableInfo(table, "synthetic_source.csv", 1000, Names)];
        var hash = SourceSchemaEvaluator.SchemaHash(Names.Select((n, i) => (i + 1, n, "string")));
        schema.Registry[file] = new([new(file, "schema-m", hash)],
            Names.Select((n, i) => new SchemaDefinitionRow("schema-m", hash, Names.Length, i + 1, n, "string", true)).ToList(),
            Names.Select((n, i) => new TypeInferenceRow(batch, file, "schema-m", i + 1, n, "string", "STRING", "SUCCESS")).ToList());

        var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Role", "admin");
        client.DefaultRequestHeaders.Add("X-Dev-Oid", Guid.NewGuid().ToString());
        var analysis = await client.PostAsJsonAsync("/api/ai-validation/bronze-sources/analysis", new { batchId = batch, fileId = file });
        analysis.EnsureSuccessStatusCode();
        var preview = await analysis.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("fabric_bronze", preview.GetProperty("mode").GetString());
        return new(app, client, preview.GetProperty("previewId").GetString()!, batch, file, preview.GetProperty("revision").GetString()!);
    }

    [Fact]
    public async Task All_column_request_sends_every_fabric_column_to_one_model_call()
    {
        var handler = new ModelHandler(Reply(new { recommendations = Names.Select((n, i) => new { sourceId = $"column-{i + 1}", status = "suggested", term = $"합성용어{i + 1}", reason = "synthetic" }) }));
        var (app, client, previewId, batch, file, revision) = await Prepare(handler, "bronze-model-all");
        using (app)
        {
            var response = await client.PostAsJsonAsync("/api/ai-validation/source-csv/assistant",
                new { previewId, sourceId = "__all__", candidateId = (string?)null, text = "전체 컬럼 추천해줘" });
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(22, payload.GetProperty("bulkRecommendations").GetArrayLength());
            Assert.Equal(1, handler.Count);
            Assert.All(Names, n => Assert.Contains(n, handler.Body));

            // 22 suggestions were returned, but only the two the reviewer applies enter the draft; nothing is approved automatically.
            var applied = payload.GetProperty("bulkRecommendations").EnumerateArray().Take(2).ToArray();
            var draft = await Draft(client, batch, file, revision, applied.Select((item, n) =>
                (item.GetProperty("sourceId").GetString()!, $"APPLIED_{n + 1}", item.GetProperty("term").GetString()!)).ToArray());
            Assert.Equal(2, draft.GetProperty("targetDraft").GetProperty("columns").GetArrayLength());
            Assert.Equal(20, draft.GetProperty("mapping").GetProperty("unmappedSourceIds").GetArrayLength());
            Assert.False(draft.GetProperty("targetDraft").GetProperty("confirmed").GetBoolean());
            Assert.False(draft.GetProperty("approvalEligible").GetBoolean());
        }
    }

    [Fact]
    public async Task Single_request_stays_single_on_fabric_columns()
    {
        var handler = new ModelHandler(Reply(new { status = "suggested", sourceId = "column-1", term = "상담 인입 유형", reason = "synthetic" }));
        var (app, client, previewId, batch, file, revision) = await Prepare(handler, "bronze-model-single");
        using (app)
        {
            var response = await client.PostAsJsonAsync("/api/ai-validation/source-csv/assistant",
                new { previewId, sourceId = "__single__", candidateId = (string?)null, text = "인바운드 추천해줘" });
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("column-1", payload.GetProperty("singleSourceId").GetString());
            Assert.Equal("inbound_type", payload.GetProperty("singleSourceName").GetString());
            Assert.False(payload.TryGetProperty("bulkRecommendations", out _));
            Assert.Equal(1, handler.Count);
            using var sent = JsonDocument.Parse(handler.Body!);
            using var context = JsonDocument.Parse(sent.RootElement.GetProperty("messages")[1].GetProperty("content").GetString()!);
            Assert.Equal(22, context.RootElement.GetProperty("sourceColumns").GetArrayLength());
            Assert.Contains("FABRIC_FIELD_22", handler.Body);

            // META column -> AI recommendation -> reviewed Target draft bound to the same Source column and schema revision.
            var draft = await Draft(client, batch, file, revision, [("column-1", "INBOUND_TYPE", payload.GetProperty("suggestedTerm").GetString()!)]);
            var column = Assert.Single(draft.GetProperty("targetDraft").GetProperty("columns").EnumerateArray());
            Assert.Equal("column-1", column.GetProperty("sourceId").GetString());
            Assert.Equal("상담 인입 유형", column.GetProperty("logicalName").GetString());
            Assert.Equal(revision, draft.GetProperty("revision").GetString());
            Assert.Equal(file, draft.GetProperty("source").GetProperty("fileId").GetString());
            Assert.Equal("candidate", draft.GetProperty("mapping").GetProperty("targets")[0].GetProperty("status").GetString());
        }
    }

    static async Task<JsonElement> Draft(HttpClient client, string batch, string file, string revision, (string SourceId, string Name, string Term)[] picks)
    {
        var response = await client.PostAsJsonAsync("/api/ai-validation/bronze-sources/analysis", new
        {
            batchId = batch, fileId = file,
            draft = new { sourceRevision = revision, selections = picks.Select(p => new { sourceId = p.SourceId, candidateId = (string?)null,
                name = p.Name, type = "string", version = (string?)null, aiTerm = p.Term, reviewAcknowledged = true }).ToArray() },
        });
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }
}
