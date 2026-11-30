// 2026-11-24(Tue) [the web's real recommendation API now registers its final result with ResultVersion and ResultFingerprint] added tests for registration, strict Target binding, retry safety and read-back verification (synthetic data only, stub model)
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Azure.Core;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Endpoints;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Maps.Api.Tests;

public class WebMappingResultTests
{
    const string Analysis = "/api/ai-validation/bronze-sources/analysis";
    const string Suggestions = "/api/ai-validation/source-csv/mapping-suggestions";
    static readonly string[] Names = ["CUST_CNT", "CUST_SE_NM", "started_at"];
    static readonly string[] Added = ["resultVersion", "resultFingerprint", "targetVersion", "targetFingerprint", "structureFingerprint", "resultRequestId", "registration", "previewId"];

    sealed class FakeWriter(MappingResultTests.FakeReader store) : IMappingResultWriter
    {
        public bool Writable { get; set; } = true;
        public bool Fails;
        public int Puts;
        public Task<bool> PutAsync(string key, byte[] content, CancellationToken ct)
        {
            if (Fails) throw new ResultStoreException("store failed");
            Puts++;
            if (store.Objects.TryGetValue(key, out var existing))
                return existing.AsSpan().SequenceEqual(content) ? Task.FromResult(false) : throw new TargetStoreException("different content");
            store.Objects[key] = content;
            return Task.FromResult(true);
        }
    }

    sealed class MemoryObjects(Dictionary<string, byte[]> objects) : IJsonObjectStore
    {
        public Task<bool> PutAsync(string key, byte[] content, CancellationToken ct)
        {
            if (objects.TryGetValue(key, out var existing))
                return existing.AsSpan().SequenceEqual(content) ? Task.FromResult(false) : throw new TargetStoreException("Different immutable content");
            objects[key] = content.ToArray();
            return Task.FromResult(true);
        }
    }

    sealed class DeliveryObjects : IJsonObjectStore, IJsonObjectReader
    {
        public readonly Dictionary<string, byte[]> Objects = [];
        public readonly List<string> Writes = [];
        public int? FailWriteNumber;
        public Action? AfterPut;
        public Func<string, byte[], byte[]?>? ReadStored;

        public async Task<bool> PutAsync(string key, byte[] content, CancellationToken ct)
        {
            Writes.Add(key);
            if (Writes.Count == FailWriteNumber) throw new TargetStoreException("Synthetic delivery interruption");
            var created = await new MemoryObjects(Objects).PutAsync(key, content, ct);
            AfterPut?.Invoke();
            return created;
        }

        public Task<byte[]?> GetAsync(string key, CancellationToken ct)
        {
            Objects.TryGetValue(key, out var bytes);
            return Task.FromResult(bytes is not null && ReadStored is not null ? ReadStored(key, bytes) : bytes);
        }
    }

    sealed class Model(string answer) : HttpMessageHandler
    {
        public int Count;
        public string Answer { get; set; } = answer;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Count++;
            var body = JsonSerializer.Serialize(new { choices = new[] { new { message = new { content = Answer } } } });
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body) });
        }
    }

    sealed class Credential : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext context, CancellationToken ct) => new("synthetic", DateTimeOffset.UtcNow.AddHours(1));
        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext context, CancellationToken ct) => ValueTask.FromResult(GetToken(context, ct));
    }

    sealed class Authority : IMappingAuthority
    {
        public MappingBinding? Binding { get; set; }
        public MappingReviewScope? Scope { get; set; }
        public Task<MappingAuthorityResult> CheckAsync(Guid batchId, CancellationToken ct) =>
            Task.FromResult(new MappingAuthorityResult(Binding is not null, Binding, Scope));
    }

    sealed class ReviewMeta : IMetaReader
    {
        public MetaResults? Value { get; set; }
        public bool FailAggregateRead { get; set; }
        public int HistoryReads { get; private set; }
        public Task<MetaResults?> GetAsync(Guid batchId, CancellationToken ct) =>
            FailAggregateRead ? throw new InvalidOperationException("Synthetic aggregate unavailable") : Task.FromResult(Value);
        public Task<IReadOnlyList<DqRunRow>?> GetRunsAsync(Guid batchId, CancellationToken ct)
        {
            HistoryReads++;
            return Task.FromResult(Value?.Runs);
        }
    }

    sealed class ReviewSilver : ISilverLoadReader
    {
        public IReadOnlyList<SilverLoadRow>? Value { get; set; }
        public Task<IReadOnlyList<SilverLoadRow>?> GetAsync(Guid batchId, CancellationToken ct) => Task.FromResult(Value);
    }

    sealed class App : WebApplicationFactory<Program>
    {
        public readonly MappingResultTests.FakeReader Store = new();
        public readonly FakeWriter Writer;
        public readonly BronzeSourceTests.FakeSchemaReader Schema = new();
        public readonly BronzeResultTests.FakeBronze Bronze = new();
        public readonly Model Model = new("""{"recommendations":[{"targetId":"target-2","status":"suggested","sourceId":"column-2","reason":"synthetic reason"}]}""");
        readonly string dbName = "web-result-" + Guid.NewGuid();
        public Guid BatchId = Guid.NewGuid();
        public Guid CompanyId = Guid.NewGuid();
        public Guid FileId = Guid.NewGuid();
        public readonly Guid DecisionId = Guid.NewGuid();
        public readonly Authority Gate = new();
        // Separate delivery storage from the logical Target and registered recommendation store.
        public readonly MappingResultTests.FakeReader Delivery = new();
        public readonly DeliveryObjects ModelDelivery = new();
        readonly bool stage12Enabled;
        readonly bool realReviewAuthority;
        public readonly FabricStartTests.FakeFabric Fabric = new();
        public readonly ReviewMeta Meta = new();
        public readonly ReviewSilver Silver = new();
        public const string Revision = "t-0123456789abcdef01234567";

        public App(bool stage12Enabled = false, bool realReviewAuthority = false)
        {
            this.stage12Enabled = stage12Enabled;
            this.realReviewAuthority = realReviewAuthority;
            Writer = new FakeWriter(Store);
        }

        protected override void ConfigureWebHost(IWebHostBuilder b) =>
            b.UseEnvironment("Development")
             .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
             {
                 ["DirectSourceCsv:Enabled"] = "true", ["DirectSourceCsv:AllowDevelopmentAuth"] = "true",
                 ["Stage12PhysicalReview:AllowWrites"] = stage12Enabled ? "true" : "false",
                 ["Stage12TargetDelivery:AllowWrites"] = stage12Enabled ? "true" : "false",
                 ["Ai:OpenAiEnabled"] = "true", ["Ai:OpenAiEndpoint"] = "https://synthetic-openai.openai.azure.com", ["Ai:OpenAiDeployment"] = "synthetic",
             }))
             .ConfigureServices(s =>
             {
                 foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                 s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase(dbName));
                 s.AddSingleton<IMappingResultReader>(Store);
                 s.AddSingleton<ITargetDocumentReader>(Store);
                 s.AddSingleton<IMappingResultWriter>(Writer);
                 s.AddSingleton<ISourceSchemaReader>(Schema);
                 s.AddSingleton<IBronzeReader>(Bronze);
                 if (realReviewAuthority)
                 {
                     s.AddSingleton<IFabricGateway>(Fabric);
                     s.AddSingleton<IMetaReader>(Meta);
                     s.AddSingleton<ISilverLoadReader>(Silver);
                 }
                 if (stage12Enabled)
                 {
                     if (!realReviewAuthority) s.AddSingleton<IMappingAuthority>(Gate);
                     s.AddSingleton<ITargetStore>(new AdlsTargetStore(new MemoryObjects(Store.Objects), true));
                     s.AddSingleton(new Stage12PhysicalReviewStore(new MemoryObjects(Delivery.Objects), Delivery, true));
                     s.AddSingleton(new TargetModelDelivery(ModelDelivery, ModelDelivery));
                 }
             })
             .ConfigureTestServices(s =>
             {
                 s.AddSingleton<TokenCredential>(new Credential());
                 s.AddHttpClient("maps-openai").ConfigurePrimaryHttpMessageHandler(() => Model);
             });

        public HttpClient Admin()
        {
            var c = CreateClient();
            c.DefaultRequestHeaders.Add("X-Dev-Role", "admin");
            c.DefaultRequestHeaders.Add("X-Dev-Oid", Guid.NewGuid().ToString());
            return c;
        }

        public async Task SeedBatchAsync()
        {
            using var scope = Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            db.Batches.Add(new Batch { Id = BatchId, RunId = "T" + Guid.NewGuid().ToString("N")[..20], CompanyId = CompanyId, CreatedBy = "t", StartedAt = DateTime.UtcNow });
            db.BatchFiles.Add(new BatchFile { Id = FileId, BatchId = BatchId, Name = "calls.csv", OriginalName = "calls.csv", Format = "CSV" });
            await db.SaveChangesAsync();
            RegisterSchema("schema-a");
        }

        public void RegisterSchema(string schemaId, string[]? names = null, Guid? sourceFile = null, string[]? types = null)
        {
            names ??= Names;
            var fileId = (sourceFile ?? FileId).ToString("D");
            var hash = SourceSchemaEvaluator.SchemaHash(names.Select((n, i) => (i + 1, n, "string")));
            var definition = names.Select((n, i) => new SchemaDefinitionRow(schemaId, hash, names.Length, i + 1, n, "string", true)).ToList();
            types ??= ["INTEGER", "STRING", "TIMESTAMP"];
            var inference = names.Select((n, i) => new TypeInferenceRow(BatchId.ToString("D"), fileId, schemaId, i + 1, n,
                "string", types[i % types.Length], "SUCCESS")).ToList();
            Schema.Registry[fileId] = new([new(fileId, schemaId, hash)], definition, inference);
        }

        // Confirms a Target with the real ADLS target store code into the same in-memory objects the readers use.
        public Task ConfirmTargetAsync(string revision, params TargetColumnDoc[] columns) =>
            ConfirmTablesAsync(revision, new TargetTableDoc("tbl-1", "customers", columns));

        public async Task ConfirmTablesAsync(string revision, params TargetTableDoc[] tables)
        {
            var structure = new TargetStructure(revision, tables);
            var scope = new TargetScope(CompanyId.ToString("D"), BatchId.ToString("D"));
            var store = new AdlsTargetStore(new MemoryObjects(Store.Objects), true);
            Assert.True(await store.SaveConfirmedAsync(new(scope, revision, false, structure, TargetFingerprint.Compute(structure), DecisionId), default));
            using var db = Services.CreateScope();
            var context = db.ServiceProvider.GetRequiredService<MapsDbContext>();
            context.Decisions.Add(new Decision { Id = DecisionId, BatchId = BatchId, Stage = "타겟 설계", Action = "확정", Target = revision, Actor = "t", Note = TargetFingerprint.Compute(structure) });
            await context.SaveChangesAsync();
        }

        public async Task<int> RecordCountAsync()
        {
            using var scope = Services.CreateScope();
            return await scope.ServiceProvider.GetRequiredService<MapsDbContext>().MappingResultRecords.CountAsync();
        }
    }

    sealed record Candidate(string Id, string Version, string TermId);

    static async Task<JsonElement> Json(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.Clone();

    static async Task<(string Revision, Candidate Candidate)> Probe(App app, HttpClient admin)
    {
        var first = await Json(await admin.PostAsJsonAsync(Analysis, new { batchId = app.BatchId, fileId = app.FileId.ToString("D") }));
        var candidate = first.GetProperty("standardization")[0].GetProperty("candidates")[0];
        var id = candidate.GetProperty("id").GetString()!;
        return (first.GetProperty("revision").GetString()!, new(id, candidate.GetProperty("version").GetString()!, id["public-".Length..]));
    }

    static object Draft(string revision, Candidate candidate, string name = "CUSTOMER_COUNT", string type = "integer") => new
    {
        sourceRevision = revision,
        selections = new object[]
        {
            new { sourceId = "column-1", candidateId = candidate.Id, name, type, version = candidate.Version },
            new { name = "NEW_COL", type = "string", aiTerm = "신규항목", reviewAcknowledged = true },
        },
    };

    static TargetColumnDoc[] Columns(Candidate c) =>
        [new("target-1", "CUSTOMER_COUNT", "integer", c.TermId), new("target-2", "NEW_COL", "string", "")];

    static Task<HttpResponseMessage> Analyze(App app, HttpClient admin, string revision, Candidate c, string name = "CUSTOMER_COUNT", string type = "integer") =>
        admin.PostAsJsonAsync(Analysis, new { batchId = app.BatchId, fileId = app.FileId.ToString("D"), draft = Draft(revision, c, name, type) });

    // Digest of a response with the registration-only fields removed; equal digests mean the stored result is exactly what the web received.
    static string Core(JsonElement payload)
    {
        var node = JsonNode.Parse(payload.GetRawText())!.AsObject();
        foreach (var name in Added) node.Remove(name);
        return ResultDigest.Compute(JsonDocument.Parse(node.ToJsonString()).RootElement);
    }

    static string StoredResponseDigest(App app)
    {
        var key = app.Store.Objects.Keys.Single(k => k.StartsWith(MappingResultRegistrar.KeyPrefix, StringComparison.Ordinal));
        using var wrapper = JsonDocument.Parse(app.Store.Objects[key]);
        return ResultDigest.Compute(wrapper.RootElement.GetProperty("response"));
    }

    static async Task<App> Ready()
    {
        var app = new App();
        await app.SeedBatchAsync();
        return app;
    }

    [Fact]
    public async Task Confirmation_binds_only_verified_batch_source_and_reports_delivery_readiness()
    {
        using var app = new App(stage12Enabled: true);
        await app.SeedBatchAsync();
        using var admin = app.Admin();
        var (revision, candidate) = await Probe(app, admin);
        var route = $"/api/batches/{app.BatchId}/target/confirm";
        var readiness = $"/api/batches/{app.BatchId}/mapping/delivery-readiness";
        var physical = "bronze_file_" + app.FileId.ToString("N");
        app.Bronze.Tables = [new(physical, "synthetic.csv", 10, Names)];
        object Body(Guid fileId, string schemaRevision) => new
        {
            requestId = "synthetic-source-binding", customerProvided = false,
            sourceReferences = new[] { new { fileId = fileId.ToString("D"), schemaRevision } },
            tables = new[] { new { tableId = "ENTITY", name = "Entity", primaryKeyColumnId = "target-1",
                columns = new object[] {
                    new { columnId = "target-1", name = "CUSTOMER_COUNT", dataType = "integer",
                        candidateId = candidate.Id, dictionaryVersion = candidate.Version, reviewed = true,
                        physicalDataType = "INTEGER", logicalLabel = "Count" },
                    new { columnId = "target-2", name = "NEW_COL", dataType = "string", isNew = true,
                        reviewed = true, physicalDataType = "VARCHAR(10)", logicalLabel = "Category" },
                } } },
        };
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync(route, Body(Guid.NewGuid(), revision))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync(route, Body(app.FileId, new string('0', 64)))).StatusCode);
        Assert.Empty(app.ModelDelivery.Objects);
        app.Bronze.Tables = [new(physical, "synthetic.csv", 10, ["WRONG"])];
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync(route, Body(app.FileId, revision))).StatusCode);
        app.Bronze.Tables = [new(physical, "synthetic.csv", 10, Names)];
        var response = await admin.PostAsJsonAsync(route, Body(app.FileId, revision));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var first = await Json(response);
        var retry = await Json(await admin.PostAsJsonAsync(route, Body(app.FileId, revision)));
        Assert.Equal(first.GetProperty("decisionId").GetGuid(), retry.GetProperty("decisionId").GetGuid());
        using var design = JsonDocument.Parse(app.Store.Objects.Single(kv =>
            kv.Key.Contains("/target_design_selection/")).Value);
        var source = design.RootElement.GetProperty("stage12Policy").GetProperty("sources")[0];
        Assert.Equal(app.FileId.ToString("D"), source.GetProperty("fileId").GetString());
        Assert.Equal(revision, source.GetProperty("schemaRevision").GetString());
        Assert.Equal(physical, source.GetProperty("sourceTable").GetString());
        Assert.Equal("FABRIC_BRONZE", source.GetProperty("sourceSystem").GetString());
        Assert.Equal("registered_web_result_required", (await Json(await admin.GetAsync(readiness)))
            .GetProperty("result").GetProperty("reason").GetString());
        var result = await Json(await Analyze(app, admin, revision, candidate));
        Assert.Equal("registered", result.GetProperty("registration").GetProperty("state").GetString());
        var checks = await Json(await admin.GetAsync(readiness));
        Assert.Equal("complete", checks.GetProperty("target").GetProperty("state").GetString());
        Assert.Equal("complete", checks.GetProperty("source").GetProperty("state").GetString());
        Assert.Equal("complete", checks.GetProperty("result").GetProperty("state").GetString());
        Assert.Equal("dq_not_started", checks.GetProperty("dq").GetProperty("reason").GetString());
        Assert.Equal("operational_approval_not_connected", checks.GetProperty("approval").GetProperty("reason").GetString());
        Assert.False(checks.GetProperty("executionAllowed").GetBoolean());
        using var viewer = app.CreateClient();
        viewer.DefaultRequestHeaders.Add("X-Dev-Role", "viewer");
        viewer.DefaultRequestHeaders.Add("X-Dev-Oid", Guid.NewGuid().ToString());
        Assert.Equal(HttpStatusCode.Forbidden, (await viewer.GetAsync(readiness)).StatusCode);
        app.RegisterSchema("schema-b", ["CHANGED", "CUST_SE_NM", "started_at"]);
        var stale = await Json(await admin.GetAsync(readiness));
        Assert.Equal("target_source_binding_unverified", stale.GetProperty("source").GetProperty("reason").GetString());
        Assert.Empty(app.ModelDelivery.Objects);
    }

    [Theory]
    [InlineData(0, true)]
    [InlineData(2, false)]
    [InlineData(3, true)]
    [InlineData(4, false)]
    [InlineData(5, true)]
    [InlineData(6, false)]
    [InlineData(7, true)]
    [InlineData(8, false)]
    public async Task Backend_physical_preparation_uses_confirmed_policy_and_current_ledger_without_returning_document(
        int failure, bool reviewedKeyPolicy)
    {
        using var app = new App(stage12Enabled: true);
        await app.SeedBatchAsync();
        using var admin = app.Admin();
        var (revision, candidate) = await Probe(app, admin);
        var route = $"/api/batches/{app.BatchId}/mapping/stage12/prepare-physical";
        var confirm = $"/api/batches/{app.BatchId}/target/confirm";
        object Confirmation(string value, string[] order) => new
        {
            requestId = "synthetic-stage12-confirm", customerProvided = false,
            tables = new[] { new { tableId = "ENTITY", name = "Entity", primaryKeyColumnId = "target-1",
                keyPolicy = reviewedKeyPolicy ? new TargetKeyPolicy("FROM_SOURCE", "QUARANTINE_ALL") : null,
                columns = new object[] {
                    new { columnId = "target-1", name = "CUSTOMER_COUNT", dataType = "integer", candidateId = candidate.Id,
                        dictionaryVersion = candidate.Version, reviewed = true, physicalDataType = "INTEGER", logicalLabel = "Count" },
                    new { columnId = "target-2", name = "NEW_COL", dataType = "string", isNew = true, reviewed = true,
                        physicalDataType = "VARCHAR(10)", logicalLabel = "Category" },
                } } },
            stage12Policy = new {
                tableOrder = order,
                sources = new[] { new { systemId = "sys", tableId = "src", fileId = app.FileId.ToString("D"),
                    schemaRevision = revision, sourceSystem = "SYS", sourceTable = "SRC" } },
                constants = new[] { new { systemId = "sys", tableId = "src", targetTableId = "ENTITY",
                    targetColumnId = "target-2", value } },
            },
        };
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync(route, null)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync(confirm, Confirmation("A", ["UNKNOWN"]))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.PostAsJsonAsync(confirm, Confirmation("A", ["ENTITY"]))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync(confirm, Confirmation("B", ["ENTITY"]))).StatusCode);
        var result = await Json(await Analyze(app, admin, revision, candidate));
        Assert.Equal("registered", result.GetProperty("registration").GetProperty("state").GetString());
        app.Gate.Binding = new(result.GetProperty("resultVersion").GetString()!, result.GetProperty("resultFingerprint").GetString()!,
            result.GetProperty("targetVersion").GetString()!, result.GetProperty("targetFingerprint").GetString()!);
        var binding = app.Gate.Binding;
        app.Gate.Scope = new("sys", "src", "SRC", Names.Select((name, i) =>
            new MappingReviewSource($"column-{i + 1}", name, "STRING", null)).ToArray(),
            [new("ENTITY", "target-1", "CUSTOMER_COUNT", "INTEGER", true)], []);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync(route, null)).StatusCode);
        Assert.Empty(app.Delivery.Objects);
        var mappedRoute = $"/api/batches/{app.BatchId}/target/publish-model-with-mapping";
        Assert.Empty(app.ModelDelivery.Objects);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync(mappedRoute, null)).StatusCode);
        Assert.Empty(app.ModelDelivery.Objects);

        using (var serviceScope = app.Services.CreateScope())
        {
            var db = serviceScope.ServiceProvider.GetRequiredService<MapsDbContext>();
            var ledger = new MappingLedger(db);
            for (var i = 1; i < Names.Length; i++)
            {
                var decision = new MappingDecisionBody("approve", $"synthetic-{i}", new("sys", "src", $"column-{i}"),
                    i == 1 ? "ENTITY" : null, i == 1 ? "DIRECT" : "EXCLUDE", i == 1 ? "COPY" : "NONE",
                    ResultVersion: app.Gate.Binding.ResultVersion, TargetVersion: app.Gate.Binding.TargetVersion);
                Assert.Equal(LedgerOutcome.Saved, (await ledger.DecideAsync(app.BatchId, "target-1", decision, app.Gate.Binding, "synthetic", default)).Outcome);
            }
        }
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync(mappedRoute, null)).StatusCode);
        var finalDecision = new MappingDecisionBody("approve", "synthetic-final", new("sys", "src", $"column-{Names.Length}"),
            null, "EXCLUDE", "NONE", SelectionKind: "reviewer_override", OverrideReason: "Synthetic exclusion",
            ResultVersion: binding.ResultVersion, TargetVersion: binding.TargetVersion);
        async Task SetSyntheticRule(string? rule)
        {
            using var scope = app.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            var row = await db.MappingApprovals.SingleAsync(a => a.BatchId == app.BatchId && a.SourceColumnId == "column-1");
            row.TransformationRule = rule;
            await db.SaveChangesAsync();
        }
        if (failure is >= 2 and <= 4) app.ModelDelivery.FailWriteNumber = failure;
        if (failure == 5) app.ModelDelivery.ReadStored = (_, _) => [0];
        if (failure == 6) app.ModelDelivery.AfterPut = () => app.Gate.Binding = null;
        if (failure == 7) app.ModelDelivery.ReadStored = (_, _) => null;
        if (failure == 8) await SetSyntheticRule(new string('x', 4 * 1024 * 1024));
        var approved = await admin.PostAsJsonAsync($"/api/batches/{app.BatchId}/mapping/column-3/decision", finalDecision);
        Assert.Equal(HttpStatusCode.NoContent, approved.StatusCode);
        var code = failure switch
        {
            0 => "target_delivery_mapping_verified",
            5 or 7 => "target_delivery_readback_failed",
            6 => "target_delivery_confirmation_changed",
            8 => "target_delivery_too_large",
            _ => "target_delivery_store_failed",
        };
        Assert.Equal("target_delivery_explicit_required", approved.Headers.GetValues("X-Maps-Target-Delivery").Single());
        Assert.Empty(app.ModelDelivery.Objects);
        Assert.Empty(app.ModelDelivery.Writes);

        var published = await admin.PostAsync(mappedRoute, null);
        if (failure == 0)
            Assert.Equal(HttpStatusCode.NoContent, published.StatusCode);
        else
        {
            Assert.Equal(failure is >= 2 and <= 4 ? HttpStatusCode.ServiceUnavailable : HttpStatusCode.Conflict, published.StatusCode);
            Assert.Equal(code, (await Json(published)).GetProperty("code").GetString());
        }
        if (failure != 0)
        {
            var partial = app.ModelDelivery.Objects.ToDictionary(kv => kv.Key, kv => kv.Value.ToArray());
            var storedCount = failure switch
            {
                >= 2 and <= 4 => failure - 1,
                8 => 0,
                _ => 1,
            };
            Assert.Equal(storedCount, partial.Count);
            Assert.DoesNotContain(partial.Keys, key => key.Contains("/column_mapping_receipt/"));
            app.ModelDelivery.FailWriteNumber = null;
            app.ModelDelivery.ReadStored = null;
            app.ModelDelivery.AfterPut = null;
            app.Gate.Binding = binding;
            if (failure == 8)
            {
                Assert.Empty(app.ModelDelivery.Writes);
                await SetSyntheticRule(null);
            }
            Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync(mappedRoute, null)).StatusCode);
            foreach (var entry in partial) Assert.Equal(entry.Value, app.ModelDelivery.Objects[entry.Key]);
        }
        Assert.Equal(4, app.ModelDelivery.Objects.Count);
        Assert.Contains("/column_mapping_receipt/", app.ModelDelivery.Writes.Last());
        var integrated = app.ModelDelivery.Objects.Single(kv => kv.Key.Contains("/target_model/") && kv.Key.Contains("/mapping-"));
        using var integratedDoc = JsonDocument.Parse(integrated.Value);
        var combined = integratedDoc.RootElement;
        Assert.Equal("maps-target-model-delivery-2", combined.GetProperty("schemaVersion").GetString());
        Assert.False(combined.GetProperty("executionAllowed").GetBoolean());
        Assert.Equal("VARCHAR(10)", combined.GetProperty("tables")[0].GetProperty("columns")[1].GetProperty("dataType").GetString());
        var policyPresent = combined.GetProperty("tables")[0].TryGetProperty("keyPolicy", out var keyPolicy);
        Assert.Equal(reviewedKeyPolicy, policyPresent);
        if (policyPresent)
        {
            Assert.Equal("FROM_SOURCE", keyPolicy.GetProperty("strategy").GetString());
            Assert.Equal("QUARANTINE_ALL", keyPolicy.GetProperty("onDuplicateInBatch").GetString());
        }
        Assert.Equal("ENTITY", combined.GetProperty("tableOrder")[0].GetString());
        var mappingRows = combined.GetProperty("mappingRules").EnumerateArray().ToArray();
        Assert.Equal(Names.Length, mappingRows.Length);
        Assert.Equal("DIRECT", mappingRows[0].GetProperty("mappingType").GetString());
        Assert.Equal("COPY", mappingRows[0].GetProperty("processType").GetString());
        Assert.Equal("CUSTOMER_COUNT", mappingRows[0].GetProperty("targetColumn").GetString());
        Assert.Equal("EXCLUDE", mappingRows[1].GetProperty("mappingType").GetString());
        Assert.Equal("NONE", mappingRows[1].GetProperty("processType").GetString());
        var mappingObject = app.ModelDelivery.Objects.Single(kv => kv.Key.Contains("/column_mapping/"));
        var mappingReceipt = app.ModelDelivery.Objects.Single(kv => kv.Key.Contains("/column_mapping_receipt/"));
        using var mappingDoc = JsonDocument.Parse(mappingObject.Value);
        using var receiptDoc = JsonDocument.Parse(mappingReceipt.Value);
        var link = mappingDoc.RootElement;
        var receipt = receiptDoc.RootElement;
        static string Hash(byte[] bytes) => Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(bytes));
        Assert.Equal("maps-column-mapping-delivery-1", link.GetProperty("schemaVersion").GetString());
        Assert.Equal("maps-column-mapping-delivery-receipt-1", receipt.GetProperty("schemaVersion").GetString());
        Assert.False(link.GetProperty("executionAllowed").GetBoolean());
        Assert.False(receipt.GetProperty("executionAllowed").GetBoolean());
        Assert.Equal(app.BatchId, link.GetProperty("batchId").GetGuid());
        Assert.Equal(combined.GetProperty("customerId").GetGuid(), link.GetProperty("customerId").GetGuid());
        Assert.Equal("tableId+columnId", link.GetProperty("linkKey").GetString());
        Assert.Equal("targetVersion", link.GetProperty("linkScope").GetString());
        var targetRef = link.GetProperty("targetRef");
        foreach (var field in new[] { "targetVersion", "targetDecisionId", "structureFingerprint", "targetFingerprint" })
            Assert.Equal(combined.GetProperty(field).GetString(), targetRef.GetProperty(field).GetString());
        Assert.Equal(integrated.Key, targetRef.GetProperty("targetModelObjectKey").GetString());
        Assert.Equal(Hash(integrated.Value), targetRef.GetProperty("targetModelSha256").GetString());
        Assert.Equal(integrated.Key, receipt.GetProperty("targetModelObjectKey").GetString());
        Assert.Equal(Hash(integrated.Value), receipt.GetProperty("targetModelSha256").GetString());
        Assert.Equal(mappingObject.Key, receipt.GetProperty("objectKey").GetString());
        Assert.Equal(Hash(mappingObject.Value), receipt.GetProperty("sha256").GetString());
        Assert.Equal(combined.GetProperty("mappingRevision").GetString(), link.GetProperty("mappingRef").GetProperty("mappingRevision").GetString());
        Assert.Equal(combined.GetProperty("mappingRevision").GetString(), receipt.GetProperty("mappingRevision").GetString());
        var mappingRevision = combined.GetProperty("mappingRevision").GetString();
        Assert.All(app.ModelDelivery.Objects.Keys, objectKey => Assert.EndsWith($"/mapping-{mappingRevision}.json", objectKey));
        using var targetReceipt = JsonDocument.Parse(app.ModelDelivery.Objects.Single(kv => kv.Key.Contains("/target_model_receipt/")).Value);
        Assert.Equal("maps-target-model-delivery-receipt-2", targetReceipt.RootElement.GetProperty("schemaVersion").GetString());
        Assert.False(targetReceipt.RootElement.GetProperty("executionAllowed").GetBoolean());
        Assert.Equal(integrated.Key, targetReceipt.RootElement.GetProperty("objectKey").GetString());
        Assert.Equal(Hash(integrated.Value), targetReceipt.RootElement.GetProperty("sha256").GetString());
        var blob = new BlobJsonObjectReader(new Azure.Storage.Blobs.BlobContainerClient(
            new Uri("https://synthetic.blob.core.windows.net/documents")), "lakehouse/Files/synthetic");
        Assert.Equal($"lakehouse/Files/synthetic/{mappingObject.Key}", blob.BlobNameFor(receipt.GetProperty("objectKey").GetString()!));
        Assert.Equal($"lakehouse/Files/synthetic/{integrated.Key}", blob.BlobNameFor(receipt.GetProperty("targetModelObjectKey").GetString()!));
        Assert.Equal(JsonValueKind.Null, link.GetProperty("mappingRef").GetProperty("mappingReleaseId").ValueKind);
        var sourceRef = link.GetProperty("source");
        Assert.Equal(app.FileId.ToString("D"), sourceRef.GetProperty("fileId").GetString());
        Assert.Equal("SYS", sourceRef.GetProperty("sourceSystem").GetString());
        Assert.Equal("SRC", sourceRef.GetProperty("sourceTable").GetString());
        Assert.Equal(combined.GetProperty("mappingSource").GetProperty("schemaId").GetString(), sourceRef.GetProperty("sourceSchemaId").GetString());
        Assert.Equal(combined.GetProperty("mappingSource").GetProperty("schemaHash").GetString(), sourceRef.GetProperty("sourceSchemaSha256").GetString());
        var profileHash = sourceRef.GetProperty("typeProfileSha256").GetString();
        Assert.NotNull(profileHash);
        Assert.Equal(64, profileHash!.Length);
        Assert.Equal(combined.GetProperty("mappingSource").GetProperty("typeProfileSha256").GetString(), profileHash);
        var sourceRegistry = app.Schema.Registry[app.FileId.ToString("D")];
        Assert.Equal(SourceSchemaEvaluator.TypeProfileHash(sourceRegistry.Inferences), profileHash);
        var mappingLink = Assert.Single(link.GetProperty("mappings").EnumerateArray());
        Assert.Equal(Names[0], mappingLink.GetProperty("sourceColumn").GetString());
        Assert.Equal("ENTITY", mappingLink.GetProperty("targetTableId").GetString());
        Assert.Equal("target-1", mappingLink.GetProperty("targetColumnId").GetString());
        Assert.Equal("CUSTOMER_COUNT", mappingLink.GetProperty("targetColumn").GetString());
        var transform = mappingLink.GetProperty("transform");
        Assert.Equal(JsonValueKind.Null, transform.GetProperty("operation").ValueKind);
        Assert.Equal("unresolved", transform.GetProperty("argumentState").GetString());
        Assert.Equal("transform_arguments_unresolved", transform.GetProperty("reasonCode").GetString());
        ColumnMappingDeliveryTests.AssertArguments(transform.GetProperty("args"), null);
        Assert.False(mappingLink.TryGetProperty("mappingType", out _));
        Assert.False(mappingLink.TryGetProperty("processType", out _));
        var deliveryBeforeRetry = app.ModelDelivery.Objects.ToDictionary(kv => kv.Key, kv => kv.Value.ToArray());
        var json = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        TargetMappingSnapshot Snapshot(JsonElement model)
        {
            var review = model.GetProperty("mappingReview");
            return new(binding.ResultVersion, binding.ResultFingerprint,
                model.GetProperty("mappingSource").Deserialize<TargetMappingSource>(json)!,
                model.GetProperty("mappingStatus").GetString()!, review.GetProperty("reviewedCount").GetInt32(),
                review.GetProperty("rejectedCount").GetInt32(), review.GetProperty("reviewedDecisionIds").Deserialize<Guid[]>(json)!,
                model.GetProperty("mappingRules").Deserialize<TargetMappingRule[]>(json)!);
        }
        var snapshot = Snapshot(combined);
        var mappingId = mappingLink.GetProperty("mappingId").GetGuid();
        Assert.Equal(mappingRevision, Hash(JsonSerializer.SerializeToUtf8Bytes(new
        {
            snapshot, transforms = new[] { new { mappingId, transform } },
        }, json)));
        var previousTransform = JsonSerializer.SerializeToElement(new
        {
            operation = (string?)null, argumentState = "unresolved",
            reasonCode = "transform_arguments_unresolved", args = (object?)null,
        }, json);
        var previousRevision = Hash(JsonSerializer.SerializeToUtf8Bytes(new
        {
            snapshot, transforms = new[] { new { mappingId, transform = previousTransform } },
        }, json));
        Assert.NotEqual(previousRevision, mappingRevision);

        var writesBeforeVerifiedRetry = app.ModelDelivery.Writes.Count;
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync(mappedRoute, null)).StatusCode);
        Assert.Equal(writesBeforeVerifiedRetry, app.ModelDelivery.Writes.Count);
        Assert.Equal(4, app.ModelDelivery.Objects.Count);
        foreach (var entry in deliveryBeforeRetry)
            Assert.Equal(entry.Value, app.ModelDelivery.Objects[entry.Key]);

        var writeCount = app.ModelDelivery.Writes.Count;
        var conflictingBytes = new byte[] { 123, 125 };
        app.ModelDelivery.Objects[mappingObject.Key] = conflictingBytes;
        var conflict = await admin.PostAsync(mappedRoute, null);
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);
        Assert.Equal("target_delivery_revision_conflict", (await Json(conflict)).GetProperty("code").GetString());
        Assert.Equal(writeCount, app.ModelDelivery.Writes.Count);
        Assert.Equal(conflictingBytes, app.ModelDelivery.Objects[mappingObject.Key]);
        app.ModelDelivery.Objects[mappingObject.Key] = deliveryBeforeRetry[mappingObject.Key];

        var previousTarget = JsonNode.Parse(integrated.Value)!;
        previousTarget["mappingRevision"] = previousRevision;
        var previousMapping = JsonNode.Parse(mappingObject.Value)!;
        previousMapping["mappingRef"]!["mappingRevision"] = previousRevision;
        previousMapping["targetRef"]!["targetModelObjectKey"] =
            integrated.Key.Replace(mappingRevision!, previousRevision, StringComparison.Ordinal);
        previousMapping["targetRef"]!["targetModelSha256"] = Hash(JsonSerializer.SerializeToUtf8Bytes(previousTarget, json));
        previousMapping["mappings"]![0]!["transform"]!["args"] = null;
        var previousMappingKey = mappingObject.Key.Replace(mappingRevision!, previousRevision, StringComparison.Ordinal);
        var previousBytes = JsonSerializer.SerializeToUtf8Bytes(previousMapping, json);
        app.ModelDelivery.Objects.Add(previousMappingKey, previousBytes.ToArray());
        deliveryBeforeRetry.Add(previousMappingKey, previousBytes);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync(mappedRoute, null)).StatusCode);
        Assert.Equal(deliveryBeforeRetry.Count, app.ModelDelivery.Objects.Count);
        foreach (var entry in deliveryBeforeRetry)
            Assert.Equal(entry.Value, app.ModelDelivery.Objects[entry.Key]);

        var prepared = await admin.PostAsync(route, null);
        Assert.Equal(HttpStatusCode.NoContent, prepared.StatusCode);
        Assert.Equal("", await prepared.Content.ReadAsStringAsync());
        Assert.DoesNotContain(app.Store.Objects.Keys, k => k.Contains("/target_physical_review"));
        var physical = app.Delivery.Objects.Single(kv => kv.Key.Contains("/target_physical_review/"));
        using var doc = JsonDocument.Parse(physical.Value);
        var rows = doc.RootElement.GetProperty("columns").EnumerateArray().ToArray();
        Assert.Equal("N", rows.Single(c => c.GetProperty("columnId").GetString() == "target-1").GetProperty("nullable").GetString());
        Assert.Equal("Y", rows.Single(c => c.GetProperty("columnId").GetString() == "target-2").GetProperty("nullable").GetString());
        Assert.Equal("A", doc.RootElement.GetProperty("constants")[0].GetProperty("value").GetString());
        Assert.Equal("ENTITY", doc.RootElement.GetProperty("tableOrder")[0].GetString());
        Assert.Single(app.Delivery.Objects.Keys.Where(k => k.Contains("/target_physical_review_receipt/")));
        Assert.Equal(2, app.Delivery.Objects.Count);
        Assert.DoesNotContain(app.Delivery.Objects.Keys, k => k.Contains("/target_confirmed/") || k.Contains("/mapping_result/"));
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync(route, null)).StatusCode);
        Assert.Equal(2, app.Delivery.Objects.Count);
        using (var serviceScope = app.Services.CreateScope())
        {
            var db = serviceScope.ServiceProvider.GetRequiredService<MapsDbContext>();
            var id = await db.MappingApprovals.Where(a => a.BatchId == app.BatchId &&
                a.SourceColumnId == "column-1").Select(a => a.DecisionId).SingleAsync();
            Assert.Equal(LedgerOutcome.Saved, (await new MappingLedger(db).UndoAsync(app.BatchId, id, "synthetic", default)).Outcome);
        }
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync(mappedRoute, null)).StatusCode);
        Assert.Equal(deliveryBeforeRetry.Count, app.ModelDelivery.Objects.Count);
        foreach (var entry in deliveryBeforeRetry)
            Assert.Equal(entry.Value, app.ModelDelivery.Objects[entry.Key]);
        var legacyRevision = Hash(JsonSerializer.SerializeToUtf8Bytes(snapshot, json));
        Assert.NotEqual(legacyRevision, mappingRevision);
        var legacyKey = integrated.Key.Replace(mappingRevision!, legacyRevision, StringComparison.Ordinal);
        app.ModelDelivery.Objects.Add(legacyKey, conflictingBytes);
        using (var serviceScope = app.Services.CreateScope())
        {
            var db = serviceScope.ServiceProvider.GetRequiredService<MapsDbContext>();
            var ledger = new MappingLedger(db);
            var reviewed = new MappingDecisionBody("approve", "synthetic-revised", new("sys", "src", "column-1"),
                "ENTITY", "RENAME", "COPY", ResultVersion: binding.ResultVersion, TargetVersion: binding.TargetVersion);
            Assert.Equal(LedgerOutcome.Saved, (await ledger.DecideAsync(
                app.BatchId, "target-2", reviewed, binding, "synthetic", default)).Outcome);
        }
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync(mappedRoute, null)).StatusCode);
        var newMapping = app.ModelDelivery.Objects.Single(x =>
            x.Key.Contains("/column_mapping/") && !deliveryBeforeRetry.ContainsKey(x.Key));
        using var newMappingDoc = JsonDocument.Parse(newMapping.Value);
        var providedLink = newMappingDoc.RootElement.GetProperty("mappings")[0];
        Assert.Equal("identity", providedLink.GetProperty("transform").GetProperty("operation").GetString());
        var providedRevision = newMappingDoc.RootElement.GetProperty("mappingRef").GetProperty("mappingRevision").GetString();
        Assert.NotEqual(mappingRevision, providedRevision);
        var providedTargetKey = newMappingDoc.RootElement.GetProperty("targetRef").GetProperty("targetModelObjectKey").GetString()!;
        using var providedTarget = JsonDocument.Parse(app.ModelDelivery.Objects[providedTargetKey]);
        var previousProvidedTransform = JsonSerializer.SerializeToElement(new
        {
            operation = "identity", argumentState = "provided", reasonCode = "none",
            args = new { sourceFormat = (string?)null, constantValue = (object?)null, valueMap = (object?)null, codeGroupId = (string?)null },
        }, json);
        Assert.Equal(providedRevision, Hash(JsonSerializer.SerializeToUtf8Bytes(new
        {
            snapshot = Snapshot(providedTarget.RootElement),
            transforms = new[] { new { mappingId = providedLink.GetProperty("mappingId").GetGuid(), transform = previousProvidedTransform } },
        }, json)));
        Assert.Equal(conflictingBytes, app.ModelDelivery.Objects[legacyKey]);
        foreach (var entry in deliveryBeforeRetry) Assert.Equal(entry.Value, app.ModelDelivery.Objects[entry.Key]);
        app.Gate.Binding = null;
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync(route, null)).StatusCode);
    }

    [Fact]
    public async Task Rule_result_is_registered_with_version_and_the_stored_result_equals_the_returned_one()
    {
        using var app = await Ready();
        var admin = app.Admin();
        var (revision, candidate) = await Probe(app, admin);
        await app.ConfirmTargetAsync(App.Revision, Columns(candidate));

        var response = await Analyze(app, admin, revision, candidate);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await Json(response);
        Assert.Equal("registered", body.GetProperty("registration").GetProperty("state").GetString());
        Assert.Equal("result-001", body.GetProperty("resultVersion").GetString());
        Assert.Equal(App.Revision, body.GetProperty("targetVersion").GetString());
        Assert.Equal(64, body.GetProperty("resultFingerprint").GetString()!.Length);
        Assert.NotEqual(body.GetProperty("targetFingerprint").GetString(), body.GetProperty("structureFingerprint").GetString());
        // Existing contract is kept: the analysis fields are still there.
        Assert.Equal("fabric_bronze", body.GetProperty("mode").GetString());
        Assert.False(body.GetProperty("approvalEligible").GetBoolean());
        Assert.Equal(StoredResponseDigest(app), Core(body));

        var read = await app.Admin().GetAsync($"/api/batches/{app.BatchId}/mapping");
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
        var stored = await Json(read);
        Assert.Equal(body.GetProperty("resultFingerprint").GetString(), stored.GetProperty("resultFingerprint").GetString());
        Assert.Equal("rule_preview", stored.GetProperty("kind").GetString());
        Assert.Equal(2, stored.GetProperty("targetBinding").GetArrayLength());
        Assert.Equal("target-1", stored.GetProperty("targetBinding")[0].GetProperty("column_id").GetString());
        Assert.Equal("tbl-1", stored.GetProperty("targetBinding")[0].GetProperty("table_id").GetString());
        Assert.Equal(Core(body), ResultDigest.Compute(JsonDocument.Parse(JsonNode.Parse(stored.GetProperty("response").GetRawText())!.ToJsonString()).RootElement));
    }

    [Fact]
    public async Task Retrying_the_same_analysis_does_not_create_a_second_version()
    {
        using var app = await Ready();
        var admin = app.Admin();
        var (revision, candidate) = await Probe(app, admin);
        await app.ConfirmTargetAsync(App.Revision, Columns(candidate));
        var first = await Json(await Analyze(app, admin, revision, candidate));
        var second = await Json(await Analyze(app, admin, revision, candidate));
        Assert.Equal("result-001", second.GetProperty("resultVersion").GetString());
        Assert.Equal(first.GetProperty("resultFingerprint").GetString(), second.GetProperty("resultFingerprint").GetString());
        Assert.Equal(1, await app.RecordCountAsync());
    }

    [Theory]
    [InlineData("OTHER_NAME", "integer")]
    [InlineData("CUSTOMER_COUNT", "decimal")]
    public async Task Draft_that_differs_from_the_confirmed_target_is_not_registered(string name, string type)
    {
        using var app = await Ready();
        var admin = app.Admin();
        var (revision, candidate) = await Probe(app, admin);
        await app.ConfirmTargetAsync(App.Revision, Columns(candidate));
        var response = await Analyze(app, admin, revision, candidate, name, type);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await Json(response);
        Assert.Equal("rejected", body.GetProperty("registration").GetProperty("state").GetString());
        Assert.Equal("target_draft_mismatch", body.GetProperty("registration").GetProperty("reason").GetString());
        Assert.False(body.TryGetProperty("resultVersion", out _));
        Assert.Equal(0, await app.RecordCountAsync());
        Assert.Empty(app.Store.Objects.Keys.Where(k => k.StartsWith(MappingResultRegistrar.KeyPrefix, StringComparison.Ordinal)));
    }

    [Fact]
    public async Task Term_that_differs_from_the_confirmed_target_is_not_registered()
    {
        using var app = await Ready();
        var admin = app.Admin();
        var (revision, candidate) = await Probe(app, admin);
        await app.ConfirmTargetAsync(App.Revision, new TargetColumnDoc("target-1", "CUSTOMER_COUNT", "integer", "some-other-term"), new("target-2", "NEW_COL", "string", ""));
        var body = await Json(await Analyze(app, admin, revision, candidate));
        Assert.Equal("target_draft_mismatch", body.GetProperty("registration").GetProperty("reason").GetString());
        Assert.False(body.TryGetProperty("resultVersion", out _));
    }

    [Fact]
    public async Task Without_a_confirmed_target_or_with_writes_off_the_response_is_unchanged_and_unversioned()
    {
        using var app = await Ready();
        var admin = app.Admin();
        var (revision, candidate) = await Probe(app, admin);
        var noTarget = await Json(await Analyze(app, admin, revision, candidate));
        Assert.Equal("target_not_confirmed", noTarget.GetProperty("registration").GetProperty("reason").GetString());
        Assert.False(noTarget.TryGetProperty("resultVersion", out _));

        await app.ConfirmTargetAsync(App.Revision, Columns(candidate));
        app.Writer.Writable = false;
        var writesOff = await Json(await Analyze(app, admin, revision, candidate));
        Assert.Equal("store_not_configured", writesOff.GetProperty("registration").GetProperty("reason").GetString());
        Assert.False(writesOff.TryGetProperty("resultVersion", out _));
        Assert.Equal(0, await app.RecordCountAsync());
    }

    [Fact]
    public async Task Store_failure_never_returns_a_version_and_leaves_no_record()
    {
        using var app = await Ready();
        var admin = app.Admin();
        var (revision, candidate) = await Probe(app, admin);
        await app.ConfirmTargetAsync(App.Revision, Columns(candidate));
        app.Writer.Fails = true;
        var response = await Analyze(app, admin, revision, candidate);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await Json(response);
        Assert.Equal("failed", body.GetProperty("registration").GetProperty("state").GetString());
        Assert.False(body.TryGetProperty("resultVersion", out _));
        Assert.False(body.TryGetProperty("resultFingerprint", out _));
        Assert.Equal("fabric_bronze", body.GetProperty("mode").GetString());
        Assert.Equal(0, await app.RecordCountAsync());
        Assert.Equal(HttpStatusCode.NoContent, (await app.Admin().GetAsync($"/api/batches/{app.BatchId}/mapping")).StatusCode);
    }

    [Fact]
    public async Task Tampered_or_stale_stored_results_are_blocked_on_read()
    {
        using var app = await Ready();
        var admin = app.Admin();
        var (revision, candidate) = await Probe(app, admin);
        await app.ConfirmTargetAsync(App.Revision, Columns(candidate));
        await Analyze(app, admin, revision, candidate);
        var key = app.Store.Objects.Keys.Single(k => k.StartsWith(MappingResultRegistrar.KeyPrefix, StringComparison.Ordinal));
        var original = app.Store.Objects[key];

        // Content changed after registration.
        app.Store.Mutate(key, node => node["response"]!["mode"] = "tampered");
        var tampered = await app.Admin().GetAsync($"/api/batches/{app.BatchId}/mapping");
        Assert.Equal(HttpStatusCode.Conflict, tampered.StatusCode);
        Assert.Equal("MAPPING_RESULT_FINGERPRINT_MISMATCH", (await Json(tampered)).GetProperty("code").GetString());
        app.Store.Objects[key] = original;
        Assert.Equal(HttpStatusCode.OK, (await app.Admin().GetAsync($"/api/batches/{app.BatchId}/mapping")).StatusCode);

        // Source schema changed on the server side.
        app.RegisterSchema("schema-b", ["CUST_CNT", "CUST_SE_NM", "ended_at"]);
        var staleSource = await app.Admin().GetAsync($"/api/batches/{app.BatchId}/mapping");
        Assert.Equal(HttpStatusCode.Conflict, staleSource.StatusCode);
        Assert.Equal("MAPPING_RESULT_STALE_SOURCE", (await Json(staleSource)).GetProperty("code").GetString());
        app.RegisterSchema("schema-a");

        // Confirmed Target replaced by another one.
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            var active = await db.Decisions.SingleAsync();
            var undo = new Decision { BatchId = app.BatchId, Stage = "타겟 설계", Action = "되돌림", Target = active.Target, Actor = "t" };
            db.Decisions.Add(undo);
            active.RevertedByDecisionId = undo.Id;
            db.Decisions.Add(new Decision { BatchId = app.BatchId, Stage = "타겟 설계", Action = "확정", Target = "t-other", Actor = "t", Note = new string('a', 64) });
            await db.SaveChangesAsync();
        }
        var staleTarget = await app.Admin().GetAsync($"/api/batches/{app.BatchId}/mapping");
        Assert.Equal("MAPPING_RESULT_STALE_TARGET", (await Json(staleTarget)).GetProperty("code").GetString());
    }

    [Fact]
    public async Task Another_batch_cannot_read_the_result_and_source_filter_works()
    {
        using var app = await Ready();
        var admin = app.Admin();
        var (revision, candidate) = await Probe(app, admin);
        await app.ConfirmTargetAsync(App.Revision, Columns(candidate));
        await Analyze(app, admin, revision, candidate);

        Assert.Equal(HttpStatusCode.NotFound, (await app.Admin().GetAsync($"/api/batches/{Guid.NewGuid()}/mapping")).StatusCode);
        var filtered = await Json(await app.Admin().GetAsync($"/api/batches/{app.BatchId}/mapping?sourceColumnId=column-1"));
        Assert.Equal(1, filtered.GetProperty("response").GetProperty("standardization").GetArrayLength());
        Assert.Equal(HttpStatusCode.NotFound, (await app.Admin().GetAsync($"/api/batches/{app.BatchId}/mapping?sourceColumnId=column-99")).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await app.Admin().GetAsync($"/api/batches/{app.BatchId}/mapping?basis=project")).StatusCode);
    }

    [Fact]
    public async Task Azure_openai_suggestions_are_registered_and_a_retry_with_the_same_request_id_reuses_the_stored_result()
    {
        using var app = await Ready();
        var admin = app.Admin();
        var (revision, candidate) = await Probe(app, admin);
        await app.ConfirmTargetAsync(App.Revision, Columns(candidate));
        var preview = await Json(await Analyze(app, admin, revision, candidate));
        var previewId = preview.GetProperty("previewId").GetString();

        var response = await admin.PostAsJsonAsync(Suggestions, new { previewId, requestId = "suggest-001" });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await Json(response);
        Assert.Equal("mapping_ai_suggestions", body.GetProperty("mode").GetString());
        Assert.True(body.GetProperty("modelUsed").GetBoolean());
        Assert.False(body.GetProperty("approvalEligible").GetBoolean());
        Assert.Equal("registered", body.GetProperty("registration").GetProperty("state").GetString());
        Assert.Equal("result-002", body.GetProperty("resultVersion").GetString());
        Assert.Equal(1, app.Model.Count);
        var key = app.Store.Objects.Keys.Single(k => k.Contains("suggest-001", StringComparison.Ordinal));
        using (var wrapper = JsonDocument.Parse(app.Store.Objects[key]))
        {
            Assert.Equal("ai_mapping_suggestions", wrapper.RootElement.GetProperty("kind").GetString());
            Assert.Equal(Core(body), ResultDigest.Compute(wrapper.RootElement.GetProperty("response")));
            Assert.Equal(JsonValueKind.Object, wrapper.RootElement.GetProperty("rule_mapping").ValueKind);
        }

        var retry = await Json(await admin.PostAsJsonAsync(Suggestions, new { previewId, requestId = "suggest-001" }));
        Assert.Equal("result-002", retry.GetProperty("resultVersion").GetString());
        Assert.Equal(body.GetProperty("resultFingerprint").GetString(), retry.GetProperty("resultFingerprint").GetString());
        Assert.Equal(1, app.Model.Count);
        Assert.Equal(2, await app.RecordCountAsync());

        var latest = await Json(await app.Admin().GetAsync($"/api/batches/{app.BatchId}/mapping"));
        Assert.Equal("result-002", latest.GetProperty("resultVersion").GetString());
        Assert.Equal("ai_mapping_suggestions", latest.GetProperty("kind").GetString());
    }

    [Fact]
    public async Task Direct_csv_previews_are_not_registered_and_keep_the_old_response()
    {
        using var app = await Ready();
        var admin = app.Admin();
        var csv = Convert.ToBase64String(Encoding.UTF8.GetBytes("CUST_ID,JOINED_AT,ORDER_TOTAL\nrow,2026-11-20,100\n"));
        var target = Convert.ToBase64String(Encoding.UTF8.GetBytes("column_name,data_type,standard_term\nCUST_ID,string,\nJOIN_DATE,date,\nORDER_AMT,integer,\n"));
        var preview = await Json(await admin.PostAsJsonAsync("/api/ai-validation/source-csv", new { csv, target, targetFormat = "csv" }));
        var body = await Json(await admin.PostAsJsonAsync(Suggestions, new { previewId = preview.GetProperty("previewId").GetString(), requestId = "ignored-1" }));
        Assert.Equal("mapping_ai_suggestions", body.GetProperty("mode").GetString());
        Assert.False(body.TryGetProperty("registration", out _));
        Assert.False(body.TryGetProperty("resultVersion", out _));
        Assert.Equal(0, await app.RecordCountAsync());
    }

    [Fact]
    public async Task Actual_review_authority_requires_registered_current_evidence_and_denies_changed_snapshot()
    {
        using var app = new App(stage12Enabled: true, realReviewAuthority: true);
        await app.SeedBatchAsync();
        using var admin = app.Admin();
        var file = app.FileId.ToString("D");
        var batch = app.BatchId.ToString("D");
        var physical = "bronze_file_" + app.FileId.ToString("N");
        app.Bronze.Tables = [new(physical, "synthetic.csv", 10, Names)];
        var (revision, candidate) = await Probe(app, admin);
        var start = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        var hash = SourceSchemaEvaluator.SchemaHash(Names.Select((n, i) => (i + 1, n, "string")));
        app.Fabric.ProfilingRun = new("succeeded", start, start.AddMinutes(5), null, []);
        app.Meta.Value = new([], [new("dq-1", 1, file, "DQ", "SUCCEEDED", start.AddMinutes(1),
            start.AddMinutes(4), null, null, "CANDIDATE_PUBLISHED", "schema-a", "rules-1", batch)], []);
        var silver = new SilverLoadRow(file, batch, 1, "dq-1", "silver_file_synthetic", "SUCCEEDED",
            start.AddMinutes(7), start.AddMinutes(8), null, null, 10, 10, 2, "snapshot-1", "COMPLETED",
            "schema-a", hash, "silver-run-1");
        app.Silver.Value = [silver];
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            var row = await db.Batches.SingleAsync(x => x.Id == app.BatchId);
            row.ReviewedAt = start;
            row.ProfilingRunId = "profile-1";
            db.Decisions.Add(new Decision { BatchId = app.BatchId, Stage = SilverLoad.Stage, Action = SilverLoad.Approve,
                Target = file, At = start.AddMinutes(6), Actor = "synthetic" });
            await db.SaveChangesAsync();
        }

        var confirm = await admin.PostAsJsonAsync($"/api/batches/{batch}/target/confirm", new
        {
            requestId = "synthetic-review-confirm", customerProvided = false,
            sourceReferences = new[] { new { fileId = file, schemaRevision = revision } },
            tables = new[] { new { tableId = "ENTITY", name = "Entity", primaryKeyColumnId = "target-1",
                columns = new object[] {
                    new { columnId = "target-1", name = "CUSTOMER_COUNT", dataType = "integer",
                        candidateId = candidate.Id, dictionaryVersion = candidate.Version, reviewed = true,
                        physicalDataType = "INTEGER", logicalLabel = "Count" },
                    new { columnId = "target-2", name = "NEW_COL", dataType = "string", isNew = true,
                        reviewed = true, physicalDataType = "VARCHAR(10)", logicalLabel = "Category" },
                } } },
        });
        Assert.Equal(HttpStatusCode.OK, confirm.StatusCode);
        async Task<MappingAuthorityResult> Check()
        {
            using var scope = app.Services.CreateScope();
            return await scope.ServiceProvider.GetRequiredService<IMappingAuthority>().CheckAsync(app.BatchId, default);
        }

        Assert.False((await Check()).Allowed);
        var reviewRoute = $"/api/batches/{batch}/mapping/review";
        Assert.Equal(HttpStatusCode.Conflict, (await admin.GetAsync(reviewRoute)).StatusCode);
        var startRoute = $"/api/batches/{batch}/mapping/start";
        using var startViewer = app.CreateClient();
        startViewer.DefaultRequestHeaders.Add("X-Dev-Role", "viewer");
        startViewer.DefaultRequestHeaders.Add("X-Dev-Oid", Guid.NewGuid().ToString());
        Assert.Equal(HttpStatusCode.Forbidden, (await startViewer.PostAsync(startRoute, null)).StatusCode);
        app.Silver.Value = [];
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync(startRoute, null)).StatusCode);
        Assert.Equal(0, await app.RecordCountAsync());
        app.Silver.Value = [silver];
        var historyReads = app.Meta.HistoryReads;
        app.Meta.FailAggregateRead = true;
        try
        {
            Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync(startRoute, null)).StatusCode);
            Assert.True(app.Meta.HistoryReads > historyReads);
        }
        finally { app.Meta.FailAggregateRead = false; }
        Assert.Equal(1, await app.RecordCountAsync());
        using var stored = JsonDocument.Parse(app.Store.Objects.Single(kv =>
            kv.Key.StartsWith(MappingResultRegistrar.KeyPrefix, StringComparison.Ordinal)).Value);
        Assert.Equal("snapshot-1", stored.RootElement.GetProperty("review_evidence").GetProperty("silverSnapshotId").GetString());
        Assert.Equal("confirmed_target_rule_preview", stored.RootElement.GetProperty("response").GetProperty("mode").GetString());
        Assert.False(stored.RootElement.GetProperty("response").GetProperty("modelUsed").GetBoolean());
        var allowed = await Check();
        Assert.True(allowed.Allowed);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync(startRoute, null)).StatusCode);
        Assert.Equal(1, await app.RecordCountAsync());
        Assert.Equal(allowed.Binding, (await Check()).Binding);
        Assert.Equal(0, app.Model.Count);
        app.Model.Answer = """{"recommendations":[{"targetId":"confirmed-2","status":"suggested","sourceId":"column-2","reason":"Synthetic semantic match"}]}""";
        Assert.Equal(HttpStatusCode.Forbidden, (await startViewer.PostAsync(startRoute + "?recommend=true", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync(startRoute + "?recommend=true", null)).StatusCode);
        Assert.Equal(1, app.Model.Count);
        Assert.Equal(2, await app.RecordCountAsync());
        allowed = await Check();
        Assert.True(allowed.Allowed);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync(startRoute + "?recommend=true", null)).StatusCode);
        Assert.Equal(1, app.Model.Count);
        Assert.Equal(2, await app.RecordCountAsync());
        var review = await Json(await admin.GetAsync(reviewRoute));
        var aiScope = review.GetProperty("scope");
        Assert.Equal("ai_mapping_suggestions", aiScope.GetProperty("recommendationKind").GetString());
        Assert.True(aiScope.GetProperty("modelUsed").GetBoolean());
        var ai = Assert.Single(aiScope.GetProperty("candidates").EnumerateArray().Where(c => c.GetProperty("kind").GetString() == "ai"));
        Assert.Equal("column-2", ai.GetProperty("sourceColumnId").GetString());
        Assert.Equal("ENTITY", ai.GetProperty("targetTableId").GetString());
        Assert.Equal("target-2", ai.GetProperty("targetColumnId").GetString());
        Assert.Equal("Synthetic semantic match", ai.GetProperty("reason").GetString());
        var question = new
        {
            resultVersion = allowed.Binding!.ResultVersion, resultFingerprint = allowed.Binding.ResultFingerprint,
            targetVersion = allowed.Binding.TargetVersion, targetFingerprint = allowed.Binding.TargetFingerprint,
            tableId = "ENTITY", question = "Explain the mapping", recentTurns = Array.Empty<object>()
        };
        var askRoute = $"/api/batches/{batch}/mapping/ask";
        Assert.Equal(HttpStatusCode.Forbidden, (await startViewer.PostAsJsonAsync(askRoute, question)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync(askRoute,
            question with { resultVersion = "stale" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync(askRoute,
            question with { tableId = "OTHER" })).StatusCode);
        Assert.Equal(1, app.Model.Count);
        app.Model.Answer = "Synthetic evidence explanation";
        var reply = await admin.PostAsJsonAsync(askRoute, question);
        Assert.Equal(HttpStatusCode.OK, reply.StatusCode);
        var answer = await Json(reply);
        Assert.Equal("Synthetic evidence explanation", answer.GetProperty("answer").GetString());
        Assert.False(answer.GetProperty("executionAllowed").GetBoolean());
        Assert.Equal(2, app.Model.Count);
        Assert.Equal(2, await app.RecordCountAsync());
        Assert.False(review.GetProperty("executionAllowed").GetBoolean());
        Assert.Equal(Names.Length, review.GetProperty("scope").GetProperty("sources").GetArrayLength());
        Assert.Equal(2, review.GetProperty("scope").GetProperty("targets").GetArrayLength());
        Assert.Empty(review.GetProperty("decisions").EnumerateArray());
        var decisionRoute = $"/api/batches/{batch}/mapping/target-1/decision";
        var body = new MappingDecisionBody("approve", "review-1",
            new(TargetSourceBinding.SystemId, file, "column-1"), "ENTITY", "TRANSFORM", "FORMAT",
            TransformationRule: """{"op":"unresolved","args":{}}""",
            SelectionKind: "reviewer_override", OverrideReason: "Synthetic review",
            ResultVersion: allowed.Binding!.ResultVersion, TargetVersion: allowed.Binding.TargetVersion);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync(decisionRoute,
            body with { Source = new("wrong", file, "column-1") })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync(decisionRoute,
            body with { TargetTableId = "WRONG" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync(decisionRoute,
            body with { OverrideReason = null })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync(decisionRoute,
            body with { ResultVersion = "old" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync(decisionRoute,
            body with { MappingType = "RENAME", ProcessType = "COPY", TransformationRule = null })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync(decisionRoute,
            body with { TransformationRule = """{"op":"cast","args":{}}""" })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsJsonAsync(decisionRoute, body)).StatusCode);
        var saved = Assert.Single((await Json(await admin.GetAsync(reviewRoute))).GetProperty("decisions").EnumerateArray());
        Assert.Equal("approved", saved.GetProperty("status").GetString());
        Assert.Equal("column-1", saved.GetProperty("sourceColumnId").GetString());
        Assert.False(saved.GetProperty("stale").GetBoolean());
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync(decisionRoute,
            body with { RequestId = "review-2", Source = new(TargetSourceBinding.SystemId, file, "column-2") })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync(
            $"/api/batches/{batch}/decisions/{saved.GetProperty("decisionId").GetGuid()}/undo", null)).StatusCode);
        Assert.Empty((await Json(await admin.GetAsync(reviewRoute))).GetProperty("decisions").EnumerateArray());
        using var viewer = app.CreateClient();
        viewer.DefaultRequestHeaders.Add("X-Dev-Role", "viewer");
        viewer.DefaultRequestHeaders.Add("X-Dev-Oid", Guid.NewGuid().ToString());
        Assert.Equal(HttpStatusCode.Forbidden, (await viewer.GetAsync(reviewRoute)).StatusCode);
        var checks = await Json(await admin.GetAsync($"/api/batches/{batch}/mapping/delivery-readiness"));
        Assert.False(checks.GetProperty("executionAllowed").GetBoolean());
        app.Silver.Value = [silver with { DeltaVersion = 3 }];
        var stale = await Check();
        Assert.False(stale.Allowed);
        Assert.Null(stale.Binding);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.GetAsync(reviewRoute)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync(decisionRoute,
            body with { RequestId = "stale-review" })).StatusCode);
        app.Silver.Value = [silver];
        Assert.True((await Check()).Allowed);
        var publishedDq = app.Meta.Value!;
        app.Meta.Value = new([], [publishedDq.Runs[0] with { PublishStatus = "NOT_PUBLISHED" }], []);
        Assert.False((await Check()).Allowed);
        Assert.Empty(app.ModelDelivery.Objects);
        app.Meta.Value = publishedDq;
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsJsonAsync(decisionRoute,
            body with { RequestId = "final-copy" })).StatusCode);
        var excluded = body with { RequestId = "final-exclude", Source = new(TargetSourceBinding.SystemId, file, "column-2"),
            TargetTableId = null, MappingType = "EXCLUDE", ProcessType = "NONE", TransformationRule = null };
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsJsonAsync(
            $"/api/batches/{batch}/mapping/column-2/decision", excluded)).StatusCode);
        Assert.Empty(app.ModelDelivery.Objects);
        var rejected = body with { Decision = "reject", RequestId = "final-reject",
            Source = new(TargetSourceBinding.SystemId, file, "column-3"), TargetTableId = null, MappingType = null,
            ProcessType = null, TransformationRule = null };
        var final = await admin.PostAsJsonAsync($"/api/batches/{batch}/mapping/column-3/decision", rejected);
        Assert.Equal(HttpStatusCode.NoContent, final.StatusCode);
        Assert.Equal("target_delivery_explicit_required", final.Headers.GetValues("X-Maps-Target-Delivery").Single());
        Assert.Empty(app.ModelDelivery.Objects);
        Assert.Empty(app.ModelDelivery.Writes);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync(
            $"/api/batches/{batch}/target/publish-model-with-mapping?expectedTargetVersion={Uri.EscapeDataString(allowed.Binding!.TargetVersion)}", null)).StatusCode);
        Assert.Equal(4, app.ModelDelivery.Objects.Count);
        var activeDecisions = (await Json(await admin.GetAsync(reviewRoute))).GetProperty("decisions").EnumerateArray().ToArray();
        Assert.Equal(3, activeDecisions.Length);
        var rejectedDecision = Assert.Single(activeDecisions.Where(d => d.GetProperty("status").GetString() == "rejected"));
        Assert.Equal(JsonValueKind.Null, rejectedDecision.GetProperty("targetTableId").ValueKind);
        Assert.Equal(JsonValueKind.Null, rejectedDecision.GetProperty("targetColumnId").ValueKind);
        using var delivery = JsonDocument.Parse(app.ModelDelivery.Objects.Single(kv => kv.Key.Contains("/column_mapping/")).Value);
        Assert.False(delivery.RootElement.GetProperty("executionAllowed").GetBoolean());
        Assert.Single(delivery.RootElement.GetProperty("mappings").EnumerateArray());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Common_target_pins_and_delivers_two_independent_rule_reviews(bool recommend)
    {
        using var app = new App(stage12Enabled: true, realReviewAuthority: true);
        await app.SeedBatchAsync();
        using var admin = app.Admin();
        var secondId = Guid.NewGuid();
        var first = app.FileId.ToString("D");
        var second = secondId.ToString("D");
        var batch = app.BatchId.ToString("D");
        var inputs = new[]
        {
            (Id: app.FileId, Schema: "schema-a", Columns: new[] { "COMPLAINT_ID", "COMPLAINT_CONTENT", "REG_DT", "A_UNUSED" }, Format: "yyyy/MM/dd HH:mm"),
            (Id: secondId, Schema: "schema-b", Columns: new[] { "Id", "Consult_Content__c", "Consult_Datetime__c", "B_UNUSED" }, Format: "yyyy-MM-dd HH:mm:ss"),
        };
        var date = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            var row = await db.Batches.SingleAsync(x => x.Id == app.BatchId);
            row.ReviewedAt = date;
            row.ProfilingRunId = "profile-synthetic";
            db.BatchFiles.Add(new BatchFile { Id = secondId, BatchId = app.BatchId, Name = "synthetic-b.csv",
                OriginalName = "synthetic-b.csv", Format = "CSV" });
            db.Decisions.AddRange(inputs.Select(input => new Decision { BatchId = app.BatchId,
                Stage = SilverLoad.Stage, Action = SilverLoad.Approve, Target = input.Id.ToString("D"),
                At = date.AddMinutes(6), Actor = "synthetic" }));
            await db.SaveChangesAsync();
        }
        foreach (var input in inputs)
            app.RegisterSchema(input.Schema, input.Columns, input.Id, ["STRING"]);
        app.Bronze.Tables = inputs.Select(input => new BronzeTableInfo("bronze_file_" + input.Id.ToString("N"),
            "synthetic.csv", 2, input.Columns)).ToArray();
        app.Fabric.ProfilingRun = new("succeeded", date, date.AddMinutes(5), null, []);
        app.Meta.Value = new([], inputs.Select(input => new DqRunRow("dq-" + input.Schema, 1, input.Id.ToString("D"),
            "DQ", "SUCCEEDED", date.AddMinutes(1), date.AddMinutes(4), null, null, "CANDIDATE_PUBLISHED",
            input.Schema, "rules-1", batch)).ToArray(), []);
        var silver = inputs.Select(input => new SilverLoadRow(input.Id.ToString("D"), batch, 1, "dq-" + input.Schema,
            "silver_file_" + input.Schema, "SUCCEEDED", date.AddMinutes(7), date.AddMinutes(8), null, null, 2, 2, 3,
            "snapshot-" + input.Schema, "COMPLETED", input.Schema,
            SourceSchemaEvaluator.SchemaHash(input.Columns.Select((name, i) => (i + 1, name, "string"))),
            "silver-run-" + input.Schema)).ToArray();
        app.Silver.Value = silver;
        var references = new List<object>();
        foreach (var input in inputs)
        {
            var fileId = input.Id.ToString("D");
            var metadata = await Json(await admin.PostAsJsonAsync(Analysis, new { batchId = app.BatchId, fileId }));
            references.Add(new { fileId, schemaRevision = metadata.GetProperty("revision").GetString() });
        }
        var confirmation = await Json(await admin.PostAsJsonAsync($"/api/batches/{batch}/target/confirm", new
        {
            requestId = "common-synthetic-confirm", customerProvided = false, sourceReferences = references,
            tables = new[] { new { tableId = "CONSULTATION_EVENT", name = "Consultation event", primaryKeyColumnId = "id",
                keyPolicy = new TargetKeyPolicy("FROM_SOURCE", "QUARANTINE_ALL"),
                columns = new[] {
                    new { columnId = "id", name = "EVENT_ID", dataType = "string", isNew = true, reviewed = true,
                        physicalDataType = "VARCHAR(50)", logicalLabel = "Consultation event ID" },
                    new { columnId = "content", name = "EVENT_CNTNT", dataType = "string", isNew = true, reviewed = true,
                        physicalDataType = "TEXT", logicalLabel = "Consultation content" },
                    new { columnId = "time", name = "EVENT_DTM", dataType = "datetime", isNew = true, reviewed = true,
                        physicalDataType = "TIMESTAMP", logicalLabel = "Consultation time" },
                } } },
        }));
        var revision = confirmation.GetProperty("revision").GetString();
        var routes = $"/api/batches/{batch}";
        using (var inventoryScope = app.Services.CreateScope())
        {
            var db = inventoryScope.ServiceProvider.GetRequiredService<MapsDbContext>();
            var companyId = await db.Batches.Where(b => b.Id == app.BatchId).Select(b => b.CompanyId).SingleAsync();
            var inventory = await Json(await admin.GetAsync($"/api/companies/{companyId:D}/target-tables"));
            var row = Assert.Single(inventory.GetProperty("tables").EnumerateArray());
            Assert.Equal("independent", row.GetProperty("mappingMode").GetString());
        }
        Assert.Equal(HttpStatusCode.Conflict, (await admin.GetAsync(routes + "/mapping/review")).StatusCode);
        string Start(string file) => routes + $"/mapping/start?fileId={file}&expectedTargetVersion={revision}";
        string Review(string file) => routes + $"/mapping/review?fileId={file}";
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync(Start(Guid.NewGuid().ToString("D")), null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync(
            routes + $"/mapping/start?fileId={first}&recommend=true", null)).StatusCode);

        app.Model.Answer = """{"recommendations":[]}""";
        var bindings = new List<string>();
        foreach (var input in inputs)
        {
            var file = input.Id.ToString("D");
            var historyReads = app.Meta.HistoryReads;
            app.Meta.FailAggregateRead = true;
            try
            {
                var startRoute = Start(file) + (recommend ? "&recommend=true" : "");
                Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync(startRoute, null)).StatusCode);
                Assert.True(app.Meta.HistoryReads > historyReads);
            }
            finally { app.Meta.FailAggregateRead = false; }
            var review = await Json(await admin.GetAsync(Review(file)));
            Assert.False(review.GetProperty("executionAllowed").GetBoolean());

            if (recommend)
            {
                var aiScope = review.GetProperty("scope");
                Assert.Equal("ai_mapping_suggestions",
                    aiScope.GetProperty("recommendationKind").GetString());
                Assert.True(aiScope.GetProperty("modelUsed").GetBoolean());

                var modelCalls = app.Model.Count;
                Assert.Equal(HttpStatusCode.NoContent,
                    (await admin.PostAsync(Start(file) + "&recommend=true", null)).StatusCode);
                Assert.Equal(modelCalls, app.Model.Count);
            }
            var binding = review.GetProperty("binding");
            var resultVersion = binding.GetProperty("resultVersion").GetString();
            bindings.Add(resultVersion!);
            Assert.Empty(review.GetProperty("decisions").EnumerateArray());
            Assert.Equal(revision, binding.GetProperty("targetVersion").GetString());
            var items = new List<ReviewBatchItem>();
            foreach (var (source, target, type, process, rule) in new[]
            {
                ("column-1", "id", "RENAME", "COPY", (string?)null),
                ("column-2", "content", "RENAME", "COPY", null),
                ("column-3", "time", "TRANSFORM", "FORMAT", JsonSerializer.Serialize(new { op = "parse_timestamp", args = new { format = input.Format } })),
                ("column-4", "column-4", "EXCLUDE", "NONE", null),
            })
                items.Add(new(target, new("approve", Guid.NewGuid().ToString("D"), new(TargetSourceBinding.SystemId, file, source),
                    type == "EXCLUDE" ? null : "CONSULTATION_EVENT", type, process, rule,
                    SelectionKind: "reviewer_override", OverrideReason: "Synthetic review",
                    ResultVersion: resultVersion, TargetVersion: revision)));
            var request = new CompleteMappingReviewBody(resultVersion, binding.GetProperty("resultFingerprint").GetString(),
                revision, binding.GetProperty("targetFingerprint").GetString(), [], items);
            Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsJsonAsync(routes + $"/mapping/complete-review?fileId={file}", request)).StatusCode);
            var publish = routes + $"/target/publish-model-with-mapping?fileId={file}&expectedTargetVersion={revision}";
            Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync(publish, null)).StatusCode);
            Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync(publish, null)).StatusCode);
        }
        Assert.NotEqual(bindings[0], bindings[1]);

        using (var executionScope = app.Services.CreateScope())
        {
            var services = executionScope.ServiceProvider;
            var db = services.GetRequiredService<MapsDbContext>();
            var deliveryService = services.GetRequiredService<TargetModelDelivery>();
            var executionEvidence = services.GetRequiredService<MappingExecutionEvidence>();
            var releaseStore = services.GetRequiredService<ExecutionReleaseStore>();
            var releaseIds = new List<Guid>();

            foreach (var input in inputs)
            {
                var delivered = await deliveryService.PublishMappedAsync(
                    app.BatchId,
                    db,
                    services.GetRequiredService<ITargetDocumentReader>(),
                    services.GetRequiredService<IMappingAuthority>(),
                    services.GetRequiredService<IMappingResultReader>(),
                    services.GetRequiredService<ISourceSchemaReader>(),
                    CancellationToken.None,
                    revision,
                    fileId: input.Id);

                Assert.Equal("stored", delivered.State);
                Assert.NotNull(delivered.Reference);

                var reference = delivered.Reference!;
                Assert.Equal(input.Id.ToString("D"), reference.FileId);
                Assert.NotNull(await executionEvidence.ReadAsync(
                    reference, CancellationToken.None));

                var release = await releaseStore.CaptureAsync(
                    reference, CancellationToken.None);

                Assert.NotNull(release);
                Assert.Equal(input.Id, release!.FileId);
                Assert.Null(release.ActivatedAt);
                Assert.Null(release.DispatchId);
                Assert.NotNull(await releaseStore.CurrentAsync(
                    release, CancellationToken.None));

                var replay = await releaseStore.CaptureAsync(
                    reference, CancellationToken.None);

                Assert.Equal(release.Id, replay!.Id);

                var otherFile = inputs.Single(item => item.Id != input.Id).Id;
                var wrongScope = reference with
                {
                    FileId = otherFile.ToString("D")
                };

                Assert.Null(await executionEvidence.ReadAsync(
                    wrongScope, CancellationToken.None));

                releaseIds.Add(release.Id);
            }

            Assert.Equal(2, releaseIds.Distinct().Count());
        }
        Assert.Equal(2, await app.RecordCountAsync());
        Assert.Equal(8, app.ModelDelivery.Objects.Count);
        Assert.Equal(recommend ? 2 : 0, app.Model.Count);
        var published = app.ModelDelivery.Objects.Where(item => item.Key.Contains("/column_mapping/"))
            .Select(item => JsonDocument.Parse(item.Value)).ToList();
        try
        {
            foreach (var input in inputs)
            {
                var delivery = Assert.Single(published.Where(doc => doc.RootElement.GetProperty("source")
                    .GetProperty("fileId").GetString() == input.Id.ToString("D"))).RootElement;
                Assert.False(delivery.GetProperty("executionAllowed").GetBoolean());
                Assert.Equal(confirmation.GetProperty("structureFingerprint").GetString(),
                    delivery.GetProperty("targetRef").GetProperty("structureFingerprint").GetString());
                Assert.Equal(confirmation.GetProperty("decisionId").GetGuid(),
                    delivery.GetProperty("targetRef").GetProperty("targetDecisionId").GetGuid());
                var links = delivery.GetProperty("mappings").EnumerateArray().ToArray();
                Assert.Equal(new[] { "VARCHAR(50)", "TEXT", "TIMESTAMP" },
                    links.Select(link => link.GetProperty("targetDataType").GetString()));
                Assert.Equal(new[] { "identity", "identity", "parse_timestamp" },
                    links.Select(link => link.GetProperty("transform").GetProperty("operation").GetString()));
                Assert.Equal(input.Format,
                    links[2].GetProperty("transform").GetProperty("args").GetProperty("sourceFormat").GetString());
            }
        }
        finally
        {
            foreach (var document in published) document.Dispose();
        }
        var firstReview = await Json(await admin.GetAsync(Review(first)));
        Assert.Equal(4, firstReview.GetProperty("decisions").GetArrayLength());
        app.Silver.Value = [silver[0], silver[1] with { DeltaVersion = 4 }];
        Assert.Equal(HttpStatusCode.Conflict, (await admin.GetAsync(Review(second))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync(Start(second), null)).StatusCode);
        Assert.Empty((await Json(await admin.GetAsync(Review(second)))).GetProperty("decisions").EnumerateArray());
        Assert.Equal(4, (await Json(await admin.GetAsync(Review(first)))).GetProperty("decisions").GetArrayLength());
    }

    [Fact]
    public async Task Approval_stays_blocked_and_the_python_result_contract_is_still_registered()
    {
        using var app = await Ready();
        using var scope = app.Services.CreateScope();
        var authority = Assert.IsType<VerifiedMappingReviewAuthority>(scope.ServiceProvider.GetRequiredService<IMappingAuthority>());
        var gate = await authority.CheckAsync(app.BatchId, default);
        Assert.False(gate.Allowed);
        Assert.Null(gate.Binding);
        // The Python envelope registration route still exists and rejects an empty body instead of disappearing.
        var response = await app.Admin().PostAsJsonAsync($"/api/batches/{app.BatchId}/mapping/results", new { pipelineBatchId = "", requestId = "" });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task The_matching_confirmed_table_is_chosen_among_several_and_the_binding_names_it()
    {
        using var app = await Ready();
        var admin = app.Admin();
        var (revision, candidate) = await Probe(app, admin);
        await app.ConfirmTablesAsync(App.Revision,
            new TargetTableDoc("tbl-0", "other", [new("target-1", "OTHER_COL", "string", "")]),
            new TargetTableDoc("tbl-1", "customers", Columns(candidate)));
        var body = await Json(await Analyze(app, admin, revision, candidate));
        Assert.Equal("registered", body.GetProperty("registration").GetProperty("state").GetString());
        var stored = await Json(await app.Admin().GetAsync($"/api/batches/{app.BatchId}/mapping"));
        Assert.All(stored.GetProperty("targetBinding").EnumerateArray(), row => Assert.Equal("tbl-1", row.GetProperty("table_id").GetString()));
    }

    [Fact]
    public async Task Ambiguous_extra_or_misnumbered_confirmed_tables_are_not_registered()
    {
        foreach (var scenario in new[] { "duplicate", "extra-column", "wrong-id" })
        {
            using var app = await Ready();
            var admin = app.Admin();
            var (revision, candidate) = await Probe(app, admin);
            var columns = Columns(candidate);
            switch (scenario)
            {
                case "duplicate":
                    await app.ConfirmTablesAsync(App.Revision, new TargetTableDoc("tbl-1", "a", columns), new TargetTableDoc("tbl-2", "b", columns));
                    break;
                case "extra-column":
                    await app.ConfirmTargetAsync(App.Revision, [.. columns, new TargetColumnDoc("target-3", "EXTRA", "string", "")]);
                    break;
                default:
                    await app.ConfirmTargetAsync(App.Revision, new TargetColumnDoc("col-1", "CUSTOMER_COUNT", "integer", candidate.TermId), new("target-2", "NEW_COL", "string", ""));
                    break;
            }
            var body = await Json(await Analyze(app, admin, revision, candidate));
            Assert.Equal("target_draft_mismatch", body.GetProperty("registration").GetProperty("reason").GetString());
            Assert.False(body.TryGetProperty("resultVersion", out _));
            Assert.Equal(0, await app.RecordCountAsync());
        }
    }

    [Fact]
    public async Task A_retry_with_the_same_request_id_but_different_input_is_a_conflict_and_never_returns_the_old_result()
    {
        using var app = await Ready();
        var admin = app.Admin();
        var (revision, candidate) = await Probe(app, admin);
        await app.ConfirmTargetAsync(App.Revision, Columns(candidate));
        var first = await Json(await Analyze(app, admin, revision, candidate));
        var ok = await Json(await admin.PostAsJsonAsync(Suggestions, new { previewId = first.GetProperty("previewId").GetString(), requestId = "suggest-001" }));
        Assert.Equal("result-002", ok.GetProperty("resultVersion").GetString());

        // A second preview with a different draft (different rule mapping) reuses the same requestId.
        var other = await Json(await Analyze(app, admin, revision, candidate, name: "OTHER_NAME"));
        var response = await admin.PostAsJsonAsync(Suggestions, new { previewId = other.GetProperty("previewId").GetString(), requestId = "suggest-001" });
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var error = await Json(response);
        Assert.Equal("MAPPING_RESULT_REQUEST_CONFLICT", error.GetProperty("code").GetString());
        Assert.False(error.TryGetProperty("resultVersion", out _));
        Assert.Equal(1, app.Model.Count);
        Assert.Equal(2, await app.RecordCountAsync());

        // An invalid request id is rejected before anything runs.
        var invalid = await admin.PostAsJsonAsync(Suggestions, new { previewId = first.GetProperty("previewId").GetString(), requestId = "bad id!" });
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
    }

    [Fact]
    public async Task A_retry_is_re_verified_against_the_current_target_document_and_source_revision()
    {
        using var app = await Ready();
        var admin = app.Admin();
        var (revision, candidate) = await Probe(app, admin);
        await app.ConfirmTargetAsync(App.Revision, Columns(candidate));
        var preview = await Json(await Analyze(app, admin, revision, candidate));
        var previewId = preview.GetProperty("previewId").GetString();
        Assert.Equal(HttpStatusCode.OK, (await admin.PostAsJsonAsync(Suggestions, new { previewId, requestId = "suggest-001" })).StatusCode);
        Assert.Equal(1, app.Model.Count);

        // Source schema changed on the server: the stored result is not replayed.
        app.RegisterSchema("schema-b", ["CUST_CNT", "CUST_SE_NM", "ended_at"]);
        var staleSource = await admin.PostAsJsonAsync(Suggestions, new { previewId, requestId = "suggest-001" });
        Assert.Equal(HttpStatusCode.Conflict, staleSource.StatusCode);
        Assert.Equal("MAPPING_RESULT_STALE_SOURCE", (await Json(staleSource)).GetProperty("code").GetString());
        app.RegisterSchema("schema-a");

        // A changed inferred type must invalidate a retry even if the schema hash is unchanged.
        var fileKey = app.FileId.ToString("D");
        var originalRegistry = app.Schema.Registry[fileKey];
        app.Schema.Registry[fileKey] = originalRegistry with
        {
            Inferences = originalRegistry.Inferences.Select((r, i) => i == 0 ? r with { InferredDataType = "STRING" } : r).ToArray()
        };
        var staleProfile = await admin.PostAsJsonAsync(Suggestions, new { previewId, requestId = "suggest-001" });
        Assert.Equal(HttpStatusCode.Conflict, staleProfile.StatusCode);
        Assert.Equal("MAPPING_RESULT_STALE_SOURCE", (await Json(staleProfile)).GetProperty("code").GetString());
        app.Schema.Registry[fileKey] = originalRegistry;

        // The confirmed Target document in the store was altered although the confirmation record is unchanged.
        var targetKey = app.Store.Objects.Keys.Single(k => k.Contains("/target_confirmed/", StringComparison.Ordinal));
        var original = app.Store.Objects[targetKey];
        app.Store.Mutate(targetKey, node => node["customer_provided"] = true);
        var tampered = await admin.PostAsJsonAsync(Suggestions, new { previewId, requestId = "suggest-001" });
        Assert.Equal(HttpStatusCode.Conflict, tampered.StatusCode);
        Assert.Equal("MAPPING_RESULT_TARGET_MISMATCH", (await Json(tampered)).GetProperty("code").GetString());
        app.Store.Objects[targetKey] = original;

        // Everything restored: the retry is served from the stored result without calling the model.
        var replay = await Json(await admin.PostAsJsonAsync(Suggestions, new { previewId, requestId = "suggest-001" }));
        Assert.Equal("result-002", replay.GetProperty("resultVersion").GetString());
        Assert.Equal(1, app.Model.Count);
    }

    [Fact]
    public async Task Approval_is_blocked_with_or_without_a_registered_version()
    {
        using var app = await Ready();
        var admin = app.Admin();
        var (revision, candidate) = await Probe(app, admin);
        await app.ConfirmTargetAsync(App.Revision, Columns(candidate));
        var decision = new { decision = "approve", requestId = "d-1", source = new { systemId = "s", tableId = "t", columnId = "column-1" }, targetTableId = "tbl-1",
            mappingType = "DIRECT", processType = "COPY", resultVersion = "result-001", targetVersion = App.Revision };

        app.Writer.Fails = true;
        var failed = await Json(await Analyze(app, admin, revision, candidate));
        Assert.False(failed.TryGetProperty("resultVersion", out _));
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync($"/api/batches/{app.BatchId}/mapping/target-1/decision", decision)).StatusCode);

        app.Writer.Fails = false;
        var registered = await Json(await Analyze(app, admin, revision, candidate));
        Assert.Equal("result-001", registered.GetProperty("resultVersion").GetString());
        Assert.False(registered.GetProperty("approvalEligible").GetBoolean());
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync($"/api/batches/{app.BatchId}/mapping/target-1/decision", decision)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync($"/api/batches/{app.BatchId}/mapping/approve-sure", new { scope = "all" })).StatusCode);
    }
}
