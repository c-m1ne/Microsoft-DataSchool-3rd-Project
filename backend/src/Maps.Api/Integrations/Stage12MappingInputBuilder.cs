using System.Security.Cryptography;
using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Endpoints;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Integrations;

// This adapter accepts only server-resolved metadata. It is not a request DTO.
public sealed record Stage12SourceColumn(string SystemId, string TableId, string ColumnId,
    string SourceSystem, string SourceTable, string SourceColumn, string SourceDataType);
public sealed record Stage12PhysicalColumn(string TableId, string ColumnId, string TableName,
    string ColumnName, string DataType, string Key, string Nullable, string Description,
    string? ReferencedTableId = null, string? ReferencedColumnId = null);
public sealed record Stage12ConstantRule(string SystemId, string TableId, string TargetTableId,
    string TargetColumnId, JsonElement? Value);
public sealed record Stage12PhysicalSnapshot(string TargetVersion, string TargetFingerprint,
    Guid TargetDecisionId, IReadOnlyList<Stage12PhysicalColumn> Columns,
    IReadOnlyList<string> TableOrder, IReadOnlyList<Stage12ConstantRule> Constants);
public sealed record Stage12LedgerRow(MappingApproval Approval, string Action);

/// <summary>
/// Projects the current DEV approval ledger and confirmed Target into the AI
/// prepare_mapping_export keyword contract. This is a read-only preparation
/// adapter, not a download endpoint, an executable release or a storage writer.
/// </summary>
public static class Stage12MappingInputBuilder
{
    static void Require(bool condition, string reason)
    {
        if (!condition) throw new InvalidOperationException(reason);
    }

    static bool Present(string? value) => !string.IsNullOrWhiteSpace(value) && !value.Any(char.IsControl);

    /// <summary>
    /// Called by a trusted server-side orchestrator after resolving a complete
    /// pinned Source inventory and a separately persisted physical review.
    /// Both inputs must be authenticated by that orchestrator, not supplied by
    /// a browser. The current authority supplies one result binding; mixed
    /// result revisions are rejected until a multi-result authority is agreed.
    /// </summary>
    public static async Task<Dictionary<string, object?>> ReadAsync(Guid batchId, MapsDbContext db,
        IMappingAuthority authority, ITargetDocumentReader targets, IMappingResultReader results,
        ISourceSchemaReader schemaReader, IReadOnlyList<Stage12SourceColumn> sources,
        Stage12PhysicalSnapshot physical, IReadOnlyDictionary<string, object?> manifest,
        int mappingVersion, string? idGenerationStrategy, CancellationToken ct)
    {
        var gate = await authority.CheckAsync(batchId, ct);
        Require(gate.Allowed && gate.Binding is not null, "stage12_mapping_authority_unavailable");
        var binding = gate.Binding!;
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(
            b => b.Id == batchId && b.FinishedAt == null && b.RejectedAt == null, ct);
        Require(batch is not null, "stage12_batch_not_open");
        var active = await TargetEndpoints.ActiveAsync(db, batchId, ct);
        Require(active is not null, "stage12_target_not_confirmed");
        var target = await ConfirmedTargetReader.ReadAsync(batch!, active!, targets, ct);
        Require(target is not null, "stage12_target_document_unverified");
        var record = await db.MappingResultRecords.AsNoTracking().SingleOrDefaultAsync(
            r => r.BatchId == batchId && r.ResultVersion == binding.ResultVersion, ct);
        Require(record is not null && record.ResultFingerprint == binding.ResultFingerprint &&
            record.TargetVersion == binding.TargetVersion && record.TargetFingerprint == binding.TargetFingerprint &&
            record.StructureFingerprint == target!.StructureFingerprint, "stage12_result_binding_mismatch");
        using var verified = record!.ObjectKey.StartsWith(MappingResultRegistrar.KeyPrefix, StringComparison.Ordinal)
            ? await WebResultVerifier.VerifyAsync(batch!, active!, record, results, targets, schemaReader, ct)
            : await MappingResultVerifier.VerifyAsync(batch!, active!, record.PipelineBatchId,
                record.RequestId, record.ResultFingerprint, results, targets, ct);
        Require(verified.Failure == ResultFailure.None && verified.ResultFingerprint == binding.ResultFingerprint &&
            verified.TargetFingerprint == binding.TargetFingerprint, "stage12_result_unverified");

        var ledger = await (from a in db.MappingApprovals.AsNoTracking()
                            join d in db.Decisions.AsNoTracking() on a.DecisionId equals d.Id
                            where a.BatchId == batchId && d.BatchId == batchId &&
                                d.Stage == DecisionEndpoints.StageMapping && d.RevertedByDecisionId == null
                            select new Stage12LedgerRow(a, d.Action)).ToListAsync(ct);
        var output = Build(batchId, active!.Id, target!, binding, sources, physical, ledger,
            manifest, mappingVersion, idGenerationStrategy);
        // A concurrent confirmation/approval change must not be treated as a release.
        // The caller still needs a transactional approval snapshot and release gate.
        var current = await authority.CheckAsync(batchId, ct);
        Require(current.Allowed && current.Binding == binding, "stage12_authority_changed");
        return output;
    }

    public static Dictionary<string, object?> Build(Guid batchId, Guid targetDecisionId,
        ConfirmedTarget target, MappingBinding binding, IReadOnlyList<Stage12SourceColumn> sources,
        Stage12PhysicalSnapshot physical, IReadOnlyList<Stage12LedgerRow> ledger,
        IReadOnlyDictionary<string, object?> manifest, int mappingVersion, string? idGenerationStrategy)
    {
        Require(batchId != Guid.Empty && targetDecisionId != Guid.Empty && mappingVersion > 0,
            "stage12_invalid_identity");
        Require(Present(binding.ResultVersion) && Present(binding.ResultFingerprint) &&
            Present(target.Version) && Present(target.DocumentFingerprint) &&
            target.Version == binding.TargetVersion && target.DocumentFingerprint == binding.TargetFingerprint &&
            physical.TargetVersion == target.Version && physical.TargetFingerprint == target.DocumentFingerprint &&
            physical.TargetDecisionId == targetDecisionId, "stage12_stale_physical_review");

        var expected = target.Columns.Select(c => (c.TableId, c.ColumnId)).ToHashSet();
        var model = physical.Columns.ToDictionary(c => (c.TableId, c.ColumnId));
        Require(expected.Count > 0 && expected.Count == target.Columns.Count && expected.SetEquals(model.Keys),
            "stage12_physical_review_incomplete");
        Require(model.Values.All(c => Present(c.TableName) && Present(c.ColumnName) &&
            Present(c.DataType) && c.Nullable is "Y" or "N" && c.Description is not null &&
            c.Key is "" or "PK" or "FK" or "PK,FK"), "stage12_invalid_physical_column");
        var tableNames = new Dictionary<string, string>(StringComparer.Ordinal);
        var usedNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var group in model.Values.GroupBy(c => c.TableId))
        {
            var names = group.Select(c => c.TableName).Distinct(StringComparer.Ordinal).ToArray();
            Require(names.Length == 1 && usedNames.Add(names[0]), "stage12_ambiguous_physical_table");
            tableNames.Add(group.Key, names[0]);
            Require(group.Select(c => c.ColumnName).Distinct(StringComparer.OrdinalIgnoreCase).Count() == group.Count(),
                "stage12_duplicate_physical_column");
            var pk = group.Where(c => c.Key is "PK" or "PK,FK").ToArray();
            Require(pk.Length == 1 && pk[0].Nullable == "N", "stage12_single_nonnullable_pk_required");
        }

        Require(physical.TableOrder.Count == tableNames.Count &&
            physical.TableOrder.ToHashSet(StringComparer.Ordinal).SetEquals(tableNames.Keys),
            "stage12_invalid_target_order");
        var order = physical.TableOrder.Select((id, index) => (id, index))
            .ToDictionary(x => x.id, x => x.index + 1);
        foreach (var c in model.Values.Where(c => c.Key is "FK" or "PK,FK"))
        {
            Require(c.ReferencedTableId is not null && c.ReferencedColumnId is not null &&
                model.TryGetValue((c.ReferencedTableId, c.ReferencedColumnId), out var parent) &&
                parent.Key is "PK" or "PK,FK" && order[parent.TableId] < order[c.TableId],
                "stage12_invalid_foreign_key_order");
        }

        Require(sources.Count > 0 && sources.All(s => Present(s.SystemId) && Present(s.TableId) &&
            Present(s.ColumnId) && Present(s.SourceSystem) && Present(s.SourceTable) &&
            Present(s.SourceColumn) && Present(s.SourceDataType)), "stage12_source_inventory_missing");
        var sourceIndex = sources.ToDictionary(s => (s.SystemId, s.TableId, s.ColumnId));
        Require(sources.Select(s => (s.SourceSystem, s.SourceTable, s.SourceColumn)).Distinct().Count() == sources.Count,
            "stage12_ambiguous_source_identity");
        var sourceTables = new Dictionary<(string, string), Stage12SourceColumn>();
        foreach (var s in sources)
        {
            var key = (s.SystemId, s.TableId);
            if (sourceTables.TryGetValue(key, out var prior))
                Require(prior.SourceSystem == s.SourceSystem && prior.SourceTable == s.SourceTable,
                    "stage12_ambiguous_source_table");
            else sourceTables.Add(key, s);
        }

        var decisions = new Dictionary<(string, string, string), Stage12LedgerRow>();
        foreach (var row in ledger)
        {
            var a = row.Approval;
            var key = (a.SourceSystemId, a.SourceTableId, a.SourceColumnId);
            Require(a.BatchId == batchId && a.Id != Guid.Empty && a.DecisionId != Guid.Empty &&
                a.ResultVersion == binding.ResultVersion && a.ResultFingerprint == binding.ResultFingerprint &&
                a.TargetVersion == binding.TargetVersion && a.TargetFingerprint == binding.TargetFingerprint,
                "stage12_stale_mapping_approval");
            Require(sourceIndex.ContainsKey(key) && decisions.TryAdd(key, row),
                "stage12_unknown_or_duplicate_mapping_approval");
            Require(row.Action is MappingLedger.Approve or MappingLedger.Reject, "stage12_unknown_ledger_action");
        }

        var reviewed = new List<Dictionary<string, object?>>();
        foreach (var s in sources)
        {
            var key = (s.SystemId, s.TableId, s.ColumnId);
            decisions.TryGetValue(key, out var entry);
            var a = entry?.Approval;
            var approved = entry?.Action == MappingLedger.Approve;
            var action = "HOLD";
            var mappingType = "UNRESOLVED";
            var processType = "NONE";
            Stage12PhysicalColumn? dest = null;
            if (approved)
            {
                Require(Present(a!.MappingType) && Present(a.ProcessType), "stage12_approved_rule_incomplete");
                mappingType = a.MappingType!;
                processType = a.ProcessType!;
                if (mappingType == "EXCLUDE")
                {
                    Require(processType == "NONE", "stage12_invalid_exclusion");
                    action = "EXCLUDE";
                }
                else
                {
                    Require(a.TargetTableId is not null && a.TargetColumnId is not null &&
                        model.ContainsKey((a.TargetTableId, a.TargetColumnId)), "stage12_approved_target_missing");
                    dest = model[(a.TargetTableId!, a.TargetColumnId!)];
                    action = "APPLY";
                    // Preserve the existing reviewed rule as input to the AI exporter.
                    // The exporter omits CUSTOMER_MATCH and blocks incomplete coverage.
                }
            }
            var mappingId = a is null
                ? "hold-" + Convert.ToHexStringLower(SHA256.HashData(
                    JsonSerializer.SerializeToUtf8Bytes(new[] { batchId.ToString("D"), s.SystemId, s.TableId, s.ColumnId })))[..32]
                : "map-" + a.Id.ToString("N");
            var row = Source(s);
            row["mapping_id"] = mappingId;
            row["mapping_version"] = mappingVersion;
            row["target_table"] = dest?.TableName;
            row["target_column"] = dest?.ColumnName;
            row["target_datatype"] = dest?.DataType;
            row["mapping_type"] = mappingType;
            row["process_type"] = processType;
            row["transformation_rule"] = approved ? a!.TransformationRule : null;
            row["code_mapping_rule"] = approved ? a!.CodeMappingRule : null;
            row["migration_action"] = action;
            row["target_load_order"] = dest is null ? null : order[dest.TableId];
            row["approval_decision_id"] = approved ? a!.DecisionId.ToString("D") : null;
            reviewed.Add(row);
        }

        var generation = new List<Dictionary<string, object?>>();
        var generationKeys = new HashSet<(string, string, string, string)>();
        foreach (var c in physical.Constants)
        {
            Require(sourceTables.ContainsKey((c.SystemId, c.TableId)) &&
                model.ContainsKey((c.TargetTableId, c.TargetColumnId)) &&
                generationKeys.Add((c.SystemId, c.TableId, c.TargetTableId, c.TargetColumnId)),
                "stage12_invalid_constant_binding");
            var s = sourceTables[(c.SystemId, c.TableId)];
            var dest = model[(c.TargetTableId, c.TargetColumnId)];
            Require(dest.Key == "", "stage12_constant_cannot_populate_key");
            Require(!c.Value.HasValue || c.Value.Value.ValueKind is JsonValueKind.Null or JsonValueKind.String
                or JsonValueKind.Number or JsonValueKind.True or JsonValueKind.False, "stage12_constant_must_be_scalar");
            generation.Add(new()
            {
                ["source_system"] = s.SourceSystem, ["source_table"] = s.SourceTable,
                ["target_table"] = dest.TableName, ["target_column"] = dest.ColumnName,
                ["process_type"] = "CONSTANT", ["constant_value"] = c.Value,
                ["approval_decision_id"] = targetDecisionId.ToString("D"),
            });
        }

        // Never fabricate Silver, DQ, mapping-plan or approval-snapshot references.
        var refs = manifest.ToDictionary(kv => kv.Key, kv => kv.Value);
        if (refs.TryGetValue("target_model", out var suppliedTarget))
        {
            var element = JsonSerializer.SerializeToElement(suppliedTarget);
            Require(element.ValueKind == JsonValueKind.Object &&
                element.TryGetProperty("target_model_revision", out var revision) &&
                revision.ValueKind == JsonValueKind.String && revision.GetString() == target.Version &&
                element.TryGetProperty("target_model_hash", out var fingerprint) &&
                fingerprint.ValueKind == JsonValueKind.String && fingerprint.GetString() == target.DocumentFingerprint,
                "stage12_manifest_target_mismatch");
        }
        else refs["target_model"] = new { target_model_revision = target.Version, target_model_hash = target.DocumentFingerprint };
        refs["result_version"] = binding.ResultVersion;
        refs["result_fingerprint"] = binding.ResultFingerprint;
        refs["target_structure_fingerprint"] = target.StructureFingerprint;
        return new()
        {
            ["source_columns"] = sources.Select(Source).ToArray(),
            ["physical_target_rows"] = physical.Columns.Select(c => Physical(c, model)).ToArray(),
            ["reviewed_mapping_rows"] = reviewed,
            ["generation_rules"] = generation,
            ["execution_order"] = physical.TableOrder.Select(id => tableNames[id]).ToArray(),
            ["manifest"] = refs, ["mapping_version"] = mappingVersion,
            ["target_approval_decision_id"] = targetDecisionId.ToString("D"),
            ["id_generation_strategy"] = idGenerationStrategy,
        };
    }

    static Dictionary<string, object?> Source(Stage12SourceColumn s) => new()
    {
        ["source_system"] = s.SourceSystem, ["source_table"] = s.SourceTable,
        ["source_column"] = s.SourceColumn, ["source_data_type"] = s.SourceDataType,
    };

    static Dictionary<string, object?> Physical(Stage12PhysicalColumn c,
        IReadOnlyDictionary<(string, string), Stage12PhysicalColumn> model)
    {
        var row = new Dictionary<string, object?>
        {
            ["TABLE_ID"] = c.TableId, ["COLUMN_ID"] = c.ColumnId,
            ["TABLE_NAME"] = c.TableName, ["COLUMN_NAME"] = c.ColumnName,
            ["DATA_TYPE"] = c.DataType, ["KEY"] = c.Key, ["NULLABLE"] = c.Nullable,
            ["DESCRIPTION"] = c.Description,
        };
        if (c.Key is "FK" or "PK,FK")
        {
            var parent = model[(c.ReferencedTableId!, c.ReferencedColumnId!)];
            row["REFERENCED_TABLE"] = parent.TableName;
            row["REFERENCED_COLUMN"] = parent.ColumnName;
        }
        return row;
    }
}
