using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Maps.Api.Data;
using Maps.Api.Domain;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Maps.Api.Tests;

public sealed class MappingWebPreviewEndpointTests
{
    private const string RequestId = "synthetic-request";
    private const string CustomerId = "synthetic-customer";
    private const string ProjectId = "synthetic-project";
    private const string PipelineBatchId = "synthetic-source-batch";
    private const string MetadataVersion = "synthetic-meta-v1";
    private const string TargetVersion = "synthetic-target-v1";
    private const string ResultVersion = "result-v1";
    private const string DictionaryVersion = "synthetic-dictionary-v1";
    private const string RulesVersion = "exact-alias-concept-type-v1";
    private static readonly string InputFingerprint = new('a', 64);
    private static readonly string ResultFingerprint = new('b', 64);

    [Fact]
    public async Task Authorized_reviewers_can_read_only_the_pinned_mapping_preview()
    {
        await using var fixture = await Fixture.CreateAsync();
        using var admin = fixture.Client("admin");
        using var viewer = fixture.Client("viewer");
        using var requester = fixture.Client("requester");
        using var anonymous = fixture.App.CreateClient();
        foreach (var client in new[] { admin, viewer })
        {
            using var response = await client.GetAsync(fixture.Route);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("no-store", response.Headers.CacheControl?.ToString());
            var result = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("read_only_review", result.GetProperty("status").GetString());
            Assert.False(result.GetProperty("modelUsed").GetBoolean());
            Assert.False(result.GetProperty("sourceAuthorityVerified").GetBoolean());
            Assert.False(result.GetProperty("targetAuthorityVerified").GetBoolean());
            Assert.False(result.GetProperty("approvalEligible").GetBoolean());
            Assert.False(result.GetProperty("executionAllowed").GetBoolean());
            Assert.Equal("synthetic-source", result.GetProperty("rows")[0].GetProperty("source").GetProperty("columnId").GetString());
            Assert.Single(result.GetProperty("rows")[0].GetProperty("candidates").EnumerateArray());
            Assert.False(result.TryGetProperty("input", out _));
        }
        using var denied = await requester.GetAsync(fixture.Route);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        using var unauthenticated = await anonymous.GetAsync(fixture.Route);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthenticated.StatusCode);
    }

    [Fact]
    public async Task Modified_artifact_fails_pinned_checksum()
    {
        await using var fixture = await Fixture.CreateAsync();
        await File.AppendAllTextAsync(fixture.FilePath, " ");
        using var client = fixture.Client("admin");
        using var response = await client.GetAsync(fixture.Route);
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var json = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("MAPPING_PREVIEW_REVISION_CONFLICT", json.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Matching_checksum_does_not_bypass_source_scope_or_extra_field_validation()
    {
        var forged = Preview();
        forged["scope"]!["batchId"] = "other-source-batch";
        await using var wrongScope = await Fixture.CreateAsync(forged);
        using var first = wrongScope.Client("admin");
        using var response = await first.GetAsync(wrongScope.Route);
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);

        var injected = Preview();
        injected["rows"]![0]!["source"]!["rawRecord"] = "synthetic-private-value";
        await using var extra = await Fixture.CreateAsync(injected);
        using var second = extra.Client("admin");
        using var secondResponse = await second.GetAsync(extra.Route);
        Assert.Equal(HttpStatusCode.Conflict, secondResponse.StatusCode);
    }

    [Fact]
    public async Task Unapproved_mapping_or_model_claims_are_rejected_even_with_matching_checksum()
    {
        var unapproved = Preview();
        unapproved["approvalEligible"] = true;
        await using var firstFixture = await Fixture.CreateAsync(unapproved);
        using var first = firstFixture.Client("admin");
        using var firstResponse = await first.GetAsync(firstFixture.Route);
        Assert.Equal(HttpStatusCode.Conflict, firstResponse.StatusCode);

        var modelClaim = Preview();
        modelClaim["modelUsed"] = true;
        await using var secondFixture = await Fixture.CreateAsync(modelClaim);
        using var second = secondFixture.Client("admin");
        using var secondResponse = await second.GetAsync(secondFixture.Route);
        Assert.Equal(HttpStatusCode.Conflict, secondResponse.StatusCode);
    }

    [Fact]
    public async Task Feature_is_disabled_by_default_and_unbound_company_fails_closed()
    {
        await using var disabled = await Fixture.CreateAsync(enabled: false);
        using var client = disabled.Client("admin");
        using var response = await client.GetAsync(disabled.Route);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);

        await using var wrongCompany = await Fixture.CreateAsync(wrongCompany: true);
        using var another = wrongCompany.Client("admin");
        using var rejected = await another.GetAsync(wrongCompany.Route);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, rejected.StatusCode);
    }

    [Fact]
    public async Task No_published_artifact_returns_no_content_instead_of_invented_candidates()
    {
        await using var fixture = await Fixture.CreateAsync(writeArtifact: false);
        using var client = fixture.Client("admin");
        using var response = await client.GetAsync(fixture.Route);
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
    }

    private static JsonNode Preview() => JsonNode.Parse("""
        {
          "schemaVersion":"maps-mapping-web-preview-1",
          "status":"read_only_review",
          "scope":{"customerId":"synthetic-customer","projectId":"synthetic-project",
            "batchId":"synthetic-source-batch","requestId":"synthetic-request"},
          "inputFingerprint":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "resultFingerprint":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          "resultVersion":"result-v1",
          "metadataVersion":"synthetic-meta-v1",
          "targetVersion":"synthetic-target-v1",
          "dictionaryVersion":"synthetic-dictionary-v1",
          "rulesVersion":"exact-alias-concept-type-v1",
          "modelUsed":false,"azureSearchUsed":false,"sourceAuthorityVerified":false,
          "targetAuthorityVerified":false,"reviewRequired":true,"approvalEligible":false,
          "executionAllowed":false,
          "rows":[{
            "source":{"systemId":"synthetic-system","tableId":"synthetic-table",
              "columnId":"synthetic-source","columnName":"SYNTHETIC_SOURCE","dataType":"string"},
            "status":"candidate","candidates":[{
              "target":{"tableId":"synthetic-target-table","tableName":"SYNTHETIC_TARGET_TABLE",
                "columnId":"synthetic-target","columnName":"SYNTHETIC_TARGET","dataType":"string"},
              "termId":"synthetic-term","method":"same_term_id_and_exact_data_type",
              "ruleVersion":"exact-alias-concept-type-v1","confidence":null,
              "verifiedByReviewer":false
            }],"holdReasons":[],"reviewStatus":"not_reviewed","confidence":null
          }]
        }
        """)!;

    private sealed class Fixture : IAsyncDisposable
    {
        public required WebApplicationFactory<Program> App { get; init; }
        public required string Root { get; init; }
        public required string FilePath { get; init; }
        public required Guid BatchId { get; init; }
        public string Route => $"/api/batches/{BatchId:D}/ai-mapping-preview";

        public HttpClient Client(string role)
        {
            var client = App.CreateClient();
            client.DefaultRequestHeaders.Add("X-Dev-Role", role);
            return client;
        }

        public static async Task<Fixture> CreateAsync(JsonNode? result = null, bool enabled = true,
            bool wrongCompany = false, bool writeArtifact = true)
        {
            var root = Path.Combine(Path.GetTempPath(), "maps-mapping-web-test-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            var batchId = Guid.NewGuid();
            var companyId = Guid.NewGuid();
            var body = Encoding.UTF8.GetBytes((result ?? Preview()).ToJsonString());
            var artifactSha = Convert.ToHexStringLower(SHA256.HashData(body));
            var filePath = Path.Combine(root, batchId.ToString("N") + ".json");
            if (writeArtifact) await File.WriteAllBytesAsync(filePath, body);
            var prefix = $"MappingWebPreview:Bindings:{batchId:N}:";
            var settings = new Dictionary<string, string?>
            {
                ["MappingWebPreview:Enabled"] = enabled.ToString(),
                ["MappingWebPreview:LocalRoot"] = root,
                [prefix + "CompanyId"] = (wrongCompany ? Guid.NewGuid() : companyId).ToString("D"),
                [prefix + "CustomerId"] = CustomerId,
                [prefix + "ProjectId"] = ProjectId,
                [prefix + "PipelineBatchId"] = PipelineBatchId,
                [prefix + "RequestId"] = RequestId,
                [prefix + "MetadataVersion"] = MetadataVersion,
                [prefix + "TargetVersion"] = TargetVersion,
                [prefix + "ResultVersion"] = ResultVersion,
                [prefix + "DictionaryVersion"] = DictionaryVersion,
                [prefix + "RulesVersion"] = RulesVersion,
                [prefix + "InputFingerprint"] = InputFingerprint,
                [prefix + "ResultFingerprint"] = ResultFingerprint,
                [prefix + "ArtifactSha256"] = artifactSha
            };
            var app = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
                builder.UseEnvironment("Development")
                    .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(settings)));
            using (var scope = app.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
                db.Batches.Add(new Batch { Id = batchId, CompanyId = companyId,
                    RunId = "run-" + Guid.NewGuid().ToString("N")[..20],
                    IngestDate = DateOnly.FromDateTime(DateTime.UtcNow) });
                await db.SaveChangesAsync();
            }
            return new Fixture { App = app, Root = root, FilePath = filePath, BatchId = batchId };
        }

        public ValueTask DisposeAsync()
        {
            App.Dispose();
            Directory.Delete(Root, recursive: true);
            return ValueTask.CompletedTask;
        }
    }
}
