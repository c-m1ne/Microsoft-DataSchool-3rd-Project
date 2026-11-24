using Maps.Api.Data;
using Maps.Api.Endpoints;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Integrations;

// These are server-resolved facts from the existing design and review process,
// not public request DTOs or a second user-facing review form.
public sealed record Stage12PhysicalColumnEvidence(string TableId, string ColumnId,
    string? DataType, bool? PrimaryKey, string? Nullable, string? Description);
public sealed record Stage12PhysicalEvidence(string TargetVersion, string TargetFingerprint,
    Guid TargetDecisionId, IReadOnlyList<Stage12PhysicalColumnEvidence> Columns,
    IReadOnlyList<string>? TableOrder, IReadOnlyList<Stage12ConstantRule> Constants,
    IReadOnlySet<(string TableId, string ColumnId)> SourceFreeTargets);
public sealed record Stage12PhysicalBlocker(string Code, string? TableId = null, string? ColumnId = null);
public sealed record Stage12PhysicalGeneration(Stage12PhysicalSnapshot? Snapshot,
    IReadOnlyList<Stage12PhysicalBlocker> Blockers, Stage12PhysicalReviewReceipt? Receipt = null)
{
    public bool Prepared => Snapshot is not null && Blockers.Count == 0;
    public bool ExecutionAllowed => false;
}

/// <summary>Builds the internal Stage 12 physical model without a new screen or a second confirmation.
/// Missing facts remain explicit blockers. Only the existing confirmed Target supplies names and scope.</summary>
public static class Stage12PhysicalModelGenerator
{
    public static Stage12PhysicalGeneration Build(ConfirmedTarget target, Guid decisionId, Stage12PhysicalEvidence evidence)
    {
        var blockers = new List<Stage12PhysicalBlocker>();
        if (decisionId == Guid.Empty || evidence.TargetDecisionId != decisionId ||
            evidence.TargetVersion != target.Version || evidence.TargetFingerprint != target.DocumentFingerprint)
            return new(null, [new("stage12_physical_evidence_stale")]);

        var logical = target.Columns.ToDictionary(c => (c.TableId, c.ColumnId));
        var facts = new Dictionary<(string, string), Stage12PhysicalColumnEvidence>();
        foreach (var fact in evidence.Columns)
        {
            var key = (fact.TableId, fact.ColumnId);
            if (!logical.ContainsKey(key) || !facts.TryAdd(key, fact))
                blockers.Add(new("stage12_physical_evidence_unknown_or_duplicate", fact.TableId, fact.ColumnId));
        }
        if (logical.Count == 0) blockers.Add(new("stage12_physical_target_empty"));
        var columns = new List<Stage12PhysicalColumn>();
        foreach (var column in target.Columns)
        {
            if (!facts.TryGetValue((column.TableId, column.ColumnId), out var fact))
            {
                blockers.Add(new("stage12_physical_column_evidence_missing", column.TableId, column.ColumnId));
                continue;
            }
            var count = blockers.Count;
            if (string.IsNullOrWhiteSpace(fact.DataType))
                blockers.Add(new("stage12_physical_type_missing", column.TableId, column.ColumnId));
            if (!fact.PrimaryKey.HasValue)
                blockers.Add(new("stage12_physical_key_selection_missing", column.TableId, column.ColumnId));
            // A selected primary key is necessarily non-null. An explicit conflict is not silently corrected.
            var nullable = fact.PrimaryKey == true ? "N" : fact.Nullable;
            if (fact.PrimaryKey == true && fact.Nullable is not (null or "N"))
                blockers.Add(new("stage12_physical_pk_nullable_conflict", column.TableId, column.ColumnId));
            if (nullable is not ("Y" or "N"))
                blockers.Add(new("stage12_physical_nullability_missing_or_invalid", column.TableId, column.ColumnId));
            if (fact.Description is null)
                blockers.Add(new("stage12_physical_description_missing", column.TableId, column.ColumnId));
            if (blockers.Count == count)
                columns.Add(new(column.TableId, column.ColumnId, column.TableId, column.Name,
                    fact.DataType!, fact.PrimaryKey == true ? "PK" : "", nullable!, fact.Description!));
        }
        var tables = target.Columns.GroupBy(c => c.TableId).ToArray();
        foreach (var table in tables)
        {
            if (table.Count(c => facts.TryGetValue((c.TableId, c.ColumnId), out var fact) && fact.PrimaryKey == true) != 1)
                blockers.Add(new("stage12_physical_single_pk_required", table.Key));
        }
        var ids = tables.Select(t => t.Key).ToHashSet(StringComparer.Ordinal);
        if (evidence.TableOrder is null || evidence.TableOrder.Count != ids.Count ||
            !evidence.TableOrder.ToHashSet(StringComparer.Ordinal).SetEquals(ids))
            blockers.Add(new("stage12_physical_order_missing_or_invalid"));
        // The current logical contract uses an empty term only for explicitly new columns.
        // Independently verified source-free evidence is still required; no name or term heuristic creates a constant.
        var expectedFree = target.Columns.Where(c => c.TermId == "").Select(c => (c.TableId, c.ColumnId)).ToHashSet();
        if (!expectedFree.SetEquals(evidence.SourceFreeTargets))
            blockers.Add(new("stage12_physical_source_free_evidence_missing_or_invalid"));
        foreach (var key in evidence.SourceFreeTargets)
        {
            if (facts.TryGetValue(key, out var fact) && fact.PrimaryKey == false &&
                !evidence.Constants.Any(c => c.TargetTableId == key.TableId && c.TargetColumnId == key.ColumnId &&
                    c.Value.HasValue && (c.Value.Value.ValueKind is System.Text.Json.JsonValueKind.String or
                        System.Text.Json.JsonValueKind.Number or System.Text.Json.JsonValueKind.True or System.Text.Json.JsonValueKind.False)))
                blockers.Add(new("stage12_physical_constant_missing", key.TableId, key.ColumnId));
        }
        if (blockers.Count != 0) return new(null, blockers.ToArray());
        // SaveAsync performs stricter type, binding, scalar and complete Source inventory validation.
        return new(new(target.Version, target.DocumentFingerprint, decisionId, columns.ToArray(),
            evidence.TableOrder!.ToArray(), evidence.Constants.Select(c => c with { Value = c.Value?.Clone() }).ToArray()), []);
    }

    /// <summary>Server-side composition entry point. No writes occur for blocked evidence.
    /// The trusted orchestrator must retain the receipt and never accept it from a browser.</summary>
    public static async Task<Stage12PhysicalGeneration> GenerateAndSaveAsync(Guid batchId, MapsDbContext db,
        ITargetDocumentReader targets, Stage12PhysicalReviewStore store, Stage12PhysicalEvidence evidence,
        IReadOnlyList<Stage12SourceColumn> sources, CancellationToken ct, bool defaultNullableNonKey = false)
    {
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId &&
            b.FinishedAt == null && b.RejectedAt == null, ct);
        if (batch is null) return new(null, [new("stage12_batch_not_open")]);
        var active = await db.Decisions.AsNoTracking().Where(d => d.BatchId == batchId &&
            d.Stage == TargetEndpoints.StageTarget && d.Action == TargetEndpoints.Confirm && d.RevertedByDecisionId == null)
            .SingleOrDefaultAsync(ct);
        if (active is null) return new(null, [new("stage12_target_not_confirmed")]);
        var target = await ConfirmedTargetReader.ReadAsync(batch, active, targets, ct);
        if (target is null) return new(null, [new("stage12_target_document_unverified")]);
        var selection = await TargetDesignSelectionStore.ReadAsync(batch, active, target, targets, ct);
        if (selection is not null)
        {
            var selected = selection.ToDictionary(t => t.TableId, t => t.PrimaryKeyColumnId, StringComparer.Ordinal);
            // Never accept a conflicting supplied key in place of the persisted user selection.
            if (evidence.Columns.Any(c => selected.TryGetValue(c.TableId, out var pk) &&
                c.PrimaryKey.HasValue && c.PrimaryKey.Value != (pk == c.ColumnId)))
                return new(null, [new("stage12_physical_key_selection_conflict")]);
            var saved = selection.SelectMany(t => (t.Columns ?? []).Select(c => (t.TableId, Column: c)))
                .ToDictionary(x => (x.TableId, x.Column.ColumnId), x => x.Column);
            var logical = target.Columns.ToDictionary(c => (c.TableId, c.ColumnId));
            if (evidence.Columns.Any(c => saved.TryGetValue((c.TableId, c.ColumnId), out var stored) &&
                c.DataType is not null &&
                TargetDesignSelectionStore.NormalizePhysicalType(logical[(c.TableId, c.ColumnId)].DataType, c.DataType) != stored.DataType))
                return new(null, [new("stage12_physical_type_selection_conflict")]);
            evidence = evidence with { Columns = evidence.Columns.Select(c =>
            {
                var next = selected.TryGetValue(c.TableId, out var pk) ? c with { PrimaryKey = pk == c.ColumnId } : c;
                if (saved.TryGetValue((c.TableId, c.ColumnId), out var stored))
                    next = next with { DataType = stored.DataType,
                        // A reviewed logical label is a fallback label, not an inferred business definition.
                        Description = string.IsNullOrWhiteSpace(c.Description) ? stored.LogicalLabel : c.Description };
                return next;
            }).ToArray() };
        }
        // The backend preparation profile allows nulls unless the reviewed Target
        // explicitly requires otherwise. A missing PK selection remains a blocker.
        if (defaultNullableNonKey)
            evidence = evidence with { Columns = evidence.Columns.Select(c =>
                c.PrimaryKey == false && c.Nullable is null ? c with { Nullable = "Y" } : c).ToArray() };
        var generated = Build(target, active.Id, evidence);
        if (!generated.Prepared) return generated;
        var receipt = await store.SaveForActiveTargetAsync(batchId, db, targets, generated.Snapshot!,
            sources, evidence.SourceFreeTargets, ct);
        return generated with { Receipt = receipt };
    }
}
