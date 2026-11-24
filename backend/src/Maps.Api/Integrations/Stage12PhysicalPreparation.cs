using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Endpoints;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Integrations;

public sealed record Stage12PreparationResult(string State, string Code, Stage12PhysicalReviewReceipt? Receipt = null);

// The first operational path is intentionally limited to one registered web Source
// and complete target coverage. Multi-result authority and engine release are separate.
public static class Stage12PhysicalPreparation
{
    static Stage12PreparationResult Hold(string code) => new("hold", code);

    public static async Task<Stage12PreparationResult> PrepareAsync(Guid batchId, MapsDbContext db,
        IMappingAuthority authority, ITargetDocumentReader targets, IMappingResultReader results,
        ISourceSchemaReader schemas, Stage12PhysicalReviewStore store, CancellationToken ct)
    {
        var gate = await authority.CheckAsync(batchId, ct);
        if (!gate.Allowed || gate.Binding is null) return Hold("stage12_mapping_authority_unavailable");
        var binding = gate.Binding;
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId &&
            b.FinishedAt == null && b.RejectedAt == null, ct);
        if (batch is null) return Hold("stage12_batch_not_open");
        var active = await TargetEndpoints.ActiveAsync(db, batchId, ct);
        if (active is null) return Hold("stage12_target_not_confirmed");
        var target = await ConfirmedTargetReader.ReadAsync(batch, active, targets, ct);
        if (target is null || target.Version != binding.TargetVersion || target.DocumentFingerprint != binding.TargetFingerprint)
            return Hold("stage12_target_document_unverified");
        var design = await TargetDesignSelectionStore.ReadDesignAsync(batch, active, target, targets, ct);
        if (design is null || design.Tables.Any(t => t.Columns is null || t.PrimaryKeyColumnId is null))
            return Hold("stage12_design_metadata_required");
        var order = design.Policy?.TableOrder;
        if (order is null && design.Tables.Count == 1) order = [design.Tables[0].TableId];
        if (order is null) return Hold("stage12_load_order_required");
        var scope = design.Policy?.Sources;
        if (scope is not { Length: 1 }) return Hold("stage12_single_source_binding_required");
        var source = scope[0];
        var record = await db.MappingResultRecords.AsNoTracking().SingleOrDefaultAsync(r =>
            r.BatchId == batchId && r.ResultVersion == binding.ResultVersion, ct);
        if (record is null || record.ResultFingerprint != binding.ResultFingerprint ||
            record.TargetVersion != target.Version || record.TargetFingerprint != target.DocumentFingerprint ||
            record.StructureFingerprint != target.StructureFingerprint ||
            !record.ObjectKey.StartsWith(MappingResultRegistrar.KeyPrefix, StringComparison.Ordinal))
            return Hold("stage12_registered_web_result_required");
        using var verified = await WebResultVerifier.VerifyAsync(batch, active, record, results, targets, schemas, ct);
        if (verified.Failure != ResultFailure.None) return Hold("stage12_result_unverified");
        var envelope = verified.Envelope;
        if (envelope.GetProperty("kind").GetString() != MappingResultRegistrar.RuleKind ||
            !envelope.TryGetProperty("response", out var response))
            return Hold("stage12_rule_result_required");
        if (!envelope.TryGetProperty("source", out var pinnedSource) ||
            pinnedSource.GetProperty("file_id").GetString() != source.FileId ||
            pinnedSource.GetProperty("revision").GetString() != source.SchemaRevision)
            return Hold("stage12_source_binding_mismatch");

        // A single result cannot attest another input file in the batch.
        var files = await db.BatchFiles.AsNoTracking().Where(f => f.BatchId == batchId).Select(f => f.Id).ToListAsync(ct);
        if (files.Count != 1 || files[0].ToString("D") != source.FileId)
            return Hold("stage12_multi_file_authority_required");
        var view = await BronzeSourceEndpoints.CurrentViewAsync(batchId, source.FileId, schemas, ct);
        if (view is null || view.State != SourceSchemaEvaluator.Ready || view.Revision != source.SchemaRevision ||
            view.SchemaId != pinnedSource.GetProperty("schema_id").GetString() ||
            view.SchemaHash != pinnedSource.GetProperty("schema_hash").GetString())
            return Hold("stage12_source_schema_unverified");
        if (view.Columns.Any(c => c.Status != "inferred" || string.IsNullOrWhiteSpace(c.InferredType)))
            return Hold("stage12_source_type_unresolved");
        // Native Source preview IDs are positional column-N, tied to this exact verified schema revision.
        var sources = view.Columns.Select(c => new Stage12SourceColumn(source.SystemId, source.TableId,
            $"column-{c.Position}", source.SourceSystem, source.SourceTable, c.Name, c.SourceDataType)).ToArray();
        if (sources.Length == 0 || sources.Select(s => s.ColumnId).Distinct().Count() != sources.Length)
            return Hold("stage12_source_inventory_invalid");

        var inference = response.GetProperty("inferredColumns").EnumerateArray().ToArray();
        var standardization = response.GetProperty("standardization").EnumerateArray().ToArray();
        if (inference.Length != sources.Length || standardization.Length != sources.Length ||
            view.Columns.Where((c, i) => inference[i].GetProperty("id").GetString() != sources[i].ColumnId ||
                inference[i].GetProperty("type").GetString() != c.InferredType ||
                inference[i].GetProperty("status").GetString() != c.Status ||
                inference[i].GetProperty("nullable").GetBoolean() != c.Nullable ||
                standardization[i].GetProperty("id").GetString() != sources[i].ColumnId ||
                standardization[i].GetProperty("sourceName").GetString() != c.Name).Any())
            return Hold("stage12_source_preview_changed");

        // Require the registered result to cover every confirmed Target column. Its binding is
        // checked again here because a web result can represent just one of several tables.
        if (!envelope.TryGetProperty("target_binding", out var targetBindings) || targetBindings.ValueKind != JsonValueKind.Array)
            return Hold("stage12_result_target_coverage_missing");
        var bound = targetBindings.EnumerateArray().Select(b =>
            (b.GetProperty("table_id").GetString()!, b.GetProperty("column_id").GetString()!)).ToArray();
        var targetKeys = target.Columns.Select(c => (c.TableId, c.ColumnId)).ToHashSet();
        if (bound.Length != targetKeys.Count || !targetKeys.SetEquals(bound))
            return Hold("stage12_result_target_coverage_missing");

        // Require complete current approval coverage rather than treating missing decisions as exclusions.
        var ledger = await (from a in db.MappingApprovals.AsNoTracking()
                            join d in db.Decisions.AsNoTracking() on a.DecisionId equals d.Id
                            where a.BatchId == batchId && d.BatchId == batchId &&
                                d.Stage == DecisionEndpoints.StageMapping && d.RevertedByDecisionId == null
                            select new Stage12LedgerRow(a, d.Action)).ToListAsync(ct);
        var sourceKeys = sources.Select(s => (s.SystemId, s.TableId, s.ColumnId)).ToHashSet();
        if (ledger.Count != sourceKeys.Count || !sourceKeys.SetEquals(ledger.Select(l =>
            (l.Approval.SourceSystemId, l.Approval.SourceTableId, l.Approval.SourceColumnId))) ||
            ledger.Any(l => l.Approval.ResultVersion != binding.ResultVersion ||
                l.Approval.ResultFingerprint != binding.ResultFingerprint || l.Approval.TargetVersion != binding.TargetVersion ||
                l.Approval.TargetFingerprint != binding.TargetFingerprint ||
                l.Action is not (MappingLedger.Approve or MappingLedger.Reject)))
            return Hold("stage12_mapping_review_incomplete");
        var mapped = ledger.Where(l => l.Action == MappingLedger.Approve && l.Approval.MappingType != "EXCLUDE").ToArray();
        if (mapped.Any(l => l.Approval.TargetTableId is null || l.Approval.TargetColumnId is null ||
            !targetKeys.Contains((l.Approval.TargetTableId, l.Approval.TargetColumnId))))
            return Hold("stage12_mapping_target_invalid");
        var incoming = mapped.Select(l => (l.Approval.TargetTableId!, l.Approval.TargetColumnId!)).ToHashSet();

        // Empty term IDs alone are not Source-free evidence. Cross-check the approved incoming
        // mapping set after complete review. An explicitly generated column must have no incoming rule.
        var draft = response.GetProperty("targetDraft");
        var rebound = TargetDraftBinder.Bind(draft, BronzeSourceEndpoints.PublicEdition(response), target);
        if (rebound is null || rebound.Count != bound.Length ||
            !targetKeys.SetEquals(rebound.Select(b => (b.TableId, b.ColumnId))))
            return Hold("stage12_target_draft_unverified");
        var byId = rebound.ToDictionary(b => b.TargetId);
        var free = draft.GetProperty("columns").EnumerateArray()
            .Where(c => c.GetProperty("sourceId").ValueKind == JsonValueKind.Null)
            .Select(c => byId[c.GetProperty("id").GetString()!])
            .Select(b => (b.TableId, b.ColumnId)).ToHashSet();
        if (!free.SetEquals(target.Columns.Where(c => c.TermId == "").Select(c => (c.TableId, c.ColumnId))))
            return Hold("stage12_source_free_evidence_missing");
        if (free.Overlaps(incoming)) return Hold("stage12_source_free_mapping_conflict");
        var constants = design.Policy?.Constants ?? [];
        if (constants.Any(c => !free.Contains((c.TargetTableId, c.TargetColumnId))))
            return Hold("stage12_constant_binding_invalid");
        var evidence = new Stage12PhysicalEvidence(target.Version, target.DocumentFingerprint, active.Id,
            target.Columns.Select(c => new Stage12PhysicalColumnEvidence(c.TableId, c.ColumnId, null, null,
                null, null)).ToArray(), order, constants, free);
        // The single-table default and persisted choices are only used for draft preparation.
        // The authority must still attest the same result and DQ before any write.
        var current = await authority.CheckAsync(batchId, ct);
        if (!current.Allowed || current.Binding != binding) return Hold("stage12_authority_changed");
        var generated = await Stage12PhysicalModelGenerator.GenerateAndSaveAsync(batchId, db, targets, store, evidence, sources, ct,
            defaultNullableNonKey: true);
        if (!generated.Prepared || generated.Receipt is null)
            return Hold(generated.Blockers.FirstOrDefault()?.Code ?? "stage12_physical_generation_blocked");
        var currentIds = await (from a in db.MappingApprovals.AsNoTracking()
                                join d in db.Decisions.AsNoTracking() on a.DecisionId equals d.Id
                                where a.BatchId == batchId && d.BatchId == batchId &&
                                    d.Stage == DecisionEndpoints.StageMapping && d.RevertedByDecisionId == null
                                select a.Id).ToListAsync(ct);
        if (currentIds.Count != ledger.Count || !currentIds.ToHashSet().SetEquals(ledger.Select(l => l.Approval.Id)))
            return Hold("stage12_mapping_review_changed");
        var final = await authority.CheckAsync(batchId, ct);
        if (!final.Allowed || final.Binding != binding) return Hold("stage12_authority_changed");
        return new("prepared", "stage12_physical_prepared", generated.Receipt);
    }
}
