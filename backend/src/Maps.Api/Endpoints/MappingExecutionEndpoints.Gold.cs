// 2026-11-28(Sat) [Gold must obtain SQL authorization for its exact candidate run] record the separate claim and outcome.
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;

namespace Maps.Api.Endpoints;

public static partial class MappingExecutionEndpoints
{
    public sealed record GoldClaim(Guid ClaimId, Guid MappingRunId, Dictionary<string, string>? Request);
    public sealed record GoldAuthorization(Guid DispatchId, Guid ClaimId, Guid MappingRunId, Dictionary<string, string>? Request);
    public sealed record GoldCompletion(Guid DispatchId, Guid ClaimId, Guid MappingRunId, string? Status, string? Code);

    static IResult GoldView(MappingExecutionRelease row, string? fabricStatus = null) => Results.Ok(new
    {
        releaseId = row.Id, fabricJobId = row.GoldFabricJobId, status = row.GoldStatus,
        code = row.GoldCode, completedAt = row.GoldCompletedAt, fabricStatus,
        retryAllowed = Active(row) && row.GoldStatus == "FAILED" && row.GoldCompletedAt is not null,
    });

    static async Task<IResult> CurrentGoldLoadAsync(Guid batchId, Guid releaseId, MapsDbContext db,
        IConfiguration settings, ExecutionReleaseStore store, IHttpClientFactory http, CancellationToken ct)
    {
        if (!Ready(settings, store)) return Unavailable("mapping_execution_configuration_required");
        var row = await store.FindAsync(batchId, releaseId, ct);
        if (row is null) return Results.NotFound();
        if (!await AllowsCustomerAsync(db, batchId, row.CustomerId, ct)) return Results.Forbid();
        if (row.GoldDispatchId is null) return Results.NoContent();
        if (row.GoldCompletedAt is not null || !Guid.TryParseExact(row.GoldFabricJobId, "D", out var jobId) ||
            FabricMappingJobs.Create(http, settings) is not { GoldConfigured: true } jobs)
            return GoldView(row);
        try
        {
            return GoldView(row, await jobs.ReadGoldStatusAsync(jobId, ct) ?? "Unavailable");
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            return GoldView(row, "Unavailable");
        }
    }

    public static bool GoldClaimMatches(MappingExecutionRelease row, Guid dispatchId, Guid claimId, Guid mappingRunId) =>
        dispatchId != Guid.Empty && claimId != Guid.Empty && mappingRunId != Guid.Empty &&
        row.GoldDispatchId == dispatchId && row.GoldClaimId == claimId && row.GoldMappingRunId == mappingRunId;

    static async Task<IResult> GoldClaimAsync(Guid batchId, Guid releaseId, MapsDbContext db, GoldClaim claim,
        IConfiguration settings, ExecutionReleaseStore store, CancellationToken ct)
    {
        var row = await ServiceRow(batchId, releaseId, db, settings, store, ct);
        if (row is null) return Results.NotFound();
        if (!Active(row) || !CandidateReady(row) || row.GoldStatus != "DISPATCH_RESERVED" ||
            row.GoldDispatchId is not { } dispatchId || row.GoldClaimId is not null || row.GoldCompletedAt is not null ||
            claim.ClaimId == Guid.Empty || claim.MappingRunId == Guid.Empty || row.GoldMappingRunId != claim.MappingRunId)
            return Conflict("gold_load_claim_denied");
        var input = await store.CurrentAsync(row, ct);
        if (input is null || !MatchesRequest(input.Request(releaseId), claim.Request)) return Conflict(Rejected);
        row.GoldClaimId = claim.ClaimId;
        row.GoldStatus = "RUNNING";
        return await store.SaveAsync(row, ct) ? Results.Ok(new
        {
            dispatchId, mappingRunId = claim.MappingRunId, request = input.Request(releaseId), row.CustomerId,
        }) : Busy();
    }

    static async Task<IResult> GoldAuthorizationAsync(Guid batchId, Guid releaseId, MapsDbContext db,
        GoldAuthorization query, IConfiguration settings, ExecutionReleaseStore store, CancellationToken ct)
    {
        var row = await ServiceRow(batchId, releaseId, db, settings, store, ct);
        if (row is null) return Results.NotFound();
        if (!Active(row) || !CandidateReady(row) || row.GoldStatus != "RUNNING" || row.GoldCompletedAt is not null ||
            !GoldClaimMatches(row, query.DispatchId, query.ClaimId, query.MappingRunId))
            return Conflict("gold_load_not_authorized");
        var input = await store.CurrentAsync(row, ct);
        if (input is null || !MatchesRequest(input.Request(releaseId), query.Request)) return Conflict(Rejected);
        return AuthorizationView(row, input.Delivery, query.ClaimId);
    }

    static async Task<IResult> GoldCompletionAsync(Guid batchId, Guid releaseId, MapsDbContext db, GoldCompletion result,
        IConfiguration settings, ExecutionReleaseStore store, CancellationToken ct)
    {
        var row = await ServiceRow(batchId, releaseId, db, settings, store, ct);
        if (row is null) return Results.NotFound();
        var transition = ApplyGoldCompletion(row, result, DateTime.UtcNow);
        if (transition == GoldCompletionTransition.Invalid) return Conflict("gold_load_completion_invalid");
        if (transition == GoldCompletionTransition.Conflict) return Busy();
        if (transition == GoldCompletionTransition.Unchanged) return Results.NoContent();
        // The completion evidence and lock release are persisted by one concurrency-checked save.
        return await store.SaveAsync(row, ct) ? Results.NoContent() : Busy();
    }

    public enum GoldCompletionTransition { Invalid, Conflict, Unchanged, Changed }

    static bool HasGoldCandidate(MappingExecutionRelease row) =>
        row.CompletedAt is not null &&
        row.ExecutionStatus is ("CANDIDATE_READY" or "CANDIDATE_READY_WITH_QUARANTINE");

    public static bool GoldCompletedSuccessfully(MappingExecutionRelease row) =>
        HasGoldCandidate(row) && row.GoldCompletedAt is not null && row.GoldCode is null &&
        row.GoldStatus is ("GOLD_LOADED" or "NOTHING_TO_LOAD") &&
        row.GoldDispatchId is { } dispatch && row.GoldClaimId is { } claim &&
        row.GoldMappingRunId is { } run && GoldClaimMatches(row, dispatch, claim, run);

    // Called only after the endpoint authenticates the Fabric service and locates the exact release.
    // Do not use the Fabric job status, candidate status or a failed completion to release a lock.
    public static GoldCompletionTransition ApplyGoldCompletion(MappingExecutionRelease row, GoldCompletion result, DateTime completedAt)
    {
        if (!GoldClaimMatches(row, result.DispatchId, result.ClaimId, result.MappingRunId) ||
            result.Status is not ("GOLD_LOADED" or "NOTHING_TO_LOAD" or "FAILED") ||
            (result.Status == "FAILED" ? result.Code is null || !CodePattern.IsMatch(result.Code) : result.Code is not null))
            return GoldCompletionTransition.Invalid;
        if (row.GoldCompletedAt is not null)
            return row.GoldStatus == result.Status && row.GoldCode == result.Code
                ? GoldCompletionTransition.Unchanged : GoldCompletionTransition.Conflict;
        if (row.GoldStatus != "RUNNING" || !HasGoldCandidate(row) ||
            row.BatchId == Guid.Empty || row.ActiveBatchId != row.BatchId)
            return GoldCompletionTransition.Invalid;
        row.GoldStatus = result.Status;
        row.GoldCode = result.Code;
        row.GoldCompletedAt = completedAt;
        if (GoldCompletedSuccessfully(row)) row.ActiveBatchId = null;
        return GoldCompletionTransition.Changed;
    }
}
