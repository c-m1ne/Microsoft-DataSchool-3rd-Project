// 2026-11-26(목) [골드 파이프라인의 mapping_run_id 출처를 데이터 팀이 아직 확정하지 않아서] 값을 정하는 자리만 인터페이스로 두고 빈 구현 추가
// 2026-11-27(금) [LH_MAPS_META의 mapping.mapping_run 테이블이 생겨서] mapping_release_id로 매핑 실행 ID를 찾는 Fabric 읽기 구현 추가, 읽기를 비동기로 수정
using Maps.Api.Domain;
using Microsoft.Data.SqlClient;

namespace Maps.Api.Integrations;

public interface IGoldMappingRunResolver
{
    /// <summary>골드 적재에 넘길 mapping_run_id. 찾지 못하거나 설정이 없으면 null.</summary>
    Task<string?> ResolveAsync(MappingExecutionRelease release, CancellationToken ct);
}

public sealed class NotConfirmedGoldMappingRunResolver : IGoldMappingRunResolver
{
    public Task<string?> ResolveAsync(MappingExecutionRelease release, CancellationToken ct) => Task.FromResult<string?>(null);
}

/// <summary>매핑 실행이 mapping.mapping_run에 남긴 행 중, 이 릴리스로 후보가 만들어진 가장 최근 실행의 ID를 돌려준다.</summary>
public sealed class FabricGoldMappingRunResolver(string connectionString, ILogger<FabricGoldMappingRunResolver> log) : IGoldMappingRunResolver
{
    // idempotency_key는 값 앞에 접두어가 붙는 경우가 있어(테스트 행) 요청에 그대로 넘긴 mapping_release_id로만 찾는다
    public const string Sql = """
        SELECT TOP 1 mapping_run_id FROM mapping.mapping_run
        WHERE mapping_release_id = @release AND status IN ('CANDIDATE_READY', 'CANDIDATE_READY_WITH_QUARANTINE')
        ORDER BY finished_at DESC, started_at DESC
        """;

    public async Task<string?> ResolveAsync(MappingExecutionRelease release, CancellationToken ct)
    {
        try
        {
            await using var conn = new SqlConnection(connectionString);
            await conn.OpenAsync(ct);
            await using var cmd = new SqlCommand(Sql, conn);
            cmd.Parameters.AddWithValue("@release", release.Id.ToString("D"));
            return await cmd.ExecuteScalarAsync(ct) as string is { Length: > 0 } id ? id : null;
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            log.LogWarning(ex, "mapping_run_id를 읽지 못했어요. release={ReleaseId}", release.Id);
            return null;
        }
    }
}
