// 2026-12-01(화) [관리자가 회원사를 고르기 전에도 모든 건이 어느 단계인지 보려고] 열려 있는 모든 건의 현재 단계 조회(/api/batches/overview)와 단계 신호 읽기 추가
using System.Collections.Concurrent;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Maps.Api.Endpoints;

public static partial class BatchEndpoints
{
    const string OverviewCacheKey = "batches-overview";

    // 2026-12-01(화) [전체 현황이 끝없이 불러오는 중으로 남던 문제]로 건별 읽기를 동시에 하고, 건마다 기다리는 시간을 제한하며 못 읽은 건은 직전에 읽은 값으로 보이도록 수정
    static readonly TimeSpan OverviewWait = TimeSpan.FromSeconds(8);
    static readonly ConcurrentDictionary<Guid, BatchCurrentStage> OverviewLast = new();
    static readonly ConcurrentDictionary<Guid, Task<BatchCurrentStage>> OverviewInflight = new();

    static void MapOverview(RouteGroupBuilder g)
    {
        // 건마다 Fabric에서 DQ 리뷰를 읽을 수 있어서 결과를 15초 동안 모두에게 같이 쓴다
        g.MapGet("overview", async (MapsDbContext db, IServiceScopeFactory scopes, IMemoryCache cache, ILogger<Program> log, CancellationToken ct) =>
        {
            if (cache.TryGetValue(OverviewCacheKey, out object? hit) && hit is not null) return Results.Ok(hit);
            var open = await db.Batches.AsNoTracking().Include(b => b.Files).Where(b => b.FinishedAt == null).OrderByDescending(b => b.CreatedAt).ToListAsync(ct);
            var names = await db.Companies.AsNoTracking().ToDictionaryAsync(c => c.Id, c => c.Name, ct);
            // 2026-12-01(화) [회원사 정보가 없는 건이 이름 없는 칩으로 보여서] 회원사가 있는 건만 현황에 넣도록 수정
            open = open.Where(b => names.ContainsKey(b.CompanyId)).ToList();
            var current = await Task.WhenAll(open.Select(b => OverviewStageAsync(b, scopes, cache, log, ct)));
            var items = open.Select((b, i) => (object)new
            {
                id = b.Id, runId = b.RunId, companyId = b.CompanyId, company = names.TryGetValue(b.CompanyId, out var n) ? n : "",
                fileCount = b.Files.Count, files = b.Files.Select(f => f.Name).OrderBy(x => x, StringComparer.OrdinalIgnoreCase).ToArray(),
                stage = current[i].Stage, state = current[i].State,
            }).ToList();
            var body = new { items };
            cache.Set(OverviewCacheKey, (object)body, TimeSpan.FromSeconds(15));
            return Results.Ok(body);
        }).RequireAuthorization(Policies.AdminOrViewer);
    }

    // 건 하나의 현재 단계. 읽는 일은 요청과 따로 끝까지 돌리고(같은 건은 한 번만), 요청은 OverviewWait까지만 기다린다.
    // 늦으면 직전에 읽은 값을 쓰고, 그것도 없으면 프로파일링을 시작한 건은 프로파일링 진행 중으로, 아니면 큐 단계 모름으로 본다(실제 상태와 다를 수 있다)
    static async Task<BatchCurrentStage> OverviewStageAsync(Batch b, IServiceScopeFactory scopes, IMemoryCache cache, ILogger<Program> log, CancellationToken ct)
    {
        var work = OverviewInflight.GetOrAdd(b.Id, _ => Task.Run(async () =>
        {
            try
            {
                using var scope = scopes.CreateScope();
                var sp = scope.ServiceProvider;
                var db = sp.GetRequiredService<MapsDbContext>();
                var fabric = sp.GetRequiredService<IFabricGateway>();
                var queue = await StageOf(b, fabric, log, CancellationToken.None);
                MemberStageDto? later = null;
                string? gold = null;
                if (b.ProfilingRunId is not null)
                {
                    var signals = await ReadMappingSignalsAsync(db, b.Id, CancellationToken.None);
                    later = MemberStages.WithMapping(MemberStages.From(await ResultEndpoints.ReadReviewAsync(b, db, sp.GetRequiredService<ProfilingResultService>(), fabric, cache, log, CancellationToken.None)), signals);
                    gold = await GoldStatusOfAsync(db, b.Id, CancellationToken.None);
                }
                var cur = BatchOverview.Of(queue, b.ProfilingRunId is not null, later, gold);
                OverviewLast[b.Id] = cur;
                return cur;
            }
            finally { OverviewInflight.TryRemove(b.Id, out var done); }
        }));
        try
        {
            if (await Task.WhenAny(work, Task.Delay(OverviewWait, ct)) == work) return await work;
            log.LogWarning("전체 현황의 단계를 {Seconds}초 안에 읽지 못했어요. 직전 값으로 보여 줘요. batch={BatchId}", OverviewWait.TotalSeconds, b.Id);
        }
        catch (Exception ex) when (ex is not OperationCanceledException) { log.LogWarning(ex, "전체 현황의 단계를 읽지 못했어요. batch={BatchId}", b.Id); }
        ct.ThrowIfCancellationRequested();
        return OverviewLast.TryGetValue(b.Id, out var last) ? last : b.ProfilingRunId is not null ? new BatchCurrentStage(2, "run") : BatchOverview.Of("unknown", false, null, null);
    }

    // 2026-12-01(화) [회원사 진행 상황과 전체 현황이 같은 기준으로 단계를 읽으려고] mine 안에 있던 타겟 확정 · 매핑 · 매핑엔진 성공 기록 읽기를 함수로 뺌
    static async Task<MappingSignals> ReadMappingSignalsAsync(MapsDbContext db, Guid batchId, CancellationToken ct)
    {
        var mappingStarted = await db.MappingApprovals.AsNoTracking().AnyAsync(x => x.BatchId == batchId, ct)
            || await db.MappingResultRecords.AsNoTracking().AnyAsync(x => x.BatchId == batchId, ct)
            || await db.MappingExecutionReleases.AsNoTracking().AnyAsync(x => x.BatchId == batchId, ct);
        var targetConfirmed = await TargetEndpoints.ActiveAsync(db, batchId, ct) is not null;
        var candidateReady = await db.MappingExecutionReleases.AsNoTracking().AnyAsync(x => x.BatchId == batchId &&
            x.CompletedAt != null && x.RevokedAt == null &&
            (x.ExecutionStatus == "CANDIDATE_READY" || x.ExecutionStatus == "CANDIDATE_READY_WITH_QUARANTINE"), ct);
        return new MappingSignals(targetConfirmed, mappingStarted, candidateReady);
    }

    // Gold 적재를 시작한 릴리스만 대상으로 하고, 적재된 기록이 있으면 그것을 먼저 본다 (gold-result와 같은 기준)
    static Task<string?> GoldStatusOfAsync(MapsDbContext db, Guid batchId, CancellationToken ct) =>
        db.MappingExecutionReleases.AsNoTracking()
            .Where(r => r.BatchId == batchId && r.GoldMappingRunId != null && r.GoldStatus != null)
            .OrderByDescending(r => r.GoldStatus == "GOLD_LOADED").ThenByDescending(r => r.CreatedAt)
            .Select(r => r.GoldStatus)
            .FirstOrDefaultAsync(ct);
}
