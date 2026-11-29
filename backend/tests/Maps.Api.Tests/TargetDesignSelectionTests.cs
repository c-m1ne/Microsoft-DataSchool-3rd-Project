using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Endpoints;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace Maps.Api.Tests;

public class TargetDesignSelectionTests
{
    sealed class MemoryObjects : IJsonObjectStore, ITargetDocumentReader
    {
        public Dictionary<string, byte[]> Items { get; } = new();
        public bool FailConfirmed { get; set; }
        public bool FailDelivery { get; set; }
        public Task<bool> PutAsync(string key, byte[] bytes, CancellationToken ct)
        {
            if (FailDelivery) throw new TargetStoreException("Synthetic delivery failure");
            if (FailConfirmed && key.Contains("/target_confirmed/", StringComparison.Ordinal))
                throw new TargetStoreException("Synthetic interruption");
            if (Items.TryGetValue(key, out var old))
                return old.AsSpan().SequenceEqual(bytes) ? Task.FromResult(false) : throw new TargetStoreException("Different content");
            Items.Add(key, bytes.ToArray());
            return Task.FromResult(true);
        }
        public Task<byte[]?> GetAsync(string key, CancellationToken ct) =>
            Task.FromResult(Items.TryGetValue(key, out var bytes) ? bytes.ToArray() : null);
    }

    sealed class App(bool enabled = true, bool deliveryEnabled = false) : WebApplicationFactory<Program>
    {
        public Guid BatchId { get; } = Guid.NewGuid();
        public Guid CompanyId { get; } = Guid.NewGuid();
        public MemoryObjects Objects { get; } = new();
        public MemoryObjects Delivery { get; } = new();
        readonly string dbName = "selection-" + Guid.NewGuid();

        protected override void ConfigureWebHost(IWebHostBuilder b) =>
            b.UseEnvironment("Development").ConfigureAppConfiguration((_, cfg) => cfg.AddInMemoryCollection(
                new Dictionary<string, string?> { ["Stage12TargetDelivery:AllowWrites"] = deliveryEnabled ? "true" : "false" }))
            .ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase(dbName));
                s.AddSingleton<ITargetStore>(new AdlsTargetStore(Objects, enabled));
                s.AddSingleton<ITargetDocumentReader>(Objects);
                if (deliveryEnabled) s.AddSingleton(new TargetModelDelivery(Delivery, Delivery));
            });

        public async Task<HttpClient> StartAsync()
        {
            var c = CreateClient();
            c.DefaultRequestHeaders.Add("X-Dev-Role", "admin");
            c.DefaultRequestHeaders.Add("X-Dev-Oid", Guid.NewGuid().ToString());
            using var scope = Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            db.Batches.Add(new Batch { Id = BatchId, CompanyId = CompanyId, RunId = "T" + Guid.NewGuid().ToString("N")[..20],
                CreatedBy = "synthetic", StartedAt = DateTime.UtcNow });
            await db.SaveChangesAsync();
            return c;
        }

        public string Route => $"/api/batches/{BatchId}/target";
    }

    static object Body(string? key, string? type = null, string? otherType = null,
        string requestId = "synthetic-request", TargetKeyPolicy? keyPolicy = null, bool additionalDesign = false) => new
    {
        requestId, customerProvided = false, additionalDesign,
        tables = new[] { new { tableId = "ENTITY", name = "Entity", primaryKeyColumnId = key,
            keyPolicy,
            columns = new object[] {
                new { columnId = "c1", name = "ENTITY_ID", dataType = "string", reviewed = true, isNew = true, physicalDataType = type, logicalLabel = type is null ? null : "Identifier" },
                new { columnId = "c2", name = "ALT_ID", dataType = "string", reviewed = true, isNew = true, physicalDataType = otherType, logicalLabel = otherType is null ? null : "Alternate" },
            } } },
    };

    [Fact]
    public async Task Additional_design_is_saved_and_selected_without_removing_previous_revision()
    {
        using var app = new App();
        using var client = await app.StartAsync();
        var first = await client.PostAsJsonAsync(app.Route + "/confirm", Body("c1"));
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        var firstRevision = (await ReadJson(first)).GetProperty("revision").GetString()!;
        var before = app.Objects.Items.ToDictionary(kv => kv.Key, kv => kv.Value.ToArray());
        var second = await client.PostAsJsonAsync(app.Route + "/confirm",
            Body("c2", requestId: "second-design", additionalDesign: true));
        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        var secondRevision = (await ReadJson(second)).GetProperty("revision").GetString()!;
        Assert.NotEqual(firstRevision, secondRevision);
        Assert.Equal(firstRevision, (await ReadJson(await client.GetAsync(app.Route))).GetProperty("revision").GetString());
        var route = $"/api/companies/{app.CompanyId}/target-tables";
        var rows = (await ReadJson(await client.GetAsync(route))).GetProperty("tables").EnumerateArray().ToArray();
        Assert.Equal(2, rows.Length);
        Assert.True(rows.Single(r => r.GetProperty("revision").GetString() == firstRevision).GetProperty("isActive").GetBoolean());
        Assert.False(rows.Single(r => r.GetProperty("revision").GetString() == secondRevision).GetProperty("isActive").GetBoolean());
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync(app.Route + "/select/" + secondRevision, null)).StatusCode);
        Assert.Equal(secondRevision, (await ReadJson(await client.GetAsync(app.Route))).GetProperty("revision").GetString());
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync(app.Route + "/select/" + firstRevision, null)).StatusCode);
        Assert.Equal(firstRevision, (await ReadJson(await client.GetAsync(app.Route))).GetProperty("revision").GetString());
        foreach (var kv in before) Assert.Equal(kv.Value, app.Objects.Items[kv.Key]);
        Assert.Equal(2, (await ReadJson(await client.GetAsync(route))).GetProperty("tables").GetArrayLength());
    }

    [Theory]
    [InlineData("GOLD_LOADED", true)]
    [InlineData("NOTHING_TO_LOAD", true)]
    [InlineData("gold_failed", false)]
    [InlineData("candidate_only", false)]
    [InlineData("missing_claim", false)]
    [InlineData("active_lock", false)]
    [InlineData("approval_only", false)]
    [InlineData("preparation_pending", false)]
    [InlineData("dispatch_pending", false)]
    [InlineData("another_approval", false)]
    public async Task Target_selection_requires_settled_execution_and_preserves_release_history(string state, bool allowed)
    {
        using var app = new App();
        using var client = await app.StartAsync();
        var first = await client.PostAsJsonAsync(app.Route + "/confirm", Body("c1"));
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        var firstRevision = (await ReadJson(first)).GetProperty("revision").GetString()!;
        var second = await client.PostAsJsonAsync(app.Route + "/confirm",
            Body("c2", requestId: "second-design", additionalDesign: true));
        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        var secondRevision = (await ReadJson(second)).GetProperty("revision").GetString()!;
        var before = app.Objects.Items.ToDictionary(kv => kv.Key, kv => kv.Value.ToArray());

        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
        var now = DateTime.UtcNow;
        var release = new MappingExecutionRelease
        {
            Id = Guid.NewGuid(), BatchId = app.BatchId, CustomerId = app.CompanyId, FileId = Guid.NewGuid(),
            Version = Guid.NewGuid(), InputDigest = new string('a', 64), InputJson = "{}", CreatedAt = now,
            ApprovedAt = now, ActivatedAt = now, DispatchId = Guid.NewGuid(), CompletedAt = now,
            ExecutionStatus = "CANDIDATE_READY", GoldCompletedAt = now, GoldStatus = "GOLD_LOADED",
            GoldDispatchId = Guid.NewGuid(), GoldClaimId = Guid.NewGuid(), GoldMappingRunId = Guid.NewGuid(),
        };
        switch (state)
        {
            case "NOTHING_TO_LOAD": release.GoldStatus = state; break;
            case "gold_failed": release.GoldStatus = "FAILED"; release.GoldCode = "synthetic_failure"; break;
            case "candidate_only": release.GoldCompletedAt = null; release.GoldStatus = null; break;
            case "missing_claim": release.GoldClaimId = null; break;
            case "active_lock": release.ActiveBatchId = app.BatchId; break;
            case "approval_only":
                release.ActivatedAt = null; release.DispatchId = null; release.CompletedAt = null;
                release.ExecutionStatus = null; release.GoldCompletedAt = null; release.GoldStatus = null;
                release.GoldDispatchId = null; release.GoldClaimId = null; release.GoldMappingRunId = null;
                break;
            case "preparation_pending": release.PreparationCode = "preparation.pending.v1"; break;
            case "dispatch_pending": release.CompletedAt = null; break;
            case "another_approval":
                db.MappingExecutionReleases.Add(new MappingExecutionRelease
                {
                    Id = Guid.NewGuid(), BatchId = app.BatchId, CustomerId = app.CompanyId, FileId = Guid.NewGuid(),
                    Version = Guid.NewGuid(), InputDigest = new string('b', 64), InputJson = "{}", CreatedAt = now,
                    ApprovedAt = now,
                });
                break;
        }
        db.MappingExecutionReleases.Add(release);
        await db.SaveChangesAsync();
        var history = JsonSerializer.Serialize(await db.MappingExecutionReleases.AsNoTracking().OrderBy(r => r.Id).ToListAsync());

        var selection = await client.PostAsync(app.Route + "/select/" + secondRevision, null);
        Assert.Equal(allowed ? HttpStatusCode.NoContent : HttpStatusCode.Conflict, selection.StatusCode);
        if (!allowed)
            Assert.Equal("TARGET_SELECTION_EXECUTION_LOCKED", (await ReadJson(selection)).GetProperty("code").GetString());
        Assert.Equal(allowed ? secondRevision : firstRevision,
            (await ReadJson(await client.GetAsync(app.Route))).GetProperty("revision").GetString());
        Assert.Equal(history, JsonSerializer.Serialize(await db.MappingExecutionReleases.AsNoTracking().OrderBy(r => r.Id).ToListAsync()));
        Assert.Equal(before.Count, app.Objects.Items.Count);
        foreach (var kv in before) Assert.Equal(kv.Value, app.Objects.Items[kv.Key]);
    }

    static async Task<JsonElement> ReadJson(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();

    [Fact]
    public async Task Key_policy_requires_explicit_selection_and_a_new_confirmed_target_version()
    {
        using var app = new App(deliveryEnabled: true);
        using var client = await app.StartAsync();
        var confirm = app.Route + "/confirm";
        var valid = new TargetKeyPolicy("FROM_SOURCE", "QUARANTINE_ALL");
        var none = await ReadJson(await client.GetAsync(app.Route));
        Assert.True(none.GetProperty("supportsKeyPolicy").GetBoolean());
        foreach (var invalid in new[] { valid with { Strategy = "GENERATE" }, valid with { OnDuplicateInBatch = "KEEP_FIRST" },
            valid with { OnDuplicateInBatch = null } })
        {
            var response = await client.PostAsJsonAsync(confirm, Body("c1", keyPolicy: invalid));
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            Assert.Equal("INVALID_TARGET_KEY_POLICY", (await ReadJson(response)).GetProperty("code").GetString());
        }
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(confirm, Body(null, keyPolicy: valid))).StatusCode);
        Assert.Empty(app.Objects.Items);

        var initialBody = Body("c1", "VARCHAR(20)", "VARCHAR(10)");
        var initialResponse = await client.PostAsJsonAsync(confirm, initialBody);
        Assert.Equal(HttpStatusCode.OK, initialResponse.StatusCode);
        var initial = await ReadJson(initialResponse);
        var before = app.Objects.Items.ToDictionary(kv => kv.Key, kv => kv.Value.ToArray());
        var old = before.Single(kv => kv.Key.Contains("/target_design_selection/"));
        using var oldDesign = JsonDocument.Parse(old.Value);
        Assert.False(oldDesign.RootElement.GetProperty("tables")[0].TryGetProperty("keyPolicy", out _));
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync(app.Route + "/publish-model", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync(confirm,
            Body("c1", "VARCHAR(20)", "VARCHAR(10)", keyPolicy: valid))).StatusCode);
        var nextBody = Body("c1", "VARCHAR(20)", "VARCHAR(10)", "synthetic-next", valid);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync(confirm, nextBody)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync(app.Route + "/revoke", null)).StatusCode);
        var nextResponse = await client.PostAsJsonAsync(confirm, nextBody);
        Assert.Equal(HttpStatusCode.OK, nextResponse.StatusCode);
        var next = await ReadJson(nextResponse);
        Assert.NotEqual(initial.GetProperty("revision").GetString(), next.GetProperty("revision").GetString());
        Assert.NotEqual(initial.GetProperty("decisionId").GetGuid(), next.GetProperty("decisionId").GetGuid());
        var newDesign = app.Objects.Items.Single(kv => kv.Key.Contains("/target_design_selection/") && kv.Key != old.Key);
        using var updated = JsonDocument.Parse(newDesign.Value);
        var table = updated.RootElement.GetProperty("tables")[0];
        Assert.Equal("c1", table.GetProperty("primaryKeyColumnId").GetString());
        Assert.Equal("FROM_SOURCE", table.GetProperty("keyPolicy").GetProperty("strategy").GetString());
        Assert.Equal("QUARANTINE_ALL", table.GetProperty("keyPolicy").GetProperty("onDuplicateInBatch").GetString());
        Assert.Equal(next.GetProperty("decisionId").GetGuid(),
            (await ReadJson(await client.PostAsJsonAsync(confirm, nextBody))).GetProperty("decisionId").GetGuid());
        foreach (var entry in before) Assert.Equal(entry.Value, app.Objects.Items[entry.Key]);
    }

    [Fact]
    public async Task Confirmation_persists_target_without_automatic_delivery_and_manual_publish_remains_available()
    {
        using var app = new App(deliveryEnabled: true);
        using var client = await app.StartAsync();
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsync(app.Route + "/publish-model", null)).StatusCode);

        app.Delivery.FailDelivery = true;
        var body = Body("c1", "VARCHAR(20)", "VARCHAR(10)");
        var confirmed = await client.PostAsJsonAsync(app.Route + "/confirm", body);
        Assert.Equal(HttpStatusCode.OK, confirmed.StatusCode);
        var result = await ReadJson(confirmed);
        Assert.False(result.TryGetProperty("targetDelivery", out _));
        Assert.Empty(app.Delivery.Items);
        Assert.Contains(app.Objects.Items.Keys, k => k.Contains("/target_confirmed/", StringComparison.Ordinal));
        Assert.Equal("confirmed", (await ReadJson(await client.GetAsync(app.Route))).GetProperty("state").GetString());

        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            var decision = await db.Decisions.SingleAsync(d => d.Id == result.GetProperty("decisionId").GetGuid());
            Assert.Equal(app.BatchId, decision.BatchId);
            Assert.Equal(result.GetProperty("revision").GetString(), decision.Target);
            Assert.Equal(result.GetProperty("structureFingerprint").GetString(), decision.Note);
        }

        var retry = await client.PostAsJsonAsync(app.Route + "/confirm", body);
        Assert.Equal(HttpStatusCode.OK, retry.StatusCode);
        var repeated = await ReadJson(retry);
        Assert.Equal(result.GetProperty("decisionId").GetGuid(), repeated.GetProperty("decisionId").GetGuid());
        Assert.False(repeated.TryGetProperty("targetDelivery", out _));
        Assert.Empty(app.Delivery.Items);

        Assert.Equal(HttpStatusCode.ServiceUnavailable,
            (await client.PostAsync(app.Route + "/publish-model", null)).StatusCode);
        Assert.Empty(app.Delivery.Items);

        app.Delivery.FailDelivery = false;
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync(app.Route + "/publish-model", null)).StatusCode);
        Assert.Equal(2, app.Delivery.Items.Count);
        using var doc = JsonDocument.Parse(app.Delivery.Items.Single(kv => kv.Key.Contains("/target_model/")).Value);
        var root = doc.RootElement;
        Assert.False(root.GetProperty("executionAllowed").GetBoolean());
        Assert.Equal("maps-target-model-delivery-1", root.GetProperty("schemaVersion").GetString());
        var table = root.GetProperty("tables")[0];
        Assert.Equal("ENTITY", table.GetProperty("tableName").GetString());
        Assert.Equal("PK", table.GetProperty("columns")[0].GetProperty("key").GetString());
        Assert.Equal("N", table.GetProperty("columns")[0].GetProperty("nullable").GetString());
        Assert.Equal("VARCHAR(10)", table.GetProperty("columns")[1].GetProperty("dataType").GetString());
        Assert.Equal("Y", table.GetProperty("columns")[1].GetProperty("nullable").GetString());
        Assert.Equal(JsonValueKind.Null, root.GetProperty("constants").ValueKind);
        Assert.False(root.TryGetProperty("mappingRules", out _));
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync(app.Route + "/publish-model", null)).StatusCode);
        Assert.Equal(2, app.Delivery.Items.Count);
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync(app.Route + "/revoke", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsync(app.Route + "/publish-model", null)).StatusCode);
    }

    [Fact]
    public async Task User_selected_physical_types_are_delivered_by_explicit_request()
    {
        using var app = new App(deliveryEnabled: true);
        using var client = await app.StartAsync();
        var types = new[] { ("string", "VARCHAR2(50)"), ("integer", "INT"), ("datetime", "DATETIME"),
            ("boolean", "BOOLEAN"), ("decimal", "NUMBER(18,2)") };
        var body = new
        {
            requestId = "selected-physical-types", customerProvided = false,
            tables = new[] { new { tableId = "ENTITY", name = "Entity", primaryKeyColumnId = "c1",
                columns = types.Select((pair, i) => new { columnId = $"c{i + 1}", name = $"FIELD_{i + 1}",
                    dataType = pair.Item1, physicalDataType = pair.Item2, logicalLabel = $"Field {i + 1}",
                    reviewed = true, isNew = true }).ToArray() } },
        };
        var response = await client.PostAsJsonAsync(app.Route + "/confirm", body);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = await ReadJson(response);
        Assert.False(result.TryGetProperty("targetDelivery", out _));
        Assert.Empty(app.Delivery.Items);

        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync(app.Route + "/publish-model", null)).StatusCode);
        using var doc = JsonDocument.Parse(app.Delivery.Items.Single(kv => kv.Key.Contains("/target_model/")).Value);
        var columns = doc.RootElement.GetProperty("tables")[0].GetProperty("columns");
        Assert.Equal(types.Select(pair => pair.Item2).ToArray(),
            columns.EnumerateArray().Select(c => c.GetProperty("dataType").GetString()).ToArray());
        Assert.False(doc.RootElement.GetProperty("executionAllowed").GetBoolean());

        var retry = await ReadJson(await client.PostAsJsonAsync(app.Route + "/confirm", body));
        Assert.Equal(result.GetProperty("decisionId").GetGuid(), retry.GetProperty("decisionId").GetGuid());
        Assert.False(retry.TryGetProperty("targetDelivery", out _));
        Assert.Equal(2, app.Delivery.Items.Count);
    }

    [Fact]
    public async Task Obsolete_automatic_mode_cannot_replace_reviewed_types()
    {
        using var app = new App(deliveryEnabled: true);
        using var client = await app.StartAsync();
        var body = new { requestId = "obsolete-auto", customerProvided = false, autoPhysicalTypes = true,
            tables = new[] { new { tableId = "ENTITY", name = "Entity", primaryKeyColumnId = "c1",
                columns = new[] { new { columnId = "c1", name = "ENTITY_ID", dataType = "string",
                    reviewed = true, isNew = true } } } } };
        var response = await client.PostAsJsonAsync(app.Route + "/confirm", body);
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal("TARGET_PHYSICAL_TYPES_REQUIRED", (await ReadJson(response)).GetProperty("code").GetString());
        Assert.Empty(app.Objects.Items);
        Assert.Empty(app.Delivery.Items);
    }

    [Fact]
    public async Task Disabled_delivery_does_not_change_existing_confirmation_response()
    {
        using var app = new App();
        using var client = await app.StartAsync();
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await client.PostAsync(app.Route + "/publish-model", null)).StatusCode);
        var response = await client.PostAsJsonAsync(app.Route + "/confirm", Body("c1", "VARCHAR(20)", "VARCHAR(10)"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.False((await ReadJson(response)).TryGetProperty("targetDelivery", out _));
        Assert.Empty(app.Delivery.Items);
    }

    [Fact]
    public async Task ConfirmPersistsSelectedPkSeparatelyAndRetriesAfterInterruptedWrite()
    {
        using var app = new App();
        using var client = await app.StartAsync();
        Assert.True((await ReadJson(await client.GetAsync(app.Route))).GetProperty("supportsDesignSelection").GetBoolean());
        app.Objects.FailConfirmed = true;
        Assert.Equal(HttpStatusCode.ServiceUnavailable,
            (await client.PostAsJsonAsync(app.Route + "/confirm", Body("c1"))).StatusCode);
        Assert.Equal("none", (await ReadJson(await client.GetAsync(app.Route))).GetProperty("state").GetString());
        Assert.Equal(3, app.Objects.Items.Count);
        app.Objects.FailConfirmed = false;
        var ok = await client.PostAsJsonAsync(app.Route + "/confirm", Body("c1"));
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var response = await ReadJson(ok);
        Assert.False(response.TryGetProperty("primaryKeyColumnId", out _));
        var decisionId = response.GetProperty("decisionId").GetGuid();
        var repeated = await client.PostAsJsonAsync(app.Route + "/confirm", Body("c1"));
        Assert.Equal(HttpStatusCode.OK, repeated.StatusCode);
        Assert.Equal(decisionId, (await ReadJson(repeated)).GetProperty("decisionId").GetGuid());
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync(app.Route + "/confirm", Body("c2"))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync(app.Route + "/confirm", Body(null))).StatusCode);
        Assert.True(TargetDesignSelectionStore.IsSelectionDecision(decisionId));
        Assert.Equal(4, app.Objects.Items.Count);

        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
        var batch = await db.Batches.SingleAsync(b => b.Id == app.BatchId);
        var decision = await db.Decisions.SingleAsync(d => d.BatchId == app.BatchId);
        var target = await ConfirmedTargetReader.ReadAsync(batch, decision, app.Objects, default);
        Assert.NotNull(target);
        Assert.Equal(response.GetProperty("structureFingerprint").GetString(), target!.StructureFingerprint);
        var selection = await TargetDesignSelectionStore.ReadAsync(batch, decision, target, app.Objects, default);
        Assert.Equal("c1", Assert.Single(selection!).PrimaryKeyColumnId);
        var confirmedBytes = app.Objects.Items.Single(kv => kv.Key.Contains("/target_confirmed/")).Value;
        using var doc = JsonDocument.Parse(confirmedBytes);
        Assert.False(doc.RootElement.GetProperty("structure").GetProperty("tables")[0].TryGetProperty("primaryKeyColumnId", out _));

        // The physical generator consumes the persisted key without a second review.
        var evidence = new Stage12PhysicalEvidence(target.Version, target.DocumentFingerprint, decisionId,
            [new("ENTITY", "c1", "VARCHAR(50)", null, null, "Identifier"),
             new("ENTITY", "c2", "VARCHAR(50)", null, "Y", "Alternate")],
            ["ENTITY"], [new("sys", "src", "ENTITY", "c2", JsonSerializer.SerializeToElement("A"))],
            new HashSet<(string, string)> { ("ENTITY", "c1"), ("ENTITY", "c2") });
        var sources = new Stage12SourceColumn[] { new("sys", "src", "x", "SYS", "SRC", "X", "STRING") };
        var generated = await Stage12PhysicalModelGenerator.GenerateAndSaveAsync(app.BatchId, db, app.Objects,
            new Stage12PhysicalReviewStore(app.Objects, app.Objects, true), evidence, sources, default);
        Assert.True(generated.Prepared);
        Assert.Equal("c1", generated.Snapshot!.Columns.Single(c => c.Key == "PK").ColumnId);
        Assert.NotNull(generated.Receipt);
        var conflicting = evidence with { Columns = [evidence.Columns[0] with { PrimaryKey = false }, evidence.Columns[1]] };
        var blocked = await Stage12PhysicalModelGenerator.GenerateAndSaveAsync(app.BatchId, db, app.Objects,
            new Stage12PhysicalReviewStore(app.Objects, app.Objects, true), conflicting, sources, default);
        Assert.Contains(blocked.Blockers, b => b.Code == "stage12_physical_key_selection_conflict");

        var stored = app.Objects.Items.Single(kv => kv.Key.Contains("/target_design_selection/"));
        app.Objects.Items.Remove(stored.Key);
        await Assert.ThrowsAsync<TargetStoreException>(() => TargetDesignSelectionStore.ReadAsync(batch, decision, target, app.Objects, default));
        app.Objects.Items[stored.Key] = System.Text.Encoding.UTF8.GetBytes("{}");
        await Assert.ThrowsAsync<TargetStoreException>(() => TargetDesignSelectionStore.ReadAsync(batch, decision, target, app.Objects, default));
    }

    [Fact]
    public async Task PhysicalDesignMetadataIsBoundToConfirmationAndUsedByGenerator()
    {
        using var app = new App();
        using var client = await app.StartAsync();
        Assert.True((await ReadJson(await client.GetAsync(app.Route))).GetProperty("supportsDesignMetadata").GetBoolean());
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(app.Route + "/confirm", Body("c1", "VARCHAR(10)"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(app.Route + "/confirm", Body("c1", "INTEGER", "VARCHAR(10)"))).StatusCode);
        Assert.Empty(app.Objects.Items);
        var response = await client.PostAsJsonAsync(app.Route + "/confirm", Body("c1", "varchar(50)", "VARCHAR(10)"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync(app.Route + "/confirm", Body("c1", "VARCHAR(100)", "VARCHAR(10)"))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync(app.Route + "/confirm", Body("c1"))).StatusCode);
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
        var batch = await db.Batches.SingleAsync(b => b.Id == app.BatchId);
        var decision = await db.Decisions.SingleAsync(d => d.BatchId == app.BatchId);
        var target = await ConfirmedTargetReader.ReadAsync(batch, decision, app.Objects, default);
        Assert.NotNull(target);
        var selection = await TargetDesignSelectionStore.ReadAsync(batch, decision, target!, app.Objects, default);
        Assert.Equal("VARCHAR(10)", Assert.Single(selection!).Columns![1].DataType);
        Assert.All(target!.Columns, c => Assert.Equal("string", c.DataType));
        var evidence = new Stage12PhysicalEvidence(target.Version, target.DocumentFingerprint, decision.Id,
            [new("ENTITY", "c1", null, null, null, null), new("ENTITY", "c2", null, null, "Y", null)],
            ["ENTITY"], [new("sys", "src", "ENTITY", "c2", JsonSerializer.SerializeToElement("A"))],
            new HashSet<(string, string)> { ("ENTITY", "c1"), ("ENTITY", "c2") });
        var sources = new Stage12SourceColumn[] { new("sys", "src", "x", "SYS", "SRC", "X", "STRING") };
        var store = new Stage12PhysicalReviewStore(app.Objects, app.Objects, true);
        var incomplete = evidence with { Columns = [evidence.Columns[0], evidence.Columns[1] with { Nullable = null }] };
        var blocked = await Stage12PhysicalModelGenerator.GenerateAndSaveAsync(app.BatchId, db, app.Objects, store, incomplete, sources, default);
        Assert.False(blocked.Prepared);
        Assert.Contains(blocked.Blockers, b => b.Code == "stage12_physical_nullability_missing_or_invalid");
        Assert.Equal(4, app.Objects.Items.Count);
        var result = await Stage12PhysicalModelGenerator.GenerateAndSaveAsync(app.BatchId, db, app.Objects, store, evidence, sources, default);
        Assert.True(result.Prepared);
        var column = result.Snapshot!.Columns.Single(c => c.ColumnId == "c2");
        Assert.Equal("VARCHAR(10)", column.DataType);
        Assert.Equal("Alternate", column.Description);
        Assert.NotNull(result.Receipt);
        var conflict = evidence with { Columns = [evidence.Columns[0], evidence.Columns[1] with { DataType = "VARCHAR(100)" }] };
        Assert.Contains((await Stage12PhysicalModelGenerator.GenerateAndSaveAsync(app.BatchId, db, app.Objects, store, conflict, sources, default)).Blockers,
            b => b.Code == "stage12_physical_type_selection_conflict");
    }

    [Theory]
    [InlineData("string", "VARCHAR(10)", "VARCHAR(10)")]
    [InlineData("decimal", "NUMBER(18,2)", "NUMBER(18,2)")]
    [InlineData("decimal", "NUMERIC(12)", "NUMERIC(12)")]
    [InlineData("string", "VARCHAR2(50)", "VARCHAR2(50)")]
    [InlineData("integer", "INT", "INT")]
    [InlineData("datetime", "DATETIME", "DATETIME")]
    [InlineData("boolean", "BOOLEAN", "BOOLEAN")]
    [InlineData("decimal", "DECIMAL(2,5)", null)]
    [InlineData("string", "VARCHAR(99999)", null)]
    [InlineData("integer", "VARCHAR(10)", null)]
    public void PhysicalTypeMustMatchLogicalContract(string logical, string physical, string? expected) =>
        Assert.Equal(expected, TargetDesignSelectionStore.NormalizePhysicalType(logical, physical));

    [Fact]
    public async Task InvalidSelectionIsRejectedWithoutWriting()
    {
        using var app = new App();
        using var client = await app.StartAsync();
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(app.Route + "/confirm", Body("missing"))).StatusCode);
        Assert.Empty(app.Objects.Items);
    }

    [Fact]
    public async Task UnconfiguredWritesDoNotAdvertiseSupportOrSilentlyLoseSelection()
    {
        using var app = new App(false);
        using var client = await app.StartAsync();
        Assert.False((await ReadJson(await client.GetAsync(app.Route))).GetProperty("supportsDesignSelection").GetBoolean());
        var response = await client.PostAsJsonAsync(app.Route + "/confirm", Body("c1"));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal("TARGET_KEY_CONTRACT_NOT_READY", (await ReadJson(response)).GetProperty("code").GetString());
        Assert.Empty(app.Objects.Items);
    }

    [Fact]
    public async Task Customer_inventory_and_removal_are_scoped_to_company_and_current_revision()
    {
        using var app = new App();
        using var client = await app.StartAsync();
        var other = Guid.NewGuid();
        var otherBatch = Guid.NewGuid();
        var sameBatch = Guid.NewGuid();
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            db.Batches.AddRange(new Batch { Id = otherBatch, CompanyId = other, RunId = "OTHER", StartedAt = DateTime.UtcNow },
                new Batch { Id = sameBatch, CompanyId = app.CompanyId, RunId = "SAME", StartedAt = DateTime.UtcNow });
            await db.SaveChangesAsync();
        }
        var response = await client.PostAsJsonAsync(app.Route + "/confirm", Body("c1"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var revision = (await ReadJson(response)).GetProperty("revision").GetString()!;
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/batches/{otherBatch}/target/confirm", Body("c1"))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/batches/{sameBatch}/target/confirm", Body("c1"))).StatusCode);
        var route = $"/api/companies/{app.CompanyId}/target-tables";
        var listing = await ReadJson(await client.GetAsync(route));
        var rows = listing.GetProperty("tables").EnumerateArray().ToArray();
        Assert.Equal(2, rows.Length);
        Assert.DoesNotContain(rows, row => row.GetProperty("batchId").GetGuid() == otherBatch);
        var path = $"/{app.BatchId}/ENTITY?expectedRevision={revision}";
        Assert.Equal(HttpStatusCode.NotFound,
            (await client.DeleteAsync($"/api/companies/{other}/target-tables" + path)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict,
            (await client.DeleteAsync(route + $"/{app.BatchId}/ENTITY?expectedRevision=stale")).StatusCode);
        var before = app.Objects.Items.ToDictionary(kv => kv.Key, kv => kv.Value.ToArray());
        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync(route + path)).StatusCode);
        Assert.Equal("none", (await ReadJson(await client.GetAsync(app.Route))).GetProperty("state").GetString());
        Assert.Single((await ReadJson(await client.GetAsync(route))).GetProperty("tables").EnumerateArray());
        Assert.Single((await ReadJson(await client.GetAsync($"/api/companies/{other}/target-tables"))).GetProperty("tables").EnumerateArray());
        Assert.Equal(before.Count, app.Objects.Items.Count);
        foreach (var kv in before) Assert.Equal(kv.Value, app.Objects.Items[kv.Key]);
    }

    [Fact]
    public async Task Removing_one_table_preserves_remaining_key_policy_and_blocks_registered_mapping()
    {
        using var app = new App();
        using var client = await app.StartAsync();
        var policy = new TargetKeyPolicy("FROM_SOURCE", "QUARANTINE_ALL");
        var body = new { requestId = "two-tables", customerProvided = false,
            tables = new[] { "FIRST", "SECOND" }.Select(id => new { tableId = id, name = id,
                primaryKeyColumnId = "c1", keyPolicy = policy,
                columns = new[] { new { columnId = "c1", name = "ENTITY_ID", dataType = "string",
                    reviewed = true, isNew = true, physicalDataType = "VARCHAR(20)", logicalLabel = "Identifier" } } }).ToArray() };
        var confirmation = await client.PostAsJsonAsync(app.Route + "/confirm", body);
        Assert.Equal(HttpStatusCode.OK, confirmation.StatusCode);
        var revision = (await ReadJson(confirmation)).GetProperty("revision").GetString()!;
        var route = $"/api/companies/{app.CompanyId}/target-tables/{app.BatchId}";
        var before = app.Objects.Items.ToDictionary(kv => kv.Key, kv => kv.Value.ToArray());
        Assert.Equal(HttpStatusCode.NoContent,
            (await client.DeleteAsync(route + $"/FIRST?expectedRevision={revision}")).StatusCode);
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            var batch = await db.Batches.SingleAsync(b => b.Id == app.BatchId);
            var active = await db.Decisions.SingleAsync(d => d.BatchId == app.BatchId && d.Action == "확정" && d.RevertedByDecisionId == null);
            Assert.NotEqual(revision, active.Target);
            var target = await ConfirmedTargetReader.ReadAsync(batch, active, app.Objects, default);
            Assert.NotNull(target);
            Assert.Equal("SECOND", Assert.Single(target!.Structure!.Tables).TableId);
            var design = await TargetDesignSelectionStore.ReadDesignAsync(batch, active, target, app.Objects, default);
            Assert.Equal(policy, Assert.Single(design!.Tables).KeyPolicy);
            db.MappingResultRecords.Add(new MappingResultRecord { BatchId = app.BatchId, TargetVersion = active.Target, Sequence = 1 });
            await db.SaveChangesAsync();
            revision = active.Target;
        }
        foreach (var kv in before) Assert.Equal(kv.Value, app.Objects.Items[kv.Key]);
        var blocked = await client.DeleteAsync(route + $"/SECOND?expectedRevision={revision}");
        Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
        Assert.Equal("TARGET_MAPPING_STARTED", (await ReadJson(blocked)).GetProperty("code").GetString());
    }

    [Fact]
    public async Task Existing_execution_release_blocks_removal_even_without_registered_result()
    {
        using var app = new App();
        using var client = await app.StartAsync();
        var confirmation = await client.PostAsJsonAsync(app.Route + "/confirm", Body("c1"));
        Assert.Equal(HttpStatusCode.OK, confirmation.StatusCode);
        var revision = (await ReadJson(confirmation)).GetProperty("revision").GetString()!;
        using (var scope = app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            db.MappingExecutionReleases.Add(new MappingExecutionRelease { Id = Guid.NewGuid(), BatchId = app.BatchId,
                CustomerId = app.CompanyId, FileId = Guid.NewGuid(), InputDigest = new string('a', 64),
                InputJson = "{}", Version = Guid.NewGuid(), CreatedAt = DateTime.UtcNow });
            await db.SaveChangesAsync();
        }
        var route = $"/api/companies/{app.CompanyId}/target-tables/{app.BatchId}/ENTITY?expectedRevision={revision}";
        var blocked = await client.DeleteAsync(route);
        Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
        Assert.Equal("TARGET_EXECUTION_RELEASE_EXISTS", (await ReadJson(blocked)).GetProperty("code").GetString());
    }
}
