// 2026-11-23(월) [Silver 반영 근거(테이블 이름 · 고정 버전 · copy 상태 · 행 수)를 데이터 팀 이력 테이블에서 읽으려고] silver_load_history 읽기 추가
using Microsoft.Data.SqlClient;

namespace Maps.Api.Integrations;

public record SilverLoadRow(string FileId, string? SourceBatchId, int AttemptNo, string? DqRunId, string? SilverTable, string? RunStatus,
    DateTime? StartedAt, DateTime? CompletedAt, string? FailedStage, string? ErrorCode,
    long? LoadedRowCount, long? CandidateRowCount, long? DeltaVersion, string? SnapshotId, string? CopyStatus, string? SchemaId = null, string? SchemaHash = null, string? SilverLoadRunId = null);

public interface ISilverLoadReader
{
    /// <summary>배치의 Silver 적재 이력을 읽는다. 설정이 없으면 null.</summary>
    Task<IReadOnlyList<SilverLoadRow>?> GetAsync(Guid batchId, CancellationToken ct);
}

public class NotConfiguredSilverLoadReader : ISilverLoadReader
{
    public Task<IReadOnlyList<SilverLoadRow>?> GetAsync(Guid batchId, CancellationToken ct) => Task.FromResult<IReadOnlyList<SilverLoadRow>?>(null);
}

public class FabricSilverLoadReader(string connectionString) : ISilverLoadReader
{
    // silver_delta_version · silver_snapshot_id · copy_status · candidate_row_count는 데이터 팀이 추가 중이라 DEV 테이블에 아직 없을 수 있다. 컬럼 이름으로 찾고 없으면 null로 둔다.
    const string Sql = "SELECT * FROM dbo.silver_load_history WHERE source_batch_id = @b";

    public async Task<IReadOnlyList<SilverLoadRow>?> GetAsync(Guid batchId, CancellationToken ct)
    {
        await using var conn = new SqlConnection(connectionString);
        await conn.OpenAsync(ct);
        await using var cmd = new SqlCommand(Sql, conn);
        cmd.Parameters.AddWithValue("@b", batchId.ToString());
        await using var r = await cmd.ExecuteReaderAsync(ct);
        var at = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < r.FieldCount; i++) at[r.GetName(i)] = i;

        string? Str(string name) => at.TryGetValue(name, out var i) && !r.IsDBNull(i) ? Convert.ToString(r.GetValue(i)) : null;
        long? Long(string name) => at.TryGetValue(name, out var i) && !r.IsDBNull(i) ? Convert.ToInt64(r.GetValue(i)) : null;
        DateTime? Time(string name) => at.TryGetValue(name, out var i) && !r.IsDBNull(i) ? Convert.ToDateTime(r.GetValue(i)) : null;

        var list = new List<SilverLoadRow>();
        while (await r.ReadAsync(ct))
        {
            var fileId = Str("file_id");
            if (string.IsNullOrWhiteSpace(fileId)) continue;
            list.Add(new SilverLoadRow(fileId, Str("source_batch_id"), (int)(Long("attempt_no") ?? 0), Str("dq_run_id"), Str("silver_table"), Str("run_status"),
                Time("started_at"), Time("completed_at"), Str("failed_stage"), Str("error_code"),
                Long("loaded_row_count"), Long("candidate_row_count"), Long("silver_delta_version"), Str("silver_snapshot_id"), Str("copy_status"), Str("schema_id"), Str("schema_hash"), Str("silver_load_run_id")));
        }
        return list;
    }
}
