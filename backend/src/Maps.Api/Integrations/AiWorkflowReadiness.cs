using System.Text.Json;
using System.Text.RegularExpressions;

namespace Maps.Api.Integrations;

public record AiExpectedSchema(string SourceId, string SchemaId, string SnapshotFingerprint);
public record AiObservedSchema(string SourceId, string SchemaId, string SnapshotFingerprint,
    string SourceBatchId, string Status);
public record AiTargetColumn(string ColumnId, string PhysicalName, string PhysicalType,
    string? LogicalName = null, string? Definition = null);
public record AiTargetDesign(string TargetId, string Version, string PhysicalName, string Status,
    string SourceSetFingerprint, AiTargetColumn[] Columns, string? LogicalName = null);
public record AiWorkflowState(Guid BatchId, Guid CompanyId, string SourceBatchId,
    string SchemaManifestVersion, AiExpectedSchema[] ExpectedSchemas,
    AiObservedSchema[] ObservedSchemas, string DqStatus, string? DqSourceSetFingerprint,
    AiTargetDesign[] Targets, string? CompletedTargetSetFingerprint);
public record AiTargetReadiness(string TargetId, bool MappingChecksSatisfied, string[] Blockers);
public record AiWorkflowReadiness(string SchemaVersion, Guid BatchId, string Mode,
    string? SourceSetFingerprint, int ExpectedSchemaCount, int CompletedSchemaCount,
    bool StandardizationChecksSatisfied, bool DqChecksSatisfied,
    bool TargetDesignChecksSatisfied, bool MappingChecksSatisfied,
    string? TargetSetFingerprint, string? SelectedTargetId,
    AiTargetReadiness[] Targets, string[] Blockers,
    bool RemoteStateVerified = false, bool ExecutionAllowed = false)
{
    public static AiWorkflowReadiness Unconfigured(Guid batchId) => new(
        "maps-ai-workflow-readiness-1", batchId, "unconfigured", null, 0, 0,
        false, false, false, false, null, null, [], ["workflow_state_not_connected"]);
}

public static class AiWorkflowChecks
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    static string Hash(object value) => AiPreviewValidator.Digest(JsonSerializer.SerializeToElement(value, Json));
    static bool Name(string value) => Regex.IsMatch(value, "^[A-Z][A-Z0-9_]{0,59}$");
    static bool Type(string value)
    {
        var type = value.Trim().ToUpperInvariant();
        if (Regex.IsMatch(type, "^(?:(?:VAR)?CHAR\\([1-9][0-9]{0,4}\\)|DATE|DATETIME|INTEGER|BIGINT|BOOLEAN)$"))
            return true;
        var match = Regex.Match(type, "^(?:NUMBER|NUMERIC|DECIMAL)\\(([1-9][0-9]{0,2})(?:,([0-9]{1,2}))?\\)$");
        return match.Success && int.Parse(match.Groups[1].Value) <= 38 &&
            (!match.Groups[2].Success || int.Parse(match.Groups[2].Value) <= int.Parse(match.Groups[1].Value));
    }

    public static string SourceFingerprint(AiWorkflowState state) => Hash(new {
        state.SourceBatchId, state.SchemaManifestVersion,
        schemas = state.ExpectedSchemas.OrderBy(s => s.SourceId, StringComparer.Ordinal).ToArray(),
    });

    public static string TargetFingerprint(AiWorkflowState state) => TargetFingerprint(SourceFingerprint(state), state.Targets);

    public static string TargetFingerprint(string sourceSetFingerprint, AiTargetDesign[] targets) => Hash(new {
        sourceSetFingerprint,
        targets = targets.OrderBy(t => t.TargetId, StringComparer.Ordinal).ToArray(),
    });

    public static AiWorkflowReadiness Evaluate(AiWorkflowState state, string? selectedTargetId = null)
    {
        AiPreviewValidator.Identifier(state.SourceBatchId);
        AiPreviewValidator.Identifier(state.SchemaManifestVersion);
        AiPreviewValidator.Check(state.ExpectedSchemas.Length <= 10000 && state.ObservedSchemas.Length <= 10000 &&
            state.Targets.Length <= 1000, "Workflow state too large");
        if (selectedTargetId is not null) AiPreviewValidator.Identifier(selectedTargetId);
        var expected = new Dictionary<string, AiExpectedSchema>(StringComparer.Ordinal);
        foreach (var item in state.ExpectedSchemas)
        {
            AiPreviewValidator.Identifier(item.SourceId);
            AiPreviewValidator.Identifier(item.SchemaId);
            AiPreviewValidator.Fingerprint(item.SnapshotFingerprint);
            AiPreviewValidator.Check(expected.TryAdd(item.SourceId, item), "Ambiguous expected Source schema");
        }
        var blockers = new HashSet<string>(StringComparer.Ordinal);
        if (expected.Count == 0) blockers.Add("expected_schema_manifest_missing");
        var observed = new HashSet<string>(StringComparer.Ordinal);
        var complete = 0;
        foreach (var item in state.ObservedSchemas)
        {
            AiPreviewValidator.Identifier(item.SourceId);
            AiPreviewValidator.Identifier(item.SchemaId);
            AiPreviewValidator.Identifier(item.SourceBatchId);
            AiPreviewValidator.Fingerprint(item.SnapshotFingerprint);
            AiPreviewValidator.Check(observed.Add(item.SourceId), "Ambiguous observed Source schema");
            AiPreviewValidator.Check(item.Status is "complete" or "pending" or "failed", "Invalid schema delivery status");
            if (!expected.TryGetValue(item.SourceId, out var pinned)) blockers.Add("unexpected_source_schema");
            else if (item.SourceBatchId != state.SourceBatchId) blockers.Add("schema_batch_mismatch");
            else if (item.SchemaId != pinned.SchemaId || item.SnapshotFingerprint != pinned.SnapshotFingerprint)
                blockers.Add("schema_snapshot_changed");
            else if (item.Status != "complete") blockers.Add("schema_delivery_incomplete");
            else complete++;
        }
        if (!observed.SetEquals(expected.Keys)) blockers.Add("schema_delivery_coverage_mismatch");
        var bronzeReady = expected.Count > 0 && complete == expected.Count && blockers.Count == 0;
        var sourceFingerprint = SourceFingerprint(state);
        AiPreviewValidator.Check(state.DqStatus is "unknown" or "pending" or "passed" or "failed", "Invalid DQ status");
        if (state.DqSourceSetFingerprint is not null) AiPreviewValidator.Fingerprint(state.DqSourceSetFingerprint);
        var dqReady = bronzeReady && state.DqStatus == "passed" && state.DqSourceSetFingerprint == sourceFingerprint;
        if (!dqReady) blockers.Add("dq_not_passed_for_current_source_set");

        var targetIds = new HashSet<string>(StringComparer.Ordinal);
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var designChecks = new Dictionary<string, string[]>(StringComparer.Ordinal);
        foreach (var target in state.Targets)
        {
            AiPreviewValidator.Identifier(target.TargetId);
            AiPreviewValidator.Identifier(target.Version);
            AiPreviewValidator.Fingerprint(target.SourceSetFingerprint);
            AiPreviewValidator.Check(targetIds.Add(target.TargetId), "Ambiguous Target identity");
            var reasons = new HashSet<string>(StringComparer.Ordinal);
            if (!Name(target.PhysicalName) || !names.Add(target.PhysicalName)) reasons.Add("target_name_invalid_or_duplicated");
            if (target.Status != "saved") reasons.Add("target_design_not_saved");
            if (target.SourceSetFingerprint != sourceFingerprint) reasons.Add("target_source_snapshot_changed");
            AiPreviewValidator.Check(target.Columns.Length <= 10000, "Target design too large");
            if (target.Columns.Length == 0) reasons.Add("target_columns_missing");
            var columnIds = new HashSet<string>(StringComparer.Ordinal);
            var columnNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var column in target.Columns)
            {
                AiPreviewValidator.Identifier(column.ColumnId);
                if (!columnIds.Add(column.ColumnId) || !Name(column.PhysicalName) ||
                    !columnNames.Add(column.PhysicalName) || !Type(column.PhysicalType))
                    reasons.Add("target_column_invalid_or_duplicated");
            }
            designChecks[target.TargetId] = reasons.Order(StringComparer.Ordinal).ToArray();
        }
        var targetFingerprint = TargetFingerprint(state);
        if (state.CompletedTargetSetFingerprint is not null) AiPreviewValidator.Fingerprint(state.CompletedTargetSetFingerprint);
        var designsReady = state.Targets.Length > 0 && designChecks.Values.All(r => r.Length == 0) &&
            state.CompletedTargetSetFingerprint == targetFingerprint;
        if (!designsReady) blockers.Add("target_design_batch_not_complete_for_current_revision");
        if (selectedTargetId is not null && !targetIds.Contains(selectedTargetId)) throw new AiWorkflowTargetMissingException();
        var rows = state.Targets.Select(target => {
            var reasons = blockers.Concat(designChecks[target.TargetId]).Distinct().Order(StringComparer.Ordinal).ToArray();
            return new AiTargetReadiness(target.TargetId, bronzeReady && dqReady && designsReady && reasons.Length == 0, reasons);
        }).ToArray();
        var mappingReady = bronzeReady && dqReady && designsReady &&
            (selectedTargetId is null ? rows.Length > 0 && rows.All(r => r.MappingChecksSatisfied) :
             rows.Single(r => r.TargetId == selectedTargetId).MappingChecksSatisfied);
        return new("maps-ai-workflow-readiness-1", state.BatchId, "consistency_preview",
            sourceFingerprint, expected.Count, complete, bronzeReady, dqReady, designsReady,
            mappingReady, targetFingerprint, selectedTargetId, rows, blockers.Order(StringComparer.Ordinal).ToArray());
    }
}

public interface IAiWorkflowStateProvider
{
    // Only a server-controlled adapter may supply a snapshot. Never bind browser
    // completion flags to this interface or treat this local check as authority.
    Task<AiWorkflowState?> ReadAsync(Guid batchId, Guid companyId, CancellationToken ct);
}

public sealed class UnconfiguredAiWorkflowStateProvider : IAiWorkflowStateProvider
{
    public Task<AiWorkflowState?> ReadAsync(Guid batchId, Guid companyId, CancellationToken ct) =>
        Task.FromResult<AiWorkflowState?>(null);
}

public sealed class AiWorkflowReadinessService(IAiWorkflowStateProvider provider, IAiTargetDesignStore? designs = null)
{
    public async Task<AiWorkflowReadiness> ReadAsync(Guid batchId, Guid companyId, string? targetId, CancellationToken ct)
    {
        var state = await provider.ReadAsync(batchId, companyId, ct);
        if (state is null) return AiWorkflowReadiness.Unconfigured(batchId);
        AiPreviewValidator.Check(state.BatchId == batchId && state.CompanyId == companyId,
            "Workflow snapshot scope mismatch");
        if (designs?.Configured is true)
        {
            var saved = await designs.ReadAsync(batchId, companyId, ct);
            state = state with { Targets = saved?.Targets ?? [],
                CompletedTargetSetFingerprint = saved?.CompletedTargetSetFingerprint };
        }
        return AiWorkflowChecks.Evaluate(state, targetId);
    }
}

public sealed class AiWorkflowTargetMissingException : Exception;
