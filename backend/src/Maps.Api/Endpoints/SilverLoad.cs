// 2026-11-20(금) [승인한 파일만 Silver에 반영하려고] Silver 반영 시작 기록과 실행 상태를 읽는 공통 도우미 추가
using Maps.Api.Data;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Maps.Api.Endpoints;

public static class SilverLoad
{
    public const string Stage = "DQ 리뷰";
    public const string Approve = "승인";
    // 승인 · 반영을 한 번에 기록하던 이전 방식의 값. 이미 쌓인 기록은 승인으로 읽는다.
    public const string LegacyApprove = "Silver 반영";
    public const string StartAction = "Silver 적재 시작";

    public static bool IsApprove(string action) => action is Approve or LegacyApprove;

    /// <summary>파일 ID → 가장 최근 Silver 적재 실행 ID (시작 기록의 메모)</summary>
    public static async Task<Dictionary<string, string>> LatestStartsAsync(MapsDbContext db, Guid batchId, CancellationToken ct) =>
        (await db.Decisions.AsNoTracking()
            .Where(d => d.BatchId == batchId && d.Stage == Stage && d.Action == StartAction && d.RevertedByDecisionId == null)
            .OrderBy(d => d.At).ToListAsync(ct))
        .GroupBy(d => d.Target).ToDictionary(x => x.Key, x => x.Last().Note ?? "");

    /// <summary>실행 상태: running · succeeded · failed · unknown. 읽지 못하거나 설정이 없으면 unknown</summary>
    public static async Task<string> RunStatusAsync(IFabricGateway fabric, IMemoryCache cache, string runId, ILogger log, CancellationToken ct)
    {
        if (runId.Length == 0) return "unknown";
        if (cache.TryGetValue($"silver-run:{runId}", out string? hit) && hit is not null) return hit;
        try
        {
            var status = (await fabric.GetSilverRunAsync(runId, ct))?.Status ?? "unknown";
            cache.Set($"silver-run:{runId}", status, TimeSpan.FromSeconds(8));
            return status;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning(ex, "Silver 적재 실행 상태를 읽지 못했어요. run={RunId}", runId);
            return "unknown";
        }
    }

    /// <summary>파일 ID → 가장 최근 Silver 적재 실행 상태</summary>
    public static async Task<Dictionary<string, string>> StatusesAsync(MapsDbContext db, IFabricGateway fabric, IMemoryCache cache, Guid batchId, ILogger log, CancellationToken ct)
    {
        var starts = await LatestStartsAsync(db, batchId, ct);
        var byRun = new Dictionary<string, string>();
        foreach (var run in starts.Values.Where(v => v.Length > 0).Distinct())
            byRun[run] = await RunStatusAsync(fabric, cache, run, log, ct);
        return starts.ToDictionary(x => x.Key, x => byRun.GetValueOrDefault(x.Value, "unknown"));
    }
}
