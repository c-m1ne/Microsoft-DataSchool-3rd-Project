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
        IBronzeReader bronze, IMetaReader meta, ISilverLoadReader silver, HttpResponse response, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(x => x.Id == batchId, ct);
        if (batch is null || batch.RejectedAt is not null || batch.FinishedAt is not null) return Results.NotFound();

        // 2026-11-23(월) [타겟 확정이 표준화 검토 완료를 함께 뜻해서(유리님 Q3, docs/api/target-confirm.md 3장)] 되돌리지 않은 확정 기록이 있으면 표준화를 완료로 판단하도록 수정
        var targetConfirmed = await db.Decisions.AsNoTracking().AnyAsync(row => row.BatchId == batchId &&
            row.Stage == TargetEndpoints.StageTarget && row.Action == TargetEndpoints.Confirm && row.RevertedByDecisionId == null, ct);
        var standardization = targetConfirmed ? new Check(Complete, "target_confirmed") : new Check(Incomplete, "target_not_confirmed");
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
            var silverRows = await silver.GetAsync(batchId, ct);
            var decisions = await db.Decisions.AsNoTracking()
                .Where(row => row.BatchId == batchId && row.Stage == "DQ 리뷰" &&
                    row.Action != "되돌림" && row.RevertedByDecisionId == null).ToListAsync(ct);
            var sameRun = await db.Batches.AsNoTracking().AnyAsync(row => row.Id == batchId &&
                row.ProfilingRunId == batch.ProfilingRunId && row.FabricRunId == batch.FabricRunId &&
                row.FinishedAt == null && row.RejectedAt == null, ct);
            return Results.Ok(new Readiness(batchId, standardization, sameRun
                ? EvaluateDq(run, sources, results, decisions, silverRows, batchId) : new(Unknown, "batch_revision_changed")));
        }
        catch (Exception) when (!ct.IsCancellationRequested)
        {
            return Results.Ok(new Readiness(batchId, standardization, new(Unknown, "dq_lookup_failed")));
        }
    }

    internal static Check EvaluateDq(FabricRunInfo run, IReadOnlyList<BronzeTableInfo>? sources,
        MetaResults? results, IReadOnlyList<Decision> decisions,
        // 2026-11-23(월) [Silver 반영 근거를 데이터 팀 이력으로 확인하려고] Silver 적재 이력과 배치 ID 인자 추가 (없으면 이전처럼 판본 미확인)
        IReadOnlyList<SilverLoadRow>? silverRows = null, Guid? batchId = null)
    {
        if (sources is not { Count: > 0 } || results is null || run.StartedAt is null || run.EndedAt is null)
            return new(Unknown, "dq_evidence_unavailable");
        var ids = sources.Select(source => source.FileId).ToArray();
        if (ids.Any(string.IsNullOrWhiteSpace) || ids.Distinct().Count() != ids.Length)
            return new(Unknown, "dq_evidence_unavailable");

        var latestDqRunIds = new Dictionary<string, string>();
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
            // 2026-11-23(월) [승인과 반영을 나눈 뒤에는 "Silver 반영" 결정이 새로 생기지 않아서] 승인(이전 방식 포함) 또는 반려 중 가장 최근 결정으로 판단하도록 수정
            var decision = decisions.Where(row => row.Target == id && row.At >= latest.CompletedAt &&
                    (SilverLoad.IsApprove(row.Action) || row.Action == "반려"))
                .OrderByDescending(row => row.At).FirstOrDefault();
            if (decision is null || !SilverLoad.IsApprove(decision.Action))
                return new(Incomplete, "dq_review_not_completed");
            latestDqRunIds[id!] = latest.DqRunId;
        }
        // Timestamps and file IDs alone do not attest a schema or content fingerprint.
        if (silverRows is null || batchId is null) return new(Unknown, "dq_source_revision_unverified");
        return SilverEvidence.Evaluate(batchId.Value, ids.Select(x => x!).ToArray(), silverRows, latestDqRunIds);
    }
}
