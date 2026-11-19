using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public static class MappingReadinessEndpoints
{
    internal const string Unknown = "unknown";
    internal const string Incomplete = "incomplete";
    internal const string Complete = "complete";
    internal record Check(string State, string Reason);
    internal record Readiness(Guid BatchId, Check Standardization, Check Dq)
    {
        public bool CanEnter => Standardization.State == Complete && Dq.State == Complete;
    }

    public static void MapMappingReadiness(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/batches/{batchId:guid}/ai-mapping-readiness", ReadAsync)
            .RequireAuthorization(Policies.AdminOrViewer);
    }

    static async Task<IResult> ReadAsync(Guid batchId, MapsDbContext db, IFabricGateway fabric,
        IBronzeReader bronze, IMetaReader meta, HttpResponse response, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(x => x.Id == batchId, ct);
        if (batch is null || batch.RejectedAt is not null || batch.FinishedAt is not null) return Results.NotFound();

        // DEV does not publish a standardization approval bound to the current source revision.
        var standardization = new Check(Unknown, "standardization_evidence_unavailable");
        if (batch.ReviewedAt is null || string.IsNullOrEmpty(batch.ProfilingRunId))
            return Results.Ok(new Readiness(batchId, standardization, new(Incomplete, "dq_not_started")));

        try
        {
            var run = await fabric.GetProfilingRunAsync(batch.ProfilingRunId, ct);
            if (run is null) return Results.Ok(new Readiness(batchId, standardization, new(Unknown, "dq_run_unavailable")));
            if (run.Status is "running" or "queued" or "failed" or "cancelled")
                return Results.Ok(new Readiness(batchId, standardization, new(Incomplete, "dq_not_completed")));
            if (run.Status != "succeeded" || run.StartedAt is null || run.EndedAt is null)
                return Results.Ok(new Readiness(batchId, standardization, new(Unknown, "dq_run_unavailable")));

            // Read the sources directly. The Results view can refresh SQL metadata and caches by batch.
            var sources = await bronze.GetTablesAsync(batchId, ct);
            var results = await meta.GetAsync(batchId, ct);
            var decisions = await db.Decisions.AsNoTracking()
                .Where(row => row.BatchId == batchId && row.Stage == "DQ 리뷰" &&
                    row.Action != "되돌림" && row.RevertedByDecisionId == null).ToListAsync(ct);
            var sameRun = await db.Batches.AsNoTracking().AnyAsync(row => row.Id == batchId &&
                row.ProfilingRunId == batch.ProfilingRunId && row.FabricRunId == batch.FabricRunId &&
                row.FinishedAt == null && row.RejectedAt == null, ct);
            return Results.Ok(new Readiness(batchId, standardization, sameRun
                ? EvaluateDq(run, sources, results, decisions) : new(Unknown, "batch_revision_changed")));
        }
        catch (Exception) when (!ct.IsCancellationRequested)
        {
            return Results.Ok(new Readiness(batchId, standardization, new(Unknown, "dq_lookup_failed")));
        }
    }

    internal static Check EvaluateDq(FabricRunInfo run, IReadOnlyList<BronzeTableInfo>? sources,
        MetaResults? results, IReadOnlyList<Decision> decisions)
    {
        if (sources is not { Count: > 0 } || results is null || run.StartedAt is null || run.EndedAt is null)
            return new(Unknown, "dq_evidence_unavailable");
        var ids = sources.Select(source => source.FileId).ToArray();
        if (ids.Any(string.IsNullOrWhiteSpace) || ids.Distinct().Count() != ids.Length)
            return new(Unknown, "dq_evidence_unavailable");

        foreach (var id in ids)
        {
            var latest = results.Runs.Where(row => row.FileId == id)
                .OrderByDescending(row => row.StartedAt).ThenByDescending(row => row.AttemptNo).FirstOrDefault();
            if (latest is null || latest.StartedAt is null || latest.StartedAt < run.StartedAt || latest.StartedAt > run.EndedAt)
                return new(Unknown, "dq_run_revision_unverified");
            if (latest.RunStatus is "failed" or "cancelled" || !string.IsNullOrEmpty(latest.ErrorCode) ||
                !string.IsNullOrEmpty(latest.FailedStage) || latest.CompletedAt is null)
                return new(Incomplete, "dq_not_completed");
            if (latest.RunStatus != "succeeded" || latest.CompletedAt < latest.StartedAt || latest.CompletedAt > run.EndedAt)
                return new(Unknown, "dq_run_revision_unverified");
            var decision = decisions.Where(row => row.Target == id && row.At >= latest.CompletedAt)
                .OrderByDescending(row => row.At).FirstOrDefault();
            if (decision?.Action != "Silver 반영")
                return new(Incomplete, "dq_review_not_completed");
        }
        // Timestamps and file IDs alone do not attest a schema or content fingerprint.
        return new(Unknown, "dq_source_revision_unverified");
    }
}
