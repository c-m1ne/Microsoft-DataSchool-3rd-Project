// 2026-11-23(Mon) [AI Target design reads the Fabric pipeline's Source schema metadata] added tests for source listing, META schema verification and analysis
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Endpoints;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Xunit;

namespace Maps.Api.Tests;

public class BronzeSourceTests : IClassFixture<BronzeSourceTests.Factory>
{
    const string Sources = "/api/ai-validation/bronze-sources";

    public class FakeSchemaReader : ISourceSchemaReader
    {
        public Dictionary<string, SchemaRegistryRecords> Registry { get; } = new();
        public Task<SchemaRegistryRecords?> GetRegistryAsync(Guid batchId, string fileId, CancellationToken ct)
        {
            if (!Registry.TryGetValue(fileId, out var r)) return Task.FromResult<SchemaRegistryRecords?>(new([], [], []));
            // Mirrors the SQL filter: inference rows are selected by (batch_id, file_id).
            return Task.FromResult<SchemaRegistryRecords?>(r with { Inferences = r.Inferences.Where(i => i.BatchId == batchId.ToString("D")).ToList() });
        }
    }

    public class Factory : WebApplicationFactory<Program>
    {
        public FabricStartTests.FakeFabric Fabric { get; } = new();
        public BronzeResultTests.FakeBronze Bronze { get; } = new();
        public FakeSchemaReader Schema { get; } = new();
        protected override void ConfigureWebHost(IWebHostBuilder b) =>
            b.UseEnvironment("Development")
             .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
             {
                 ["DirectSourceCsv:Enabled"] = "true",
                 ["DirectSourceCsv:AllowDevelopmentAuth"] = "true",
             }))
             .ConfigureServices(s =>
             {
                 foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                 s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("bronze-source"));
                 s.AddSingleton<IFabricGateway>(Fabric);
                 s.AddSingleton<IBronzeReader>(Bronze);
                 s.AddSingleton<ISourceSchemaReader>(Schema);
             });
    }

    readonly Factory f;
    public BronzeSourceTests(Factory f) => this.f = f;

    HttpClient As(string role, Guid? oid = null)
    {
        var c = f.CreateClient();
        c.DefaultRequestHeaders.Add("X-Dev-Role", role);
        c.DefaultRequestHeaders.Add("X-Dev-Oid", (oid ?? Guid.NewGuid()).ToString());
        return c;
    }

    static readonly Guid Admin = Guid.NewGuid();

    async Task<string> LoadedBatch(string company, params BronzeTableInfo[] tables)
    {
        await As("admin").PostAsJsonAsync("/api/companies", new { name = company, industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] });
        var requester = f.CreateClient();
        requester.DefaultRequestHeaders.Add("X-Dev-Role", "requester");
        var members = JsonDocument.Parse(await requester.GetStringAsync("/api/members/selectable")).RootElement;
        var companyId = members.EnumerateArray().First(t => t.GetProperty("company").GetString() == company).GetProperty("id").GetString()!;
        var created = await requester.PostAsJsonAsync("/api/batches", new { companyId });
        var batch = JsonDocument.Parse(await created.Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetString()!;
        await requester.PostAsync($"/api/batches/{batch}/upload/complete", null);
        Assert.Equal(HttpStatusCode.Accepted, (await As("admin").PostAsync($"/api/batches/{batch}/start", null)).StatusCode);
        f.Fabric.Run = new("succeeded", DateTime.UtcNow, DateTime.UtcNow, null, []);
        f.Bronze.Tables = tables;
        foreach (var table in tables) await RegisterWebFile(batch, table.FileId!, table.SourceFileName);
        return batch;
    }

    async Task RegisterWebFile(string batch, string file, string name)
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
        db.BatchFiles.Add(new Maps.Api.Domain.BatchFile { Id = Guid.Parse(file), BatchId = Guid.Parse(batch), Name = name, OriginalName = name, Format = "CSV" });
        await db.SaveChangesAsync();
    }

    static BronzeTableInfo Table(string fileId, string name) => new("bronze_file_" + fileId.Replace("-", ""), name, 42, ["ignored"]);

    static readonly string[] Names = ["CUST_CNT", "CUST_SE_NM", "started_at"];

    // Registers a synthetic Schema Definition, its file mapping and optional Type Inference rows.
    void Register(string batch, string fileId, bool withInference = true, string schemaId = "schema-a")
    {
        var hash = SourceSchemaEvaluator.SchemaHash(Names.Select((n, i) => (i + 1, n, "string")));
        var definition = Names.Select((n, i) => new SchemaDefinitionRow(schemaId, hash, Names.Length, i + 1, n, "string", true)).ToList();
        var types = new[] { "INTEGER", "STRING", "TIMESTAMP" };
        var inference = withInference
            ? Names.Select((n, i) => new TypeInferenceRow(batch, fileId, schemaId, i + 1, n, "string", types[i % 3], "SUCCESS")).ToList()
            : new List<TypeInferenceRow>();
        var previous = f.Schema.Registry.TryGetValue(fileId, out var p) ? p.Inferences : [];
        f.Schema.Registry[fileId] = new([new(fileId, schemaId, hash)], definition, [.. previous.Where(r => r.BatchId != batch), .. inference]);
    }

    static async Task<JsonElement> Json(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;

    [Fact]
    public void Schema_hash_matches_fabric_python_canonical_json()
    {
        // Reference digests produced with json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False).
        Assert.Equal("a61ce0a0a0ecfdace1144a644727a0698c6bf1dc379b20007ee2505f9bfadcdc",
            SourceSchemaEvaluator.SchemaHash([(1, "call_id", "string"), (2, "agent_code", "STRING "), (3, "started_at", "string")]));
        Assert.Equal("843ff5461b245c3a83f892d0031c23032fdafcc041e025905afe91342cb16841",
            SourceSchemaEvaluator.SchemaHash([(2, "상담 \"유형\"", "string"), (1, "back\\slash\ttab", "String"), (3, "ctl\u0001x", "string")]));
    }

    [Fact]
    public void Type_profile_hash_matches_fabric_and_detects_inference_changes()
    {
        TypeInferenceRow[] rows = [
            new("batch", "file", "schema", 2, "amount", "string", "INTEGER", "SUCCESS"),
            new("batch", "file", "schema", 1, "\uC0C1\uD488\uBA85", "string", "STRING", "SUCCESS")
        ];
        var expected = "0ecc2475f2e9bf139fbb647527bffd4af5be0a1986b0d9db6aabae4b78329013";
        Assert.Equal(expected, SourceSchemaEvaluator.TypeProfileHash(rows));
        Assert.Equal(expected, SourceSchemaEvaluator.TypeProfileHash(rows.Reverse()));
        Assert.NotEqual(expected, SourceSchemaEvaluator.TypeProfileHash([rows[0] with { InferredDataType = "STRING" }, rows[1]]));
        Assert.NotEqual(expected, SourceSchemaEvaluator.TypeProfileHash([rows[0] with { InferenceStatus = "NO_DATA" }, rows[1]]));
    }

    [Fact]
    public async Task Multi_file_batch_lists_each_source_with_its_own_metadata_state()
    {
        var fileA = Guid.NewGuid().ToString("D");
        var fileB = Guid.NewGuid().ToString("D");
        var fileC = Guid.NewGuid().ToString("D");
        var batch = await LoadedBatch("브론즈소스A", Table(fileA, "calls.csv"), Table(fileB, "agents.csv"), Table(fileC, "codes.csv"));
        Register(batch, fileA);
        Register(batch, fileB, withInference: false);

        var list = await Json(await As("admin").GetAsync($"{Sources}?batchId={batch}"));
        var sources = list.GetProperty("sources").EnumerateArray().ToDictionary(s => s.GetProperty("fileId").GetString()!);
        Assert.Equal(3, sources.Count);
        Assert.Equal("ready", sources[fileA].GetProperty("state").GetString());
        Assert.True(sources[fileA].GetProperty("typeInferenceAvailable").GetBoolean());
        Assert.Equal("type_pending", sources[fileB].GetProperty("state").GetString());
        Assert.Equal("schema-a", sources[fileB].GetProperty("schemaId").GetString());
        Assert.Equal("schema_pending", sources[fileC].GetProperty("state").GetString());
        Assert.Equal(JsonValueKind.Null, sources[fileC].GetProperty("schemaHash").ValueKind);
        Assert.Equal(JsonValueKind.Null, sources[fileC].GetProperty("columnCount").ValueKind);
    }

    [Fact]
    public async Task Missing_metadata_is_not_ready_and_is_never_replaced_by_another_file_schema()
    {
        var registered = Guid.NewGuid().ToString("D");
        var missing = Guid.NewGuid().ToString("D");
        var batch = await LoadedBatch("브론즈소스B", Table(registered, "calls.csv"), Table(missing, "calls_copy.csv"));
        Register(batch, registered);

        foreach (var response in new[] {
            await As("admin").GetAsync($"{Sources}/{missing}?batchId={batch}"),
            await As("admin").PostAsJsonAsync($"{Sources}/analysis", new { batchId = batch, fileId = missing }) })
        {
            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            var body = await Json(response);
            Assert.Equal("SCHEMA_NOT_READY", body.GetProperty("code").GetString());
            Assert.Equal("schema_metadata_missing", body.GetProperty("reason").GetString());
        }
    }

    [Fact]
    public async Task Type_pending_source_can_be_reviewed_but_its_columns_cannot_enter_a_draft()
    {
        var file = Guid.NewGuid().ToString("D");
        var batch = await LoadedBatch("브론즈소스B2", Table(file, "calls.csv"));
        Register(batch, file, withInference: false);
        var admin = As("admin", Admin);

        var detail = await Json(await admin.GetAsync($"{Sources}/{file}?batchId={batch}"));
        Assert.Equal("type_pending", detail.GetProperty("state").GetString());
        Assert.All(detail.GetProperty("columns").EnumerateArray(), c =>
        {
            Assert.Equal(JsonValueKind.Null, c.GetProperty("inferredType").ValueKind);
            Assert.Equal("type_pending", c.GetProperty("status").GetString());
            Assert.Equal("string", c.GetProperty("sourceDataType").GetString());
        });

        var result = await Json(await admin.PostAsJsonAsync($"{Sources}/analysis", new { batchId = batch, fileId = file }));
        Assert.Equal(Names, result.GetProperty("searchedColumns").EnumerateArray().Select(x => x.GetString()).ToArray());
        Assert.All(result.GetProperty("inferredColumns").EnumerateArray(), c => Assert.Equal("type_pending", c.GetProperty("status").GetString()));
        var candidate = result.GetProperty("standardization")[0].GetProperty("candidates")[0];
        var drafted = await admin.PostAsJsonAsync($"{Sources}/analysis", new { batchId = batch, fileId = file, draft = new
        {
            sourceRevision = result.GetProperty("revision").GetString(),
            selections = new[] { new { sourceId = "column-1", candidateId = candidate.GetProperty("id").GetString(), name = "CUSTOMER_COUNT",
                type = "integer", version = candidate.GetProperty("version").GetString() } },
        } });
        Assert.Equal(HttpStatusCode.BadRequest, drafted.StatusCode);
        Assert.Equal("INVALID_DRAFT", (await Json(drafted)).GetProperty("code").GetString());
    }

    [Fact]
    public async Task Ready_source_feeds_meta_columns_into_recommendation_and_target_draft()
    {
        var file = Guid.NewGuid().ToString("D");
        var batch = await LoadedBatch("브론즈소스C", Table(file, "calls.csv"));
        Register(batch, file);
        var admin = As("admin", Admin);

        var analysis = await admin.PostAsJsonAsync($"{Sources}/analysis", new { batchId = batch, fileId = file });
        analysis.EnsureSuccessStatusCode();
        var result = await Json(analysis);
        var hash = SourceSchemaEvaluator.SchemaHash(Names.Select((n, i) => (i + 1, n, "string")));
        Assert.Equal("fabric_bronze", result.GetProperty("mode").GetString());
        Assert.Equal(hash, result.GetProperty("revision").GetString());
        Assert.Equal(JsonValueKind.Null, result.GetProperty("rowCount").ValueKind);
        var source = result.GetProperty("source");
        Assert.Equal("fabric_bronze", source.GetProperty("kind").GetString());
        Assert.Equal(file, source.GetProperty("fileId").GetString());
        Assert.Equal(batch, source.GetProperty("batchId").GetString());
        Assert.Equal(hash, source.GetProperty("schemaHash").GetString());
        Assert.Equal("schema-a", source.GetProperty("schemaId").GetString());
        Assert.Equal(Names, result.GetProperty("searchedColumns").EnumerateArray().Select(x => x.GetString()).ToArray());
        Assert.Equal(Names, result.GetProperty("standardization").EnumerateArray().Select(x => x.GetProperty("sourceName").GetString()).ToArray());
        Assert.Equal(["integer", "string", "datetime"], result.GetProperty("inferredColumns").EnumerateArray().Select(x => x.GetProperty("type").GetString()).ToArray());
        Assert.False(result.GetProperty("approvalEligible").GetBoolean());
        Assert.False(result.GetProperty("executionAllowed").GetBoolean());

        var previewId = result.GetProperty("previewId").GetString();
        var candidate = result.GetProperty("standardization")[0].GetProperty("candidates")[0];
        var answer = await admin.PostAsJsonAsync("/api/ai-validation/source-csv/assistant",
            new { previewId, sourceId = "column-1", candidateId = candidate.GetProperty("id").GetString(), text = "추천 근거는?" });
        answer.EnsureSuccessStatusCode();
        Assert.Equal(hash, (await Json(answer)).GetProperty("revision").GetString());
        var stranger = await As("admin").PostAsJsonAsync("/api/ai-validation/source-csv/assistant",
            new { previewId, sourceId = "column-1", candidateId = candidate.GetProperty("id").GetString(), text = "추천 근거는?" });
        Assert.Equal(HttpStatusCode.NotFound, stranger.StatusCode);

        var draft = new
        {
            sourceRevision = hash,
            selections = new[] { new { sourceId = "column-1", candidateId = candidate.GetProperty("id").GetString(), name = "CUSTOMER_COUNT",
                type = "integer", version = candidate.GetProperty("version").GetString() } }
        };
        var drafted = await admin.PostAsJsonAsync($"{Sources}/analysis", new { batchId = batch, fileId = file, draft });
        drafted.EnsureSuccessStatusCode();
        var draftResult = await Json(drafted);
        var target = Assert.Single(draftResult.GetProperty("targetDraft").GetProperty("columns").EnumerateArray());
        Assert.Equal("column-1", target.GetProperty("sourceId").GetString());
        Assert.False(draftResult.GetProperty("targetDraft").GetProperty("confirmed").GetBoolean());
        Assert.Equal("candidate", draftResult.GetProperty("mapping").GetProperty("targets")[0].GetProperty("status").GetString());

        var stale = await admin.PostAsJsonAsync($"{Sources}/analysis", new { batchId = batch, fileId = file,
            draft = draft with { sourceRevision = new string('0', 64) } });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal("SOURCE_REVISION_CHANGED", (await Json(stale)).GetProperty("code").GetString());
        var expected = await admin.PostAsJsonAsync($"{Sources}/analysis", new { batchId = batch, fileId = file, expectedRevision = new string('1', 64) });
        Assert.Equal(HttpStatusCode.Conflict, expected.StatusCode);
    }

    [Fact]
    public async Task File_ids_outside_the_batch_bronze_snapshot_are_rejected()
    {
        var mine = Guid.NewGuid().ToString("D");
        var other = Guid.NewGuid().ToString("D");
        var otherBatch = await LoadedBatch("브론즈소스D2", Table(other, "calls.csv"));
        Register(otherBatch, other);
        var batch = await LoadedBatch("브론즈소스D", Table(mine, "calls.csv"));
        Register(batch, mine);
        var admin = As("admin");

        // A file id from another batch, an id that never reached Bronze and a file name are all refused.
        Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync($"{Sources}/{other}?batchId={batch}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync($"{Sources}/{Guid.NewGuid():D}?batchId={batch}")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.GetAsync($"{Sources}/calls.csv?batchId={batch}")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.GetAsync($"{Sources}/{mine.ToUpperInvariant()}?batchId={batch}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync($"{Sources}?batchId={Guid.NewGuid()}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"{Sources}/{mine}?batchId={batch}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await As("viewer").GetAsync($"{Sources}?batchId={batch}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester").GetAsync($"{Sources}?batchId={batch}")).StatusCode);
    }

    [Fact]
    public async Task Inference_rows_of_another_batch_are_not_used()
    {
        // The same file id registered for an earlier batch must not make this batch look inferred.
        var file = Guid.NewGuid().ToString("D");
        var earlier = await LoadedBatch("브론즈소스J1");
        Register(earlier, file);
        var batch = await LoadedBatch("브론즈소스J2", Table(file, "calls.csv"));
        var detail = await Json(await As("admin").GetAsync($"{Sources}/{file}?batchId={batch}"));
        Assert.Equal("type_pending", detail.GetProperty("state").GetString());
    }

    [Fact]
    public async Task Source_ids_are_not_required_to_follow_any_id_scheme()
    {
        // Bronze ids can be legacy UUIDv5 values or web ids, including file_id == batch_id; the lookup does not convert them.
        var legacy = "abcdef01-0000-5000-8000-000000000001";
        var batch = await LoadedBatch("브론즈소스E", Table(legacy, "legacy.csv"));
        Register(batch, legacy);
        Assert.Equal("ready", (await Json(await As("admin").GetAsync($"{Sources}/{legacy}?batchId={batch}"))).GetProperty("state").GetString());

        var sameAsBatch = await LoadedBatch("브론즈소스F");
        await RegisterWebFile(sameAsBatch, sameAsBatch, "single.csv");
        Register(sameAsBatch, sameAsBatch);
        Assert.Equal("ready", (await Json(await As("admin").GetAsync($"{Sources}/{sameAsBatch}?batchId={sameAsBatch}"))).GetProperty("state").GetString());
    }

    [Fact]
    public async Task Source_listing_does_not_depend_on_bronze_run_status()
    {
        var file = Guid.NewGuid().ToString("D");
        var batch = await LoadedBatch("브론즈소스G", Table(file, "calls.csv"));
        f.Fabric.Run = new("running", DateTime.UtcNow, null, null, []);
        var response = await As("admin").GetAsync($"{Sources}?batchId={batch}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("schema_pending", (await Json(response)).GetProperty("sources")[0].GetProperty("state").GetString());
    }

    [Fact]
    public async Task Inconsistent_registry_is_rejected_with_a_reason()
    {
        var file = Guid.NewGuid().ToString("D");
        var batch = await LoadedBatch("브론즈소스H", Table(file, "calls.csv"));
        Register(batch, file);
        var registry = f.Schema.Registry[file];
        f.Schema.Registry[file] = registry with { Mappings = [registry.Mappings[0] with { SchemaHash = new string('f', 64) }] };
        var response = await As("admin").GetAsync($"{Sources}/{file}?batchId={batch}");
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var body = await Json(response);
        Assert.Equal("SCHEMA_REVISION_MISMATCH", body.GetProperty("code").GetString());
        Assert.Equal("schema_definition_incomplete", body.GetProperty("reason").GetString());
        var list = await Json(await As("admin").GetAsync($"{Sources}?batchId={batch}"));
        Assert.Equal("mismatch", list.GetProperty("sources")[0].GetProperty("state").GetString());
    }

    [Fact]
    public async Task Not_configured_meta_returns_503_instead_of_falling_back()
    {
        await using var plain = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["DirectSourceCsv:Enabled"] = "true",
                ["DirectSourceCsv:AllowDevelopmentAuth"] = "true",
            }))
            .ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("bronze-source-plain"));
            }));
        var client = plain.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Role", "admin");
        var response = await client.GetAsync($"{Sources}?batchId={Guid.NewGuid()}");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal("FABRIC_NOT_CONFIGURED", (await Json(response)).GetProperty("code").GetString());
    }
}

public class SourceSchemaEvaluatorTests
{
    static readonly Guid Batch = Guid.Parse("11111111-2222-4333-8444-555555555555");
    const string File = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    static readonly string[] Names = ["call_id", "agent_code", "started_at"];
    static readonly string Hash = SourceSchemaEvaluator.SchemaHash(Names.Select((n, i) => (i + 1, n, "string")));

    static SchemaRegistryRecords Registry(bool inference = true) => new(
        [new(File, "schema-a", Hash)],
        Names.Select((n, i) => new SchemaDefinitionRow("schema-a", Hash, 3, i + 1, n, "string", i != 0)).ToList(),
        inference ? Names.Select((n, i) => new TypeInferenceRow(Batch.ToString("D"), File, "schema-a", i + 1, n, "string",
            i == 2 ? "TIMESTAMP" : i == 1 ? "UNKNOWN" : "INTEGER", i == 1 ? "UNKNOWN" : "SUCCESS")).ToList() : []);

    static string? Issue(SchemaRegistryRecords r) => SourceSchemaEvaluator.Evaluate(Batch, File, r).Issue;

    [Fact]
    public void Ready_maps_fabric_types_and_keeps_unresolved_columns_unconfirmed()
    {
        var (view, issue) = SourceSchemaEvaluator.Evaluate(Batch, File, Registry());
        Assert.Null(issue);
        Assert.Equal("ready", view!.State);
        Assert.Equal(Hash, view.Revision);
        Assert.Equal(["integer", null, "datetime"], view.Columns.Select(c => c.InferredType).ToArray());
        Assert.Equal(["inferred", "unresolved", "inferred"], view.Columns.Select(c => c.Status).ToArray());
        Assert.False(view.Columns[0].Nullable);
    }

    [Fact]
    public void Definition_without_type_inference_is_type_pending()
    {
        var (view, _) = SourceSchemaEvaluator.Evaluate(Batch, File, Registry(inference: false));
        Assert.Equal("type_pending", view!.State);
        Assert.Equal(Hash, view.SchemaHash);
        Assert.All(view.Columns, c => { Assert.Null(c.InferredType); Assert.Equal("type_pending", c.Status); });
    }

    [Fact]
    public void No_registry_rows_mean_not_ready()
    {
        Assert.Equal("schema_metadata_missing", Issue(new([], [], [])));
    }

    [Fact]
    public void Mismatched_registry_rows_are_rejected()
    {
        var r = Registry();
        Assert.Equal("multiple_schema_mappings", Issue(r with { Mappings = [.. r.Mappings, new(File, "schema-b", Hash)] }));
        Assert.Equal("schema_mapping_file_mismatch", Issue(r with { Mappings = [.. r.Mappings, new("other", "schema-a", Hash)] }));
        Assert.Equal("inference_without_schema_mapping", Issue(r with { Mappings = [], Definitions = [] }));
        Assert.Equal("schema_hash_mismatch", Issue(r with
        {
            Definitions = r.Definitions.Select(d => d.Position == 2 ? d with { Name = "agent_cd" } : d).ToList(),
            Inferences = r.Inferences.Select(i => i.Position == 2 ? i with { Name = "agent_cd" } : i).ToList(),
        }));
        Assert.Equal("schema_definition_incomplete", Issue(r with { Definitions = r.Definitions.Take(2).ToList() }));
        Assert.Equal("schema_definition_missing", Issue(r with { Definitions = [] }));
        Assert.Equal("schema_definition_foreign_rows", Issue(r with { Definitions = [.. r.Definitions, r.Definitions[0] with { SchemaId = "schema-b" }] }));
        // Stale inference rows from a wider earlier schema, rows from another batch or file, and rows bound to another schema are not trusted.
        Assert.Equal("type_inference_revision_mismatch", Issue(r with { Inferences = [.. r.Inferences, r.Inferences[0] with { Position = 4, Name = "old" }] }));
        Assert.Equal("type_inference_revision_mismatch", Issue(r with { Inferences = r.Inferences.Select(i => i with { BatchId = Guid.NewGuid().ToString("D") }).ToList() }));
        Assert.Equal("type_inference_revision_mismatch", Issue(r with { Inferences = r.Inferences.Select(i => i with { FileId = "other" }).ToList() }));
        Assert.Equal("type_inference_revision_mismatch", Issue(r with { Inferences = r.Inferences.Select(i => i with { SchemaId = "schema-b" }).ToList() }));
        Assert.Equal("type_inference_revision_mismatch", Issue(r with { Inferences = r.Inferences.Take(2).ToList() }));
        Assert.Equal("type_inference_revision_mismatch", Issue(r with { Inferences = r.Inferences.Select(i => i.Position == 1 ? i with { Name = "renamed" } : i).ToList() }));
        Assert.Equal("metadata_row_limit", Issue(r with { Definitions = Enumerable.Range(1, FabricSourceSchemaReader.MaxRows).Select(i => r.Definitions[0] with { Position = i }).ToList() }));
    }
}
