// 2026-11-16(월) [적재 결과 화면과 Teams 알림이 같은 Bronze 건수를 쓰고, 5초 걸리는 Fabric 조회를 반복하지 않으려고] 배치별 Bronze 결과 조회를 한 곳으로 모으고 성공한 결과를 캐시하는 서비스 추가
using Maps.Api.Domain;
using Microsoft.Extensions.Caching.Memory;

namespace Maps.Api.Integrations;

public record BronzeSnapshot(IReadOnlyList<BronzeTableInfo> Tables, string Elapsed)
{
    public int FileCount => Tables.Count;
    public long OriginalRows => Tables.Sum(t => t.RowCount);
    // 적재 오류 건수는 아직 읽을 곳이 없어 성공한 실행이면 0으로 둔다 (가정값)
    public int ErrorCount => 0;
}

public enum BronzeLookup { NotStarted, NotFinished, NotVisible, Ok }

public class BronzeSnapshotService(IFabricGateway fabric, IBronzeReader bronze, ISqlEndpointRefresher refresher, IMemoryCache cache, ILogger<BronzeSnapshotService> log)
{
    // 적재가 성공한 배치의 결과는 바뀌지 않으므로 잠시 기억해 두고 다시 읽지 않는다
    static readonly TimeSpan Keep = TimeSpan.FromMinutes(30);

    public async Task<(BronzeLookup Status, BronzeSnapshot? Snapshot)> GetAsync(Batch b, CancellationToken ct)
    {
        if (b.StartedAt is null) return (BronzeLookup.NotStarted, null);
        var key = $"bronze:{b.Id}";
        if (cache.TryGetValue(key, out BronzeSnapshot? hit) && hit is not null) return (BronzeLookup.Ok, hit);

        var run = b.FabricRunId is null ? null : await fabric.GetRunAsync(b.FabricRunId, ct);
        if (run is null || run.Status != "succeeded") return (BronzeLookup.NotFinished, null);
        var tables = await bronze.GetTablesAsync(b.Id, ct);
        if (tables is { Count: 0 })
        {
            // 2026-11-16(월) [적재 직후 SQL 엔드포인트에 새 테이블이 늦게 보이는 지연]을 줄이려고 안 보이면 메타데이터 새로고침 후 한 번 더 읽도록 수정 (배치당 30초에 한 번만)
            var refreshKey = $"bronze-refresh:{b.Id}";
            var refreshed = !cache.TryGetValue(refreshKey, out _);
            if (refreshed)
            {
                cache.Set(refreshKey, true, TimeSpan.FromSeconds(30));
                await refresher.RefreshAsync(ct);
                tables = await bronze.GetTablesAsync(b.Id, ct);
            }
            if (tables is { Count: 0 })
                log.LogInformation("Bronze 적재는 성공했지만 테이블이 아직 보이지 않아요. batch={BatchId} refreshed={Refreshed}", b.Id, refreshed);
        }
        if (tables is null || tables.Count == 0) return (BronzeLookup.NotVisible, null);

        var snapshot = new BronzeSnapshot(tables, run.StartedAt is { } s && run.EndedAt is { } e ? Elapsed(e - s) : "");
        cache.Set(key, snapshot, Keep);
        return (BronzeLookup.Ok, snapshot);
    }

    // 2026-11-18(수) [반려한 제출의 결과를 더 이상 보여주지 않으려고] 기억해 둔 Bronze 결과를 지우는 함수 추가
    public void Forget(Guid batchId)
    {
        cache.Remove($"bronze:{batchId}");
        cache.Remove($"bronze-refresh:{batchId}");
    }

    // 2026-11-16(월) [적재 결과 화면의 소요 시간 문구]를 "4분 12초" 형태로 만드는 함수 추가
    public static string Elapsed(TimeSpan t)
    {
        var s = (int)Math.Max(0, t.TotalSeconds);
        return s >= 3600 ? $"{s / 3600}시간 {s % 3600 / 60}분" : s >= 60 ? $"{s / 60}분 {s % 60}초" : $"{s}초";
    }
}
