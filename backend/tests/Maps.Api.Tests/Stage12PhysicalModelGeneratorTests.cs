using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Endpoints;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace Maps.Api.Tests;

public class Stage12PhysicalModelGeneratorTests
{
    static readonly Guid DecisionId = Guid.NewGuid();
    static readonly ConfirmedTarget Target = new("target-v1", new string('a', 64), new string('b', 64),
        [new("ENTITY", "pk", "ENTITY_ID", "string", ""),
         new("ENTITY", "name", "NAME", "string", "term-1"),
         new("ENTITY", "grade", "GRADE_CD", "string", ""),
         new("DETAIL", "pk", "DETAIL_ID", "integer", "")]);
    static readonly Stage12SourceColumn[] Sources = [new("sys", "source", "name", "SYS", "SOURCE", "NAME", "STRING")];
    static Stage12PhysicalEvidence Evidence() => new(Target.Version, Target.DocumentFingerprint, DecisionId,
        [new("ENTITY", "pk", "VARCHAR(50)", true, null, "Identifier"),
         new("ENTITY", "name", "VARCHAR(100)", false, "Y", "Name"),
         new("ENTITY", "grade", "VARCHAR(10)", false, "N", "Grade"),
         new("DETAIL", "pk", "BIGINT", true, "N", "Identifier")],
        ["DETAIL", "ENTITY"], [new("sys", "source", "ENTITY", "grade", JsonSerializer.SerializeToElement("A"))],
        new HashSet<(string, string)> { ("ENTITY", "pk"), ("ENTITY", "grade"), ("DETAIL", "pk") });

    [Fact]
    public void GeneratesFromConfirmedNamesAndExplicitServerEvidence()
    {
        var evidence = Evidence();
        var result = Stage12PhysicalModelGenerator.Build(Target, DecisionId, evidence);
        Assert.True(result.Prepared);
        Assert.False(result.ExecutionAllowed);
        Assert.Null(result.Receipt);
        Assert.Empty(result.Blockers);
        var model = result.Snapshot!;
        Assert.Equal(new[] { "DETAIL", "ENTITY" }, model.TableOrder);
        Assert.Equal("N", model.Columns.Single(c => c.TableId == "ENTITY" && c.ColumnId == "pk").Nullable);
        Assert.Equal("VARCHAR(10)", model.Columns.Single(c => c.ColumnId == "grade").DataType);
        Assert.Equal("CUST_ID", Stage12PhysicalModelGenerator.Build(Target with { Columns = Target.Columns.Select(c =>
            c.TableId == "ENTITY" && c.ColumnId == "pk" ? c with { Name = "CUST_ID" } : c).ToArray() }, DecisionId, evidence).Snapshot!.Columns[0].ColumnName);
        Assert.All(model.Columns, c => Assert.Null(c.ReferencedTableId));
        Assert.Equal("A", model.Constants.Single().Value!.Value.GetString());
    }

    [Fact]
    public void MissingValuesDoNotCreateAFakeModelOrDefaultConstant()
    {
        var e = Evidence();
        e = e with { Columns = e.Columns.Select(c => c.ColumnId == "grade" ? c with { DataType = null, Nullable = null, Description = null } : c).ToArray(), Constants = [], TableOrder = null };
        var r = Stage12PhysicalModelGenerator.Build(Target, DecisionId, e);
        Assert.False(r.Prepared);
        Assert.Null(r.Snapshot);
        Assert.Null(r.Receipt);
        Assert.Contains(r.Blockers, b => b.Code == "stage12_physical_type_missing");
        Assert.Contains(r.Blockers, b => b.Code == "stage12_physical_nullability_missing_or_invalid");
        Assert.Contains(r.Blockers, b => b.Code == "stage12_physical_description_missing");
        Assert.Contains(r.Blockers, b => b.Code == "stage12_physical_constant_missing");
        Assert.Contains(r.Blockers, b => b.Code == "stage12_physical_order_missing_or_invalid");
    }

    [Fact]
    public void IdSuffixDoesNotSelectPkAndConflictingNullabilityIsRejected()
    {
        var e = Evidence();
        var missing = e with { Columns = e.Columns.Select(c => c.TableId == "ENTITY" && c.ColumnId == "pk" ? c with { PrimaryKey = null } : c).ToArray() };
        Assert.Contains(Stage12PhysicalModelGenerator.Build(Target, DecisionId, missing).Blockers, b => b.Code == "stage12_physical_single_pk_required");
        var conflict = e with { Columns = e.Columns.Select(c => c.ColumnId == "pk" ? c with { Nullable = "Y" } : c).ToArray() };
        Assert.Contains(Stage12PhysicalModelGenerator.Build(Target, DecisionId, conflict).Blockers, b => b.Code == "stage12_physical_pk_nullable_conflict");
    }

    [Fact]
    public void StaleEvidenceAndUnverifiedSourceFreeTargetsAreBlocked()
    {
        var e = Evidence();
        Assert.Contains(Stage12PhysicalModelGenerator.Build(Target, DecisionId, e with { TargetFingerprint = new string('c', 64) }).Blockers,
            b => b.Code == "stage12_physical_evidence_stale");
        Assert.Contains(Stage12PhysicalModelGenerator.Build(Target, DecisionId, e with { SourceFreeTargets = new HashSet<(string, string)>() }).Blockers,
            b => b.Code == "stage12_physical_source_free_evidence_missing_or_invalid");
    }

    sealed class MemoryObjects : IJsonObjectStore, ITargetDocumentReader
    {
        public Dictionary<string, byte[]> Items { get; } = new();
        public Task<bool> PutAsync(string key, byte[] content, CancellationToken ct)
        {
            if (Items.TryGetValue(key, out var old))
                return old.AsSpan().SequenceEqual(content) ? Task.FromResult(false) : throw new TargetStoreException("Different immutable content");
            Items.Add(key, content.ToArray());
            return Task.FromResult(true);
        }
        public Task<byte[]?> GetAsync(string key, CancellationToken ct) =>
            Task.FromResult(Items.TryGetValue(key, out var bytes) ? bytes.ToArray() : null);
    }

    [Fact]
    public async Task ServerCompositionWritesOnlyCompleteEvidenceAndRejectsRevokedTarget()
    {
        var objects = new MemoryObjects();
        await using var db = new MapsDbContext(new DbContextOptionsBuilder<MapsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var batch = new Batch { Id = Guid.NewGuid(), CompanyId = Guid.NewGuid(), RunId = "synthetic" };
        var structure = new TargetStructure(Target.Version, Target.Columns.GroupBy(c => c.TableId)
            .Select(g => new TargetTableDoc(g.Key, g.Key, g.Select(c => new TargetColumnDoc(c.ColumnId, c.Name, c.DataType, c.TermId)).ToArray())).ToArray());
        var fingerprint = TargetFingerprint.Compute(structure);
        var decision = new Decision { Id = DecisionId, BatchId = batch.Id, Stage = "타겟 설계", Action = "확정", Target = Target.Version, Note = fingerprint };
        db.Batches.Add(batch); db.Decisions.Add(decision); await db.SaveChangesAsync();
        Assert.True(await new AdlsTargetStore(objects, true).SaveConfirmedAsync(new(new(batch.CompanyId.ToString("D"), batch.Id.ToString("D")),
            Target.Version, false, structure, fingerprint, DecisionId), default));
        var confirmed = await ConfirmedTargetReader.ReadAsync(batch, decision, objects, default);
        Assert.NotNull(confirmed);
        var evidence = Evidence() with { TargetFingerprint = confirmed!.DocumentFingerprint };
        var store = new Stage12PhysicalReviewStore(objects, objects, true);
        var missing = await Stage12PhysicalModelGenerator.GenerateAndSaveAsync(batch.Id, db, objects, store, evidence with { Constants = [] }, Sources, default);
        Assert.False(missing.Prepared);
        Assert.Equal(3, objects.Items.Count);
        var saved = await Stage12PhysicalModelGenerator.GenerateAndSaveAsync(batch.Id, db, objects, store, evidence, Sources, default);
        Assert.NotNull(saved.Receipt);
        Assert.False(saved.ExecutionAllowed);
        Assert.Equal(5, objects.Items.Count);
        var pinned = await new Stage12PhysicalReviewStore(objects, objects).ReadPinnedReceiptAsync(batch.CompanyId, batch.Id, confirmed, DecisionId, default);
        Assert.Equal(saved.Receipt, pinned);
        var restored = await store.ReadAsync(batch.CompanyId, batch.Id, confirmed, DecisionId, pinned, Sources, evidence.SourceFreeTargets, default);
        Assert.Equal("A", restored.Constants.Single().Value!.Value.GetString());
        decision.RevertedByDecisionId = Guid.NewGuid(); await db.SaveChangesAsync();
        var revoked = await Stage12PhysicalModelGenerator.GenerateAndSaveAsync(batch.Id, db, objects, store, evidence, Sources, default);
        Assert.False(revoked.Prepared);
        Assert.Equal(5, objects.Items.Count);
    }
}
