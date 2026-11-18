using System.Text.Json;

namespace Maps.Api.Integrations;

public record AiSaveTargetRequest(string RequestId, string? ExpectedRevision, string SourceSetFingerprint,
    string TargetId, string PhysicalName, AiTargetColumn[] Columns, string? LogicalName = null);
public record AiCompleteTargetsRequest(string RequestId, string? ExpectedRevision,
    string SourceSetFingerprint, string TargetSetFingerprint);
public record AiTargetDesignResponse(string SchemaVersion, string? Revision, string? SourceSetFingerprint,
    AiTargetDesign[] Targets, string? TargetSetFingerprint, string? CompletedTargetSetFingerprint, bool Reused,
    bool ApprovalEligible = false, bool ExecutionAllowed = false);

public sealed class AiTargetDesignService(IAiWorkflowStateProvider provider, IAiTargetDesignStore store)
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    static string Hash(object value) => AiPreviewValidator.Digest(JsonSerializer.SerializeToElement(value, Json));
    static AiTargetDesignResponse Response(AiDesignJournal? snapshot, bool reused = false) => new(
        "maps-target-designs-1", snapshot?.Revision, snapshot?.SourceSetFingerprint,
        snapshot?.Targets ?? [], snapshot is null ? null : AiWorkflowChecks.TargetFingerprint(
            snapshot.SourceSetFingerprint, snapshot.Targets), snapshot?.CompletedTargetSetFingerprint, reused);

    async Task<AiWorkflowState> SourceAsync(Guid batchId, Guid companyId, string fingerprint, CancellationToken ct)
    {
        if (!store.Configured) throw new AiDesignNotConfiguredException();
        var state = await provider.ReadAsync(batchId, companyId, ct) ?? throw new AiDesignNotConfiguredException();
        AiPreviewValidator.Check(state.BatchId == batchId && state.CompanyId == companyId, "Design Source scope mismatch");
        var checks = AiWorkflowChecks.Evaluate(state);
        if (!checks.StandardizationChecksSatisfied || checks.SourceSetFingerprint != fingerprint)
            throw new AiDesignConflictException();
        return state;
    }

    public async Task<AiTargetDesignResponse> ReadAsync(Guid batchId, Guid companyId, CancellationToken ct)
    {
        if (!store.Configured) throw new AiDesignNotConfiguredException();
        return Response(await store.ReadAsync(batchId, companyId, ct));
    }

    public async Task<AiTargetDesignResponse> SaveAsync(Guid batchId, Guid companyId, AiSaveTargetRequest request, CancellationToken ct)
    {
        AiPreviewValidator.Identifier(request.RequestId);
        AiPreviewValidator.Identifier(request.TargetId);
        AiPreviewValidator.Fingerprint(request.SourceSetFingerprint);
        if (request.ExpectedRevision is not null) AiPreviewValidator.Fingerprint(request.ExpectedRevision);
        AiPreviewValidator.Check(request.LogicalName is null || request.LogicalName.Length <= 256,
            "Oversized Target logical name");
        AiPreviewValidator.Check(request.Columns is not null && request.Columns.All(c =>
            c.LogicalName is null || c.LogicalName.Length <= 256) && request.Columns.All(c =>
            c.Definition is null || c.Definition.Length <= 8192), "Oversized Target description");
        var source = await SourceAsync(batchId, companyId, request.SourceSetFingerprint, ct);
        var requestHash = Hash(new { action = "save", request });
        var target = new AiTargetDesign(request.TargetId, "design-" + requestHash[..32], request.PhysicalName,
            "saved", request.SourceSetFingerprint, request.Columns!, request.LogicalName);
        var one = source with { Targets = [target] };
        one = one with { CompletedTargetSetFingerprint = AiWorkflowChecks.TargetFingerprint(one) };
        AiPreviewValidator.Check(AiWorkflowChecks.Evaluate(one).TargetDesignChecksSatisfied, "Invalid Target design");
        var written = await store.AppendAsync(batchId, companyId, request.RequestId, requestHash,
            request.ExpectedRevision, previous => {
                var targets = (previous?.Targets ?? []).Where(t => t.TargetId != request.TargetId).Append(target)
                    .OrderBy(t => t.TargetId, StringComparer.Ordinal).ToArray();
                AiPreviewValidator.Check(targets.Select(t => t.PhysicalName).Distinct(StringComparer.OrdinalIgnoreCase)
                    .Count() == targets.Length, "Duplicate Target physical name");
                return new(batchId, companyId, (previous?.Sequence ?? 0) + 1, previous?.Revision,
                    request.RequestId, requestHash, request.SourceSetFingerprint, targets, null);
            }, ct);
        return Response(written.Snapshot, written.Reused);
    }

    public async Task<AiTargetDesignResponse> CompleteAsync(Guid batchId, Guid companyId, AiCompleteTargetsRequest request, CancellationToken ct)
    {
        AiPreviewValidator.Identifier(request.RequestId);
        AiPreviewValidator.Fingerprint(request.SourceSetFingerprint);
        AiPreviewValidator.Fingerprint(request.TargetSetFingerprint);
        if (request.ExpectedRevision is not null) AiPreviewValidator.Fingerprint(request.ExpectedRevision);
        var source = await SourceAsync(batchId, companyId, request.SourceSetFingerprint, ct);
        var requestHash = Hash(new { action = "complete", request });
        var written = await store.AppendAsync(batchId, companyId, request.RequestId, requestHash,
            request.ExpectedRevision, previous => {
                var candidate = source with { Targets = previous?.Targets ?? [],
                    CompletedTargetSetFingerprint = request.TargetSetFingerprint };
                if (!AiWorkflowChecks.Evaluate(candidate).TargetDesignChecksSatisfied) throw new AiDesignConflictException();
                return new(batchId, companyId, (previous?.Sequence ?? 0) + 1, previous?.Revision,
                    request.RequestId, requestHash, request.SourceSetFingerprint, candidate.Targets, request.TargetSetFingerprint);
            }, ct);
        return Response(written.Snapshot, written.Reused);
    }
}
