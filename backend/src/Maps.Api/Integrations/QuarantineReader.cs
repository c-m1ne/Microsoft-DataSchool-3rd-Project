// 2026-11-29(일) [DQ 결과 화면 3단계: 격리 상세를 보련님 문서 Q5 · Q5b로 채우려고] Silver 격리 행 목록과 Bronze 원본 값을 읽는 구현 추가. 사용자 결정(2026-11-29): 관리자만, 원본 그대로, 열람 기록 없음, 한 번에 30행, AI로는 넘기지 않음
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;

namespace Maps.Api.Integrations;

public record QuarantineRun(string FileId, string DqRunId, int AttemptNo);
public record QuarantineFailure(int? ColumnPosition, string? Column, string? RuleId, string? SemanticType);
/// <param name="Values">Bronze 원본 값(업무 컬럼만, 순서 유지). 읽지 못했으면 null</param>
public record QuarantineRecord(string FileId, string RecordId, DateTime? QuarantinedAt, IReadOnlyList<QuarantineFailure> Failures, IReadOnlyList<KeyValuePair<string, string?>>? Values);

public interface IQuarantineReader
{
    /// <summary>선택한 DQ 실행들의 격리 행을 한 페이지 읽는다(파일, 행 ID 순). 설정이 없으면 null.</summary>
    Task<IReadOnlyList<QuarantineRecord>?> GetPageAsync(Guid batchId, IReadOnlyList<QuarantineRun> runs, int offset, int pageSize, CancellationToken ct);
}

public class NotConfiguredQuarantineReader : IQuarantineReader
{
    public Task<IReadOnlyList<QuarantineRecord>?> GetPageAsync(Guid batchId, IReadOnlyList<QuarantineRun> runs, int offset, int pageSize, CancellationToken ct) =>
        Task.FromResult<IReadOnlyList<QuarantineRecord>?>(null);
}

public partial class FabricQuarantineReader(string metaConnectionString, string? bronzeConnectionString, string silverDatabase = "LH_MAPS_SILVER", ILogger<FabricQuarantineReader>? log = null) : IQuarantineReader
{
    // 실패 컬럼 · 규칙은 한 행에 여러 건일 수 있어 줄이 늘어난다. 페이지는 격리 행 단위다
    const string PageSql = """
        WITH target AS (
            SELECT DISTINCT file_id, dq_run_id, attempt_no
            FROM OPENJSON(@runs) WITH (file_id varchar(36), dq_run_id varchar(36), attempt_no int)
        ),
        page AS (
            SELECT q.file_id, q.dq_run_id, q.attempt_no, q.record_id, q.quarantined_at
            FROM [{0}].quarantine.dq_quarantine AS q
            JOIN target AS t ON t.file_id = q.file_id AND t.dq_run_id = q.dq_run_id AND t.attempt_no = q.attempt_no
            WHERE q.batch_id = @b
            ORDER BY q.file_id, q.record_id
            OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY
        )
        SELECT p.file_id, p.record_id, p.quarantined_at, d.column_position, c.column_name, d.semantic_type, d.rule_id
        FROM page AS p
        LEFT JOIN dbo.dq_semantic_detail AS d
               ON d.file_id = p.file_id AND d.dq_run_id = p.dq_run_id AND d.attempt_no = p.attempt_no
              AND d.record_id = p.record_id AND d.final_result = 'FAIL'
        LEFT JOIN dbo.dq_check_result AS c
               ON c.file_id = d.file_id AND c.dq_run_id = d.dq_run_id AND c.attempt_no = d.attempt_no
              AND c.rule_id = d.rule_id AND c.column_position = d.column_position AND c.scope_type = 'COLUMN'
        ORDER BY p.file_id, p.record_id, d.column_position, d.rule_id
        """;

    // Bronze 표 이름은 쿼리에 직접 들어가므로 데이터 팀 규칙(bronze_file_ + 32자)에 맞는 것만 쓴다
    [GeneratedRegex("^[0-9a-f]{32}$")]
    private static partial Regex FileHex();
    [GeneratedRegex("^[A-Za-z0-9_]+$")]
    private static partial Regex Identifier();

    public async Task<IReadOnlyList<QuarantineRecord>?> GetPageAsync(Guid batchId, IReadOnlyList<QuarantineRun> runs, int offset, int pageSize, CancellationToken ct)
    {
        if (!Identifier().IsMatch(silverDatabase)) return null;
        var batch = batchId.ToString();
        var heads = new List<(string FileId, string RecordId, DateTime? At, List<QuarantineFailure> Failures)>();

        await using (var conn = new SqlConnection(metaConnectionString))
        {
            await conn.OpenAsync(ct);
            await using var cmd = new SqlCommand(string.Format(PageSql, silverDatabase), conn);
            cmd.Parameters.AddWithValue("@b", batch);
            cmd.Parameters.Add("@runs", System.Data.SqlDbType.NVarChar, -1).Value = JsonSerializer.Serialize(runs.Select(r => new { file_id = r.FileId, dq_run_id = r.DqRunId, attempt_no = r.AttemptNo }));
            cmd.Parameters.AddWithValue("@offset", offset);
            cmd.Parameters.AddWithValue("@size", pageSize);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                var file = r.GetString(0);
                var record = r.GetString(1);
                if (heads.Count == 0 || heads[^1].FileId != file || heads[^1].RecordId != record)
                    heads.Add((file, record, r.IsDBNull(2) ? null : r.GetDateTime(2), []));
                var rule = r.IsDBNull(6) ? null : r.GetString(6);
                var column = r.IsDBNull(4) ? null : r.GetString(4);
                if (rule is not null || column is not null)
                    heads[^1].Failures.Add(new QuarantineFailure(r.IsDBNull(3) ? null : Convert.ToInt32(r.GetValue(3)), column, rule, r.IsDBNull(5) ? null : r.GetString(5)));
            }
        }

        var values = await ReadValuesAsync(batch, heads.GroupBy(h => h.FileId).ToDictionary(g => g.Key, g => g.Select(h => h.RecordId).ToList()), ct);
        return heads.Select(h => new QuarantineRecord(h.FileId, h.RecordId, h.At, h.Failures,
            values is not null && values.TryGetValue((h.FileId, h.RecordId), out var v) ? v : null)).ToList();
    }

    // 원본 값은 로그에 남기지 않는다. 읽지 못하면 null(값만 못 보이고 목록은 그대로)
    async Task<Dictionary<(string File, string Record), IReadOnlyList<KeyValuePair<string, string?>>>?> ReadValuesAsync(string batch, Dictionary<string, List<string>> byFile, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(bronzeConnectionString) || byFile.Count == 0) return null;
        var result = new Dictionary<(string, string), IReadOnlyList<KeyValuePair<string, string?>>>();
        try
        {
            await using var conn = new SqlConnection(bronzeConnectionString);
            await conn.OpenAsync(ct);
            foreach (var (file, ids) in byFile)
            {
                var hex = file.Replace("-", "").ToLowerInvariant();
                if (!FileHex().IsMatch(hex)) continue;
                var sql = $"SELECT * FROM [dbo].[bronze_file_{hex}] WHERE CAST([__maps_meta_batch_id] AS varchar(36)) = @b AND CAST([__maps_meta_record_id] AS varchar(36)) IN (SELECT CAST([value] AS varchar(36)) FROM OPENJSON(@ids))";
                await using var cmd = new SqlCommand(sql, conn);
                cmd.Parameters.AddWithValue("@b", batch);
                cmd.Parameters.Add("@ids", System.Data.SqlDbType.NVarChar, -1).Value = JsonSerializer.Serialize(ids);
                await using var r = await cmd.ExecuteReaderAsync(ct);
                var recordAt = -1;
                var business = new List<(int Index, string Name)>();
                for (var i = 0; i < r.FieldCount; i++)
                {
                    var name = r.GetName(i);
                    if (name == "__maps_meta_record_id") recordAt = i;
                    if (!name.StartsWith("__maps_meta_", StringComparison.Ordinal)) business.Add((i, name));
                }
                if (recordAt < 0) continue;
                while (await r.ReadAsync(ct))
                    result[(file, Convert.ToString(r.GetValue(recordAt)) ?? "")] = business.Select(c => new KeyValuePair<string, string?>(c.Name, r.IsDBNull(c.Index) ? null : Convert.ToString(r.GetValue(c.Index)))).ToList();
            }
            return result;
        }
        catch (SqlException ex)
        {
            log?.LogWarning("격리 행의 원본 값을 읽지 못했어요. 오류={Number}", ex.Number);
            return null;
        }
    }
}
