// 2026-11-27(금) [연결됐는데 왜 안 되는지 화면에서 알 수 없다는 제보]로 못 찾은 이유(설정 없음 · 행 없음 · 읽기 실패)를 구분해 돌려주도록 수정
// 2026-11-26(목) [골드 파이프라인의 mapping_run_id 출처를 데이터 팀이 아직 확정하지 않아서] 값을 정하는 자리만 인터페이스로 두고 빈 구현 추가
// 2026-11-27(금) [LH_MAPS_META의 mapping.mapping_run 테이블이 생겨서] mapping_release_id로 매핑 실행 ID를 찾는 Fabric 읽기 구현 추가, 읽기를 비동기로 수정
using Maps.Api.Domain;
using Microsoft.Data.SqlClient;

namespace Maps.Api.Integrations;

public enum GoldMappingRunOutcome { Found, NotConfigured, NotFound, ReadFailed }

/// <param name="Detail">읽기 실패일 때만 채우는 짧은 원인(예외 종류 · SQL 오류 번호). 연결 문자열 등은 담지 않는다.</param>
public sealed record GoldMappingRunLookup(GoldMappingRunOutcome Outcome, string? Id = null, string? Detail = null);

public interface IGoldMappingRunResolver
{
    /// <summary>골드 적재에 넘길 mapping_run_id를 찾고, 못 찾았으면 이유를 돌려준다.</summary>
    Task<GoldMappingRunLookup> ResolveAsync(MappingExecutionRelease release, CancellationToken ct);
}

public sealed class NotConfirmedGoldMappingRunResolver : IGoldMappingRunResolver
{
    public Task<GoldMappingRunLookup> ResolveAsync(MappingExecutionRelease release, CancellationToken ct) =>
        Task.FromResult(new GoldMappingRunLookup(GoldMappingRunOutcome.NotConfigured));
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

    public async Task<GoldMappingRunLookup> ResolveAsync(MappingExecutionRelease release, CancellationToken ct)
    {
        try
        {
            await using var conn = new SqlConnection(connectionString);
            await conn.OpenAsync(ct);
            await using var cmd = new SqlCommand(Sql, conn);
            cmd.Parameters.AddWithValue("@release", release.Id.ToString("D"));
            return await cmd.ExecuteScalarAsync(ct) is { } value && value.ToString() is { Length: > 0 } id
                ? new GoldMappingRunLookup(GoldMappingRunOutcome.Found, id)
                : new GoldMappingRunLookup(GoldMappingRunOutcome.NotFound);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            log.LogWarning(ex, "mapping_run_id를 읽지 못했어요. release={ReleaseId}", release.Id);
            return new GoldMappingRunLookup(GoldMappingRunOutcome.ReadFailed, null,
                ex is SqlException sql ? $"SqlException {sql.Number}" : ex.GetType().Name);
        }
    }
}
