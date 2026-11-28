using System.Text.Json;
using System.Text.RegularExpressions;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Endpoints;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Integrations;

// The snapshot is a review artifact, not executable mapping authorization.
public sealed record TargetMappingSource(string SystemId, string TableId, string FileId,
    string SchemaRevision, string SchemaId, string SchemaHash, string SourceSystem, string SourceTable, string? TypeProfileSha256 = null);
public sealed record TargetMappingRule(Guid ApprovalId, Guid DecisionId, string SourceSystemId,
    string SourceTableId, string SourceColumnId, string SourceSystem, string SourceTable,
    string SourceColumn, string SourceDataType, string? TargetTableId, string? TargetColumnId,
    string? TargetTable, string? TargetColumn, string? TargetDataType, string MappingType,
    string ProcessType, string? TransformationRule, string? CodeMappingRule, string MigrationAction);
public sealed record TargetMappingSnapshot(string ResultVersion, string ResultFingerprint,
    TargetMappingSource Source, string Status, int ReviewedCount, int RejectedCount,
    IReadOnlyList<Guid> ReviewedDecisionIds, IReadOnlyList<TargetMappingRule> Rules);

public static class TargetMappingDelivery
{
    static readonly HashSet<string> MappingTypes = ["DIRECT", "RENAME", "TRANSFORM", "CODE", "DERIVED", "EXCLUDE"];
    static readonly HashSet<string> ProcessTypes = ["COPY", "FORMAT", "LOOKUP", "CONSTANT", "GENERATE_ID", "EXPLODE", "CUSTOMER_MATCH", "NONE"];
    static readonly Regex TypeProfileHash = new(@"\A[0-9a-f]{64}\z", RegexOptions.CultureInvariant);

    internal static bool IsTypeProfileHash(string? value) => value is not null && TypeProfileHash.IsMatch(value);

    public static async Task<TargetMappingSnapshot?> ReadAsync(MapsDbContext db, Batch batch, Decision active,
        ConfirmedTarget target, TargetDesignSelectionStore.StoredDesign design, IMappingAuthority authority,
        ITargetDocumentReader targets, IMappingResultReader results, ISourceSchemaReader schemas, CancellationToken ct,
        Guid? fileId = null)
    {
        var gate = await authority.CheckAsync(batch.Id, fileId, ct);
        if (!gate.Allowed || gate.Binding is not { } binding ||
            binding.TargetVersion != target.Version || binding.TargetFingerprint != target.DocumentFingerprint)
            return null;
        // An explicit confirmed Source identity is required. A file name is not a Source table binding.
        if (TargetSourceBinding.SelectForMapping(design, fileId) is not { } source) return null;
        if (!Guid.TryParseExact(source.FileId, "D", out var sourceFileId) ||
            !await db.BatchFiles.AsNoTracking().AnyAsync(f => f.BatchId == batch.Id && f.Id == sourceFileId, ct)) return null;
        var record = await db.MappingResultRecords.AsNoTracking().SingleOrDefaultAsync(r =>
            r.BatchId == batch.Id && r.ResultVersion == binding.ResultVersion, ct);
        if (record is null || record.ResultFingerprint != binding.ResultFingerprint ||
            record.TargetVersion != target.Version || record.TargetFingerprint != target.DocumentFingerprint ||
            record.StructureFingerprint != target.StructureFingerprint ||
            !record.ObjectKey.StartsWith(MappingResultRegistrar.KeyPrefix, StringComparison.Ordinal)) return null;

        using var verified = await WebResultVerifier.VerifyAsync(batch, active, record, results, targets, schemas, ct);
        if (verified.Failure != ResultFailure.None) return null;
        var envelope = verified.Envelope;
        var kind = envelope.GetProperty("kind").GetString();
        if (kind != MappingResultRegistrar.RuleKind && kind != MappingResultRegistrar.AiKind) return null;
        var pin = envelope.GetProperty("source");
        if (pin.GetProperty("file_id").GetString() != source.FileId ||
            pin.GetProperty("revision").GetString() != source.SchemaRevision) return null;
        var view = await BronzeSourceEndpoints.CurrentViewAsync(batch.Id, source.FileId, schemas, ct);
        if (view is null || view.State != SourceSchemaEvaluator.Ready || view.Revision != source.SchemaRevision ||
            view.SchemaId != pin.GetProperty("schema_id").GetString() ||
            view.SchemaHash != pin.GetProperty("schema_hash").GetString()) return null;
        // Old results cannot be assigned a profile hash retrospectively.
        if (!pin.TryGetProperty("type_profile_sha256", out var profile) || profile.ValueKind != JsonValueKind.String ||
            profile.GetString() is not { } profileHash || !IsTypeProfileHash(profileHash) ||
            profileHash != view.TypeProfileSha256) return null;
        if (!view.Columns.Any() || view.Columns.Any(c => c.Status != "inferred" ||
            string.IsNullOrWhiteSpace(c.Name) || string.IsNullOrWhiteSpace(c.SourceDataType))) return null;
        var bound = envelope.GetProperty("target_binding").EnumerateArray().Select(b =>
            (b.GetProperty("table_id").GetString()!, b.GetProperty("column_id").GetString()!)).ToArray();
        var expected = target.Columns.Select(c => (c.TableId, c.ColumnId)).ToHashSet();
        if (bound.Length != expected.Count || !expected.SetEquals(bound)) return null;
        var inventory = view.Columns.ToDictionary(c => $"column-{c.Position}", StringComparer.Ordinal);
        var physical = design.Tables.SelectMany(t => (t.Columns ?? []).Select(c => (t.TableId, Column: c)))
            .ToDictionary(c => (c.TableId, c.Column.ColumnId), c => c.Column);
        var destinations = target.Columns.ToDictionary(c => (c.TableId, c.ColumnId));
        var others = TargetEndpoints.OtherConfirmedRevisions(db, batch.Id, binding.TargetVersion);
        var ledger = await (from a in db.MappingApprovals.AsNoTracking()
                            join d in db.Decisions.AsNoTracking() on a.DecisionId equals d.Id
                            where a.BatchId == batch.Id && d.BatchId == batch.Id && !others.Contains(a.TargetVersion) &&
                                (fileId == null || (a.SourceSystemId == source.SystemId && a.SourceTableId == source.TableId &&
                                    a.TargetVersion == binding.TargetVersion && a.ResultVersion == binding.ResultVersion)) &&
                                d.Stage == DecisionEndpoints.StageMapping && d.RevertedByDecisionId == null
                            select new Stage12LedgerRow(a, d.Action)).ToListAsync(ct);
        if (ledger.Count != inventory.Count || !inventory.Keys.ToHashSet(StringComparer.Ordinal)
            .SetEquals(ledger.Select(l => l.Approval.SourceColumnId)) ||
            ledger.Any(l => l.Approval.SourceSystemId != source.SystemId || l.Approval.SourceTableId != source.TableId ||
                l.Approval.ResultVersion != binding.ResultVersion || l.Approval.ResultFingerprint != binding.ResultFingerprint ||
                l.Approval.TargetVersion != binding.TargetVersion || l.Approval.TargetFingerprint != binding.TargetFingerprint ||
                l.Action is not (MappingLedger.Approve or MappingLedger.Reject))) return null;

        var rules = new List<TargetMappingRule>();
        foreach (var item in ledger.Where(l => l.Action == MappingLedger.Approve)
                     .OrderBy(l => inventory[l.Approval.SourceColumnId].Position))
        {
            var a = item.Approval;
            if (a.Id == Guid.Empty || a.DecisionId == Guid.Empty || a.MappingType is null ||
                a.ProcessType is null || !MappingTypes.Contains(a.MappingType) || !ProcessTypes.Contains(a.ProcessType)) return null;
            var exclude = a.MappingType == "EXCLUDE";
            ConfirmedTargetColumn? dest = null;
            TargetDesignColumnSelection? designColumn = null;
            if (exclude)
            {
                if (a.ProcessType != "NONE" || a.TargetTableId is not null || a.TargetColumnId is not null) return null;
            }
            else
            {
                if (a.TargetTableId is null || a.TargetColumnId is null ||
                    !destinations.TryGetValue((a.TargetTableId, a.TargetColumnId), out dest) ||
                    !physical.TryGetValue((a.TargetTableId, a.TargetColumnId), out designColumn)) return null;
            }
            var src = inventory[a.SourceColumnId];
            if (fileId is not null && a.ProcessType == "COPY" && src.InferredType != "string") return null;
            // APPLY describes the reviewed mapping intent, not execution authority.
            // Source-free generation and CUSTOMER_MATCH require a separate confirmed policy.
            var action = exclude ? "EXCLUDE" : a.ProcessType is "CUSTOMER_MATCH" or "CONSTANT" or "GENERATE_ID" or "NONE" ? "HOLD" : "APPLY";
            rules.Add(new(a.Id, a.DecisionId, a.SourceSystemId, a.SourceTableId, a.SourceColumnId,
                source.SourceSystem, source.SourceTable, src.Name, src.SourceDataType,
                dest?.TableId, dest?.ColumnId, dest?.TableId, dest?.Name, designColumn?.DataType,
                a.MappingType, a.ProcessType, a.TransformationRule, a.CodeMappingRule, action));
        }
        if (fileId is not null)
        {
            var applied = rules.Where(r => r.MigrationAction == "APPLY").ToArray();
            if (ledger.Any(l => l.Action == MappingLedger.Reject) || rules.Any(r => r.MigrationAction == "HOLD") ||
                applied.Length != expected.Count ||
                !applied.Select(r => (r.TargetTableId!, r.TargetColumnId!)).ToHashSet().SetEquals(expected) ||
                applied.Any(r => !ColumnMappingDelivery.HasResolvedTransform(r))) return null;
        }
        var latest = await authority.CheckAsync(batch.Id, fileId, ct);
        if (!latest.Allowed || latest.Binding != binding) return null;
        return new(binding.ResultVersion, binding.ResultFingerprint,
            new(source.SystemId, source.TableId, source.FileId, source.SchemaRevision,
                view.SchemaId!, view.SchemaHash!, source.SourceSystem, source.SourceTable, profileHash),
            "reviewed_metadata_only", ledger.Count, ledger.Count(l => l.Action == MappingLedger.Reject),
            ledger.Select(l => l.Approval.DecisionId).OrderBy(id => id).ToArray(), rules);
    }
}
