// 2026-11-29(일) [Gold 적재 결과를 화면에 보여주려고] LH_MAPS_META의 mapping.gold_load_run · mapping.target_export에서 매핑 실행별 Gold 적재 결과를 읽는 구현 추가
using Microsoft.Data.SqlClient;

namespace Maps.Api.Integrations;

public enum GoldResultOutcome { Found, NotConfigured, NotFound, ReadFailed }

public record GoldRunRow(string? GoldRunId, string? Status, long? CandidateCount, long? GoldWriteCount, DateTime? StartedAt, DateTime? FinishedAt, string? FailureStage, string? ErrorCode);

public record GoldExportRow(string TargetTable, string? TargetVersion, string? Status, bool Downloadable, long? RowCount, string? ErrorCode);

public record GoldResultRows(GoldRunRow Run, IReadOnlyList<GoldExportRow> Exports);

/// <param name="Detail">읽기 실패일 때만 채우는 짧은 원인(예외 종류 · SQL 오류 번호). 연결 문자열 등은 담지 않는다.</param>
public record GoldResultLookup(GoldResultOutcome Outcome, GoldResultRows? Rows = null, string? Detail = null);

public interface IGoldResultReader
{
    /// <summary>매핑 실행 ID로 가장 최근 Gold 적재 기록과 테이블별 내보내기 기록을 읽는다.</summary>
    Task<GoldResultLookup> ReadAsync(Guid mappingRunId, CancellationToken ct);
}

public sealed class NotConfiguredGoldResultReader : IGoldResultReader
{
    public Task<GoldResultLookup> ReadAsync(Guid mappingRunId, CancellationToken ct) =>
        Task.FromResult(new GoldResultLookup(GoldResultOutcome.NotConfigured));
}

public sealed class FabricGoldResultReader(string connectionString, ILogger<FabricGoldResultReader> log) : IGoldResultReader
{
    // 같은 실행을 다시 돌리면 행이 쌓이므로 가장 최근 시도만 쓴다
    public const string RunSql = """
        SELECT TOP 1 gold_load_run_id, status, candidate_count, gold_write_count, started_at, finished_at, failure_stage, error_code
        FROM mapping.gold_load_run WHERE mapping_run_id = @run ORDER BY started_at DESC
        """;
    public const string ExportSql = """
        SELECT target_table, target_version, status, downloadable, row_count, error_code FROM (
            SELECT *, ROW_NUMBER() OVER (PARTITION BY target_table ORDER BY attempt_no DESC, updated_at DESC) AS rn
            FROM mapping.target_export WHERE gold_load_run_id = @goldRun
        ) x WHERE rn = 1 ORDER BY target_table
        """;

    public async Task<GoldResultLookup> ReadAsync(Guid mappingRunId, CancellationToken ct)
    {
        try
        {
            await using var conn = new SqlConnection(connectionString);
            await conn.OpenAsync(ct);

            GoldRunRow? run = null;
            await using (var cmd = new SqlCommand(RunSql, conn))
            {
                cmd.Parameters.AddWithValue("@run", mappingRunId.ToString("D"));
                await using var r = await cmd.ExecuteReaderAsync(ct);
                if (await r.ReadAsync(ct))
                    run = new GoldRunRow(Str(r, 0), Str(r, 1), Long(r, 2), Long(r, 3), Time(r, 4), Time(r, 5), Str(r, 6), Str(r, 7));
            }
            if (run?.GoldRunId is null) return new GoldResultLookup(GoldResultOutcome.NotFound);

            var exports = new List<GoldExportRow>();
            await using (var cmd = new SqlCommand(ExportSql, conn))
            {
                cmd.Parameters.AddWithValue("@goldRun", run.GoldRunId);
                await using var r = await cmd.ExecuteReaderAsync(ct);
                while (await r.ReadAsync(ct))
                    exports.Add(new GoldExportRow(Str(r, 0) ?? "", Str(r, 1), Str(r, 2), !r.IsDBNull(3) && Convert.ToBoolean(r.GetValue(3)), Long(r, 4), Str(r, 5)));
            }
            return new GoldResultLookup(GoldResultOutcome.Found, new GoldResultRows(run, exports));
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            log.LogWarning(ex, "Gold 적재 결과를 읽지 못했어요. mappingRun={MappingRunId}", mappingRunId);
            return new GoldResultLookup(GoldResultOutcome.ReadFailed, null, ex is SqlException sql ? $"SqlException {sql.Number}" : ex.GetType().Name);
        }
    }

    static string? Str(SqlDataReader r, int i) => r.IsDBNull(i) ? null : Convert.ToString(r.GetValue(i));
    static long? Long(SqlDataReader r, int i) => r.IsDBNull(i) ? null : Convert.ToInt64(r.GetValue(i));
    static DateTime? Time(SqlDataReader r, int i) => r.IsDBNull(i) ? null : Convert.ToDateTime(r.GetValue(i));
}
