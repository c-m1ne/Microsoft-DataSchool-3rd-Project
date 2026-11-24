using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Endpoints;
using Maps.Api.Integrations;
using Microsoft.Extensions.Configuration;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace Maps.Api.Tests;

public class Stage12PhysicalReviewStoreTests
{
    static readonly Guid Customer = Guid.NewGuid(), Batch = Guid.NewGuid(), Decision = Guid.NewGuid();
    static readonly ConfirmedTarget Target = new("target-v1", new string('a', 64), new string('b', 64),
        [new("ENTITY", "pk", "ENTITY_ID", "string", ""), new("ENTITY", "name", "NAME", "string", "term-1"),
         new("ENTITY", "grade", "GRADE_CD", "string", ""), new("DETAIL", "pk", "DETAIL_ID", "integer", "")]);
    static readonly Stage12SourceColumn[] Sources = [new("sys", "source", "name", "SYS", "SOURCE", "NAME", "STRING")];
    static readonly HashSet<(string TableId, string ColumnId)> SourceFree = [("ENTITY", "pk"), ("ENTITY", "grade"), ("DETAIL", "pk")];

    static Stage12PhysicalSnapshot Snapshot() => new(Target.Version, Target.DocumentFingerprint, Decision,
        [new("ENTITY", "pk", "ENTITY", "ENTITY_ID", "VARCHAR(50)", "PK", "N", "Identifier"),
         new("ENTITY", "name", "ENTITY", "NAME", "VARCHAR(80)", "", "Y", "Name"),
         new("ENTITY", "grade", "ENTITY", "GRADE_CD", "VARCHAR(10)", "", "N", "Grade"),
         new("DETAIL", "pk", "DETAIL", "DETAIL_ID", "BIGINT", "PK", "N", "Identifier")],
        ["DETAIL", "ENTITY"], [new("sys", "source", "ENTITY", "grade", JsonSerializer.SerializeToElement("A"))]);

    sealed class MemoryObjects : IJsonObjectStore, ITargetDocumentReader
    {
        public Dictionary<string, byte[]> Items { get; } = new();
        public int Writes { get; private set; }
        public bool FailReceiptWrite { get; set; }
        public Task<bool> PutAsync(string key, byte[] content, CancellationToken ct)
        {
            if (FailReceiptWrite && key.Contains("/target_physical_review_receipt/", StringComparison.Ordinal))
                throw new TargetStoreException("Synthetic receipt failure");
            if (Items.TryGetValue(key, out var old))
                return old.AsSpan().SequenceEqual(content) ? Task.FromResult(false) : throw new TargetStoreException("Different immutable content");
            Items.Add(key, content.ToArray());
            Writes++;
            return Task.FromResult(true);
        }
        public Task<byte[]?> GetAsync(string key, CancellationToken ct) =>
            Task.FromResult(Items.TryGetValue(key, out var bytes) ? bytes.ToArray() : null);
    }

    static Task<Stage12PhysicalReviewReceipt> Save(Stage12PhysicalReviewStore store, Stage12PhysicalSnapshot? snapshot = null) =>
        store.SaveAsync(Customer, Batch, Target, Decision, snapshot ?? Snapshot(), Sources, SourceFree, default);
    static Task<Stage12PhysicalSnapshot> Read(Stage12PhysicalReviewStore store, Stage12PhysicalReviewReceipt receipt) =>
        store.ReadAsync(Customer, Batch, Target, Decision, receipt, Sources, SourceFree, default);

    [Fact]
    public async Task RoundTripPreservesUserOrderAndOmitsRelationshipFields()
    {
        var objects = new MemoryObjects();
        var store = new Stage12PhysicalReviewStore(objects, objects, true);
        var receipt = await Save(store);
        var result = await Read(store, receipt);
        Assert.Equal(new[] { "DETAIL", "ENTITY" }, result.TableOrder);
        Assert.Equal(4, result.Columns.Count);
        Assert.Equal(2, result.Columns.Count(c => c.Key == "PK"));
        Assert.Equal("A", result.Constants.Single().Value!.Value.GetString());
        using var doc = JsonDocument.Parse(objects.Items[receipt.ObjectKey]);
        foreach (var c in doc.RootElement.GetProperty("columns").EnumerateArray())
        {
            Assert.False(c.TryGetProperty("referencedTableId", out _));
            Assert.False(c.TryGetProperty("referencedColumnId", out _));
        }
    }

    [Fact]
    public async Task ActiveTargetSaveUsesServerScopeAndRejectsRevokedConfirmation()
    {
        var objects = new MemoryObjects();
        await using var db = new MapsDbContext(new DbContextOptionsBuilder<MapsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var batch = new Batch { Id = Batch, CompanyId = Customer, RunId = "synthetic-run" };
        var structure = new TargetStructure(Target.Version, Target.Columns.GroupBy(c => c.TableId)
            .Select(g => new TargetTableDoc(g.Key, g.Key, g.Select(c => new TargetColumnDoc(c.ColumnId,
                c.Name, c.DataType, c.TermId)).ToArray())).ToArray());
        var fingerprint = TargetFingerprint.Compute(structure);
        var decision = new Maps.Api.Domain.Decision { Id = Decision, BatchId = Batch, Stage = "타겟 설계",
            Action = "확정", Target = Target.Version, Note = fingerprint, Actor = "synthetic" };
        db.Batches.Add(batch);
        db.Decisions.Add(decision);
        await db.SaveChangesAsync();
        Assert.True(await new AdlsTargetStore(objects, true).SaveConfirmedAsync(new(new(Customer.ToString("D"), Batch.ToString("D")),
            Target.Version, false, structure, fingerprint, Decision), default));
        var current = await ConfirmedTargetReader.ReadAsync(batch, decision, objects, default);
        Assert.NotNull(current);
        var store = new Stage12PhysicalReviewStore(objects, objects, true);
        var snapshot = Snapshot() with { TargetFingerprint = current!.DocumentFingerprint };
        objects.FailReceiptWrite = true;
        await Assert.ThrowsAsync<TargetStoreException>(() => store.SaveForActiveTargetAsync(Batch, db,
            objects, snapshot, Sources, SourceFree, default));
        Assert.Equal(4, objects.Writes);
        await Assert.ThrowsAsync<InvalidOperationException>(() => store.ReadPinnedReceiptAsync(Customer, Batch,
            current!, Decision, default));
        objects.FailReceiptWrite = false;
        var receipt = await store.SaveForActiveTargetAsync(Batch, db, objects, snapshot, Sources, SourceFree, default);
        Assert.Contains($"customers/{Customer:D}/projects/{Batch:D}/", receipt.ObjectKey);
        Assert.Equal(5, objects.Writes);
        Assert.Equal(receipt, await store.SaveForActiveTargetAsync(Batch, db, objects, snapshot, Sources, SourceFree, default));
        Assert.Equal(5, objects.Writes);
        // Simulate a new server instance with no caller-held receipt and with writes disabled.
        var resumed = new Stage12PhysicalReviewStore(objects, objects);
        Assert.Equal(receipt, await resumed.ReadPinnedReceiptAsync(Customer, Batch, current!, Decision, default));
        var denied = await Assert.ThrowsAsync<InvalidOperationException>(() => resumed.PreparePinnedMappingInputAsync(Batch, db,
            new NotConfiguredMappingAuthority(), objects, new NotConfiguredJsonObjectReader(),
            new NotConfiguredSourceSchemaReader(), Sources, SourceFree, new Dictionary<string, object?>(), 1, null, default));
        Assert.Equal("stage12_mapping_authority_unavailable", denied.Message);
        var key = objects.Items.Keys.Single(k => k.Contains("/target_physical_review_receipt/", StringComparison.Ordinal));
        var original = objects.Items[key].ToArray();
        objects.Items[key] = System.Text.Encoding.UTF8.GetBytes("{}");
        await Assert.ThrowsAsync<InvalidOperationException>(() => resumed.ReadPinnedReceiptAsync(Customer, Batch, current!, Decision, default));
        objects.Items[key] = original;
        await Assert.ThrowsAsync<InvalidOperationException>(() => resumed.ReadPinnedReceiptAsync(Customer, Batch, current! with
            { DocumentFingerprint = new string('c', 64) }, Decision, default));
        decision.RevertedByDecisionId = Guid.NewGuid();
        await db.SaveChangesAsync();
        await Assert.ThrowsAsync<InvalidOperationException>(() => store.SaveForActiveTargetAsync(Batch, db,
            objects, snapshot, Sources, SourceFree, default));
        await Assert.ThrowsAsync<InvalidOperationException>(() => resumed.PreparePinnedMappingInputAsync(Batch, db,
            new NotConfiguredMappingAuthority(), objects, new NotConfiguredJsonObjectReader(),
            new NotConfiguredSourceSchemaReader(), Sources, SourceFree, new Dictionary<string, object?>(), 1, null, default));
        Assert.Equal(5, objects.Writes);
    }

    [Fact]
    public async Task Onelake_factory_uses_existing_files_location_and_an_independent_write_gate()
    {
        var workspace = Guid.NewGuid().ToString("D");
        var lakehouse = Guid.NewGuid().ToString("D");
        var settings = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Stage12PhysicalReview:Backend"] = "onelake",
            ["MappingResultStore:Backend"] = "onelake",
            ["MappingResultStore:OneLake:WorkspaceId"] = workspace,
            ["MappingResultStore:OneLake:LakehouseId"] = lakehouse,
            ["MappingResultStore:Prefix"] = "meta-root",
            ["MappingResultStore:AllowWrites"] = "false",
            ["TargetStore:AllowWrites"] = "false",
        }).Build();
        var location = Stage12PhysicalReviewStore.ResolveOneLakeLocation(settings);
        Assert.NotNull(location);
        Assert.Equal(workspace, location!.Container);
        Assert.Equal(lakehouse + "/Files/meta-root", location.Prefix);
        Assert.Equal("onelake.blob.fabric.microsoft.com", location.ServiceUri.Host);
        var store = Stage12PhysicalReviewStore.Create(settings);
        Assert.NotNull(store);
        var blocked = await Assert.ThrowsAsync<InvalidOperationException>(() => Save(store!));
        Assert.Equal("stage12_physical_writes_disabled", blocked.Message);
        // Selecting OneLake must never fall back to the ADLS Target location.
        settings["MappingResultStore:Backend"] = "adls";
        settings["Storage:AccountName"] = "exampleaccount";
        settings["TargetStore:Container"] = "data";
        settings["TargetStore:Prefix"] = "_targets";
        Assert.Null(Stage12PhysicalReviewStore.Create(settings));
        settings["MappingResultStore:Backend"] = "onelake";
        settings["MappingResultStore:OneLake:BlobEndpoint"] = "https://example.com";
        Assert.Null(Stage12PhysicalReviewStore.Create(settings));
        settings["MappingResultStore:OneLake:BlobEndpoint"] = null;
        settings["MappingResultStore:Prefix"] = "../other";
        Assert.Null(Stage12PhysicalReviewStore.Create(settings));
        settings["Stage12PhysicalReview:Backend"] = "unknown";
        Assert.Null(Stage12PhysicalReviewStore.Create(settings));
    }

    [Fact]
    public async Task WritesDisabledByDefault()
    {
        var objects = new MemoryObjects();
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(new(objects, objects)));
        Assert.Empty(objects.Items);
    }

    [Fact]
    public async Task ConfiguredFactoryStillRequiresIndependentWriteOptIn()
    {
        var settings = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Storage:AccountName"] = "exampleaccount",
            ["TargetStore:Container"] = "data",
            ["TargetStore:Prefix"] = "_targets",
            ["TargetStore:AllowWrites"] = "true",
        }).Build();
        var store = Stage12PhysicalReviewStore.Create(settings);
        Assert.NotNull(store);
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(store!));
        settings["Storage:AccountName"] = "evil.example";
        Assert.Null(Stage12PhysicalReviewStore.Create(settings));
        settings["Storage:AccountName"] = "exampleaccount";
        settings["TargetStore:Prefix"] = "a/../b";
        Assert.Null(Stage12PhysicalReviewStore.Create(settings));
    }

    [Fact]
    public async Task IncompleteSourceFreeEvidenceCannotBypassConstantReview()
    {
        var objects = new MemoryObjects();
        var store = new Stage12PhysicalReviewStore(objects, objects, true);
        var incomplete = new HashSet<(string TableId, string ColumnId)>(SourceFree);
        incomplete.Remove(("ENTITY", "grade"));
        await Assert.ThrowsAsync<InvalidOperationException>(() => store.SaveAsync(Customer, Batch, Target,
            Decision, Snapshot() with { Constants = [] }, Sources, incomplete, default));
        Assert.Empty(objects.Items);
    }

    [Fact]
    public async Task IdenticalRetryIsIdempotentAndDifferentContentCannotOverwrite()
    {
        var objects = new MemoryObjects();
        var store = new Stage12PhysicalReviewStore(objects, objects, true);
        var receipt = await Save(store);
        Assert.Equal(receipt, await Save(store, Snapshot() with { Columns = Snapshot().Columns.Reverse().ToArray() }));
        Assert.Equal(1, objects.Writes);
        var snapshot = Snapshot();
        var changed = snapshot with { Constants = [snapshot.Constants[0] with { Value = JsonSerializer.SerializeToElement("B") }] };
        await Assert.ThrowsAsync<TargetStoreException>(() => Save(store, changed));
        Assert.Equal("A", (await Read(store, receipt)).Constants.Single().Value!.Value.GetString());
    }

    [Fact]
    public async Task RejectsWrongReceiptScopeAndTamperedBytes()
    {
        var objects = new MemoryObjects();
        var store = new Stage12PhysicalReviewStore(objects, objects, true);
        var receipt = await Save(store);
        await Assert.ThrowsAsync<InvalidOperationException>(() => Read(store, receipt with { ObjectKey = "other" }));
        await Assert.ThrowsAsync<InvalidOperationException>(() => store.ReadAsync(Customer, Guid.NewGuid(), Target, Decision, receipt, Sources, SourceFree, default));
        objects.Items[receipt.ObjectKey][0] ^= 1;
        await Assert.ThrowsAsync<InvalidOperationException>(() => Read(store, receipt));
    }

    [Fact]
    public async Task RejectsNullCollectionsAndMalformedStoredColumnsWithoutWriting()
    {
        var objects = new MemoryObjects();
        var store = new Stage12PhysicalReviewStore(objects, objects, true);
        var snapshot = Snapshot();
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(store, snapshot with { Columns = null! }));
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(store, snapshot with { TableOrder = null! }));
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(store, snapshot with { Constants = null! }));
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(store, snapshot with { Columns = [null!] }));
        Assert.Empty(objects.Items);
        var receipt = await Save(store);
        var doc = System.Text.Json.Nodes.JsonNode.Parse(objects.Items[receipt.ObjectKey])!;
        doc["columns"] = new System.Text.Json.Nodes.JsonArray((System.Text.Json.Nodes.JsonNode?)null);
        var malformed = System.Text.Encoding.UTF8.GetBytes(doc.ToJsonString());
        objects.Items[receipt.ObjectKey] = malformed;
        var hash = Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(malformed));
        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Read(store, receipt with { Sha256 = hash }));
        Assert.Equal("stage12_physical_document_mismatch", error.Message);
        Assert.Equal(1, objects.Writes);
    }

    [Fact]
    public async Task RejectsStaleTargetAndChangedSourceInventory()
    {
        var objects = new MemoryObjects();
        var store = new Stage12PhysicalReviewStore(objects, objects, true);
        var receipt = await Save(store);
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(store, Snapshot() with { TargetDecisionId = Guid.NewGuid() }));
        await Assert.ThrowsAsync<InvalidOperationException>(() => store.ReadAsync(Customer, Batch, Target with { DocumentFingerprint = new string('c', 64) }, Decision, receipt, Sources, SourceFree, default));
        await Assert.ThrowsAsync<InvalidOperationException>(() => store.ReadAsync(Customer, Batch, Target, Decision, receipt, [Sources[0] with { SourceDataType = "VARCHAR" }], SourceFree, default));
    }

    [Fact]
    public async Task RejectsIncompleteModelInvalidTypePkAndOrder()
    {
        var objects = new MemoryObjects();
        var store = new Stage12PhysicalReviewStore(objects, objects, true);
        var s = Snapshot();
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(store, s with { Columns = s.Columns.Skip(1).ToArray() }));
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(store, s with { Columns = s.Columns.Select(c => c.ColumnId == "grade" ? c with { DataType = "INTEGER" } : c).ToArray() }));
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(store, s with { Columns = s.Columns.Select(c => c.Key == "PK" ? c with { Nullable = "Y" } : c).ToArray() }));
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(store, s with { TableOrder = ["ENTITY", "ENTITY"] }));
        Assert.Empty(objects.Items);
    }

    [Fact]
    public async Task RejectsUnboundConstantsAndRelationshipMetadata()
    {
        var objects = new MemoryObjects();
        var store = new Stage12PhysicalReviewStore(objects, objects, true);
        var s = Snapshot();
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(store, s with { Constants = [] }));
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(store, s with { Constants = [s.Constants[0] with { TableId = "unknown" }] }));
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(store, s with { Constants = [s.Constants[0] with { TargetColumnId = "name" }] }));
        await Assert.ThrowsAsync<InvalidOperationException>(() => Save(store, s with { Columns = s.Columns.Select(c => c.ColumnId == "name" ? c with { Key = "FK" } : c).ToArray() }));
        Assert.Empty(objects.Items);
    }
}
