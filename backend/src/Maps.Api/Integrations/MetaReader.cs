// 2026-11-19(목) [프로파일링 · DQ 결과를 화면에 보여주려고] Fabric META 레이크하우스(SQL 분석 엔드포인트)에서 배치별 프로파일링 · DQ 결과 테이블을 읽는 구현 추가
using Microsoft.Data.SqlClient;

namespace Maps.Api.Integrations;

// 2026-11-28(토) [프로파일링 리뷰에 형식 검사 결과를 보여주려고] column_profile의 새 컬럼 7개(blank · type_invalid · standard · normalizable · invalid · semantic_type · semantic_status)를 읽도록 추가 (각 컬럼의 뜻은 데이터 팀 확인 전이라 이름 그대로 전달)
public record ProfileColumnRow(string FileId, int Position, string Name, string? InferredType, long TotalCount, long NullCount, long EmptyCount, long DistinctCount, int? MinLength, int? MaxLength, string? MinValue, string? MaxValue,
    long? BlankCount = null, long? TypeInvalidCount = null, long? StandardCount = null, long? NormalizableCount = null, long? InvalidCount = null, string? SemanticType = null, string? SemanticStatus = null,
    // 2026-11-29(일) [보련님 답변: URL · URI · 식별자 후보 · 코드 후보 · 범주 후보는 display_type에 있다]으로 값 유형 표시용 컬럼 추가
    string? DisplayType = null,
    // 2026-11-29(일) [값 분포 컬럼이 column_profile에 생겨서] 값 분포 JSON 문자열과 상태 추가 (필드 뜻은 데이터 팀 확인 전)
    string? ValueDistribution = null, string? ValueDistributionStatus = null);

// 2026-11-29(일) [DQ 결과 화면 요약 카드에 입력 행 · Silver 후보 · 격리 · 빈 행 제외를 보여주려고] dq_run_history의 행 수 컬럼 4개 추가 (보련님 문서: 실행이 끝난 뒤에만 값이 있고 옛 실행은 NULL)
public record DqRunRow(string DqRunId, int AttemptNo, string FileId, string? RunKind, string? RunStatus, DateTime? StartedAt, DateTime? CompletedAt, string? FailedStage, string? ErrorCode, string? PublishStatus, string? SchemaId = null, string? RuleSetVersion = null, string? SourceBatchId = null,
    long? InputRowCount = null, long? CandidateRowCount = null, long? QuarantineRowCount = null, long? ExcludedBlankRowCount = null);

public record DqRuleRow(string DqRunId, int AttemptNo, string FileId, string? RuleSetVersion, string RuleId, long AffectedRowCount, long EvaluatedRowCount, double? WarningRate);

// 2026-11-29(일) [DQ 결과 화면 기술 경고 · 의미 타입 검사 탭을 실제 집계로 채우려고] dq_check_result 한 행(scope_type이 FILE이면 파일×규칙, COLUMN이면 컬럼×규칙)을 담는 레코드 추가. 컬럼 이름은 보련님 문서(dq-result-screen-sql.md) 기준이고 개발계 표에서 직접 확인한 것은 아님
public record DqCheckRow(string ScopeType, string DqRunId, int AttemptNo, string FileId, string? RuleId, int? ColumnPosition, string? ColumnName, string? SemanticType,
    long? AffectedRowCount, long? EvaluatedRowCount, long? EvaluatedCount, long? NullOrBlankCount, long? InitialPassCount, long? InitialFailCount, long? CleansedPassCount, long? FinalFailCount, string? FinalResult);

// 2026-11-29(일) [보련님 문서 Q2: Silver에 저장된 격리 행 수가 dq_run_history와 같아야 숫자를 보여 주려고] Silver 격리 테이블의 시도별 저장 행 수 추가
public record QuarantineStoredRow(string FileId, string DqRunId, int AttemptNo, long StoredRows);

// QuarantineStored가 null이면 Silver를 읽지 못했거나 읽도록 설정되지 않은 것이라 대조하지 않는다(0건과 다름)
public record MetaResults(IReadOnlyList<ProfileColumnRow> Columns, IReadOnlyList<DqRunRow> Runs, IReadOnlyList<DqRuleRow> Rules, IReadOnlyList<DqCheckRow>? CheckRows = null, IReadOnlyList<QuarantineStoredRow>? QuarantineStored = null)
{
    public static readonly MetaResults Empty = new([], [], []);
    public IReadOnlyList<DqCheckRow> Checks => CheckRows ?? [];
    public bool IsEmpty => Columns.Count == 0 && Runs.Count == 0 && Rules.Count == 0 && Checks.Count == 0;
}

public interface IMetaReader
{
    /// <summary>배치의 프로파일링 · DQ 결과를 읽는다. 설정이 없으면 null.</summary>
    Task<MetaResults?> GetAsync(Guid batchId, CancellationToken ct);

    /// <summary>Reads DQ execution history independently of profiling and rule aggregates.</summary>
    async Task<IReadOnlyList<DqRunRow>?> GetRunsAsync(Guid batchId, CancellationToken ct) =>
        (await GetAsync(batchId, ct))?.Runs;
}

public class NotConfiguredMetaReader : IMetaReader
{
    public Task<MetaResults?> GetAsync(Guid batchId, CancellationToken ct) => Task.FromResult<MetaResults?>(null);
}

// 2026-11-29(일) [Silver 격리 행 수 대조] Silver 레이크하우스 이름(기본 LH_MAPS_SILVER)과 로그를 받도록 수정. META 연결에서 같은 작업 영역의 Silver를 세 부분 이름으로 읽는다(보련님 문서의 Q2와 같은 방식, 개발계 서비스 주체 권한은 확인 안 됨)
public class FabricMetaReader(string connectionString, string silverDatabase = "LH_MAPS_SILVER", ILogger<FabricMetaReader>? log = null) : IMetaReader
{
    // 같은 파일 · 컬럼을 다시 돌리면 행이 쌓이므로 가장 최근 프로파일만 쓴다
    // 2026-11-29(일) [display_type이 개발계 표에 있는지 확인 못 해서] 컬럼을 이름으로 골라 읽고 없는 컬럼은 비워 두도록 SELECT * 로 수정 (없다고 조회 전체가 실패하지 않게)
    const string ColumnsSql = """
        SELECT * FROM (
            SELECT *, ROW_NUMBER() OVER (PARTITION BY file_id, column_name ORDER BY profiled_at DESC) AS rn
            FROM profiling.column_profile WHERE batch_id = @b
        ) x WHERE rn = 1 ORDER BY file_id, column_position
        """;
    // 2026-11-29(일) [행 수 컬럼이 없는 환경에서도 조회 전체가 실패하지 않게] 컬럼을 이름으로 읽도록 SELECT * 로 수정
    const string RunsSql = """
        SELECT * FROM dbo.dq_run_history WHERE source_batch_id = @b
        """;
    const string RulesSql = """
        SELECT dq_run_id, attempt_no, file_id, rule_set_version, rule_id, affected_row_count, evaluated_row_count, warning_rate
        FROM dbo.dq_rule_result WHERE source_batch_id = @b
        """;

    // 2026-11-29(일) [dq_check_result가 없는 환경에서도 조회 전체가 실패하지 않게] 컬럼을 이름으로 읽는다
    const string ChecksSql = """
        SELECT * FROM dbo.dq_check_result WHERE source_batch_id = @b
        """;
    const string QuarantineSql = """
        SELECT file_id, dq_run_id, attempt_no, COUNT_BIG(DISTINCT record_id) AS stored_rows
        FROM [{0}].quarantine.dq_quarantine WHERE batch_id = @b GROUP BY file_id, dq_run_id, attempt_no
        """;
    // SQL Server 오류 208: 개체 이름이 잘못됨(표가 없음)
    const int MissingObject = 208;

    public static string BuildConnectionString(string sqlEndpoint, string database) => FabricBronzeReader.BuildConnectionString(sqlEndpoint, database);

    static async Task<List<DqRunRow>> ReadRunsAsync(SqlConnection conn, string batchId, CancellationToken ct)
    {
        await using var cmd = new SqlCommand(RunsSql, conn);
        cmd.Parameters.AddWithValue("@b", batchId);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        var at = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < r.FieldCount; i++) at[r.GetName(i)] = i;
        string? S(string n) => at.TryGetValue(n, out var i) ? Str(r, i) : null;
        long? L(string n) => at.TryGetValue(n, out var i) ? LongOrNull(r, i) : null;
        DateTime? T(string n) => at.TryGetValue(n, out var i) ? Time(r, i) : null;
        var list = new List<DqRunRow>();
        while (await r.ReadAsync(ct))
            list.Add(new DqRunRow(S("dq_run_id") ?? "", (int)(L("attempt_no") ?? 0), S("file_id") ?? "", S("run_kind"), S("run_status"), T("started_at"), T("completed_at"), S("failed_stage"), S("error_code"), S("publish_status"), S("schema_id"), S("rule_set_version"), S("source_batch_id"),
                L("input_row_count"), L("candidate_row_count"), L("quarantine_row_count"), L("excluded_blank_row_count")));
        return list;
    }

    public async Task<IReadOnlyList<DqRunRow>?> GetRunsAsync(Guid batchId, CancellationToken ct)
    {
        await using var conn = new SqlConnection(connectionString);
        await conn.OpenAsync(ct);
        return await ReadRunsAsync(conn, batchId.ToString(), ct);
    }

    public async Task<MetaResults?> GetAsync(Guid batchId, CancellationToken ct)
    {
        await using var conn = new SqlConnection(connectionString);
        await conn.OpenAsync(ct);
        var b = batchId.ToString();

        var columns = await ReadColumns(conn, b, ct);
        var runs = await ReadRunsAsync(conn, b, ct);
        var rules = await Read(conn, RulesSql, b, r =>
            new DqRuleRow(r.GetString(0), Int(r, 1), r.GetString(2), Str(r, 3), r.GetString(4), Long(r, 5), Long(r, 6), r.IsDBNull(7) ? null : Convert.ToDouble(r.GetValue(7))), ct);
        var checks = await ReadChecksAsync(conn, b, ct);
        var quarantine = await ReadQuarantineAsync(conn, b, ct);
        return new MetaResults(columns, runs, rules, checks, quarantine);
    }

    // Silver를 못 읽어도(권한 · 표 없음 · 연결) DQ 결과 조회 전체는 실패시키지 않고 null(대조 안 함)로 둔다
    async Task<List<QuarantineStoredRow>?> ReadQuarantineAsync(SqlConnection conn, string batchId, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(silverDatabase) || !System.Text.RegularExpressions.Regex.IsMatch(silverDatabase, "^[A-Za-z0-9_]+$")) return null;
        try
        {
            await using var cmd = new SqlCommand(string.Format(QuarantineSql, silverDatabase), conn);
            cmd.Parameters.AddWithValue("@b", batchId);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            var list = new List<QuarantineStoredRow>();
            while (await r.ReadAsync(ct))
                list.Add(new QuarantineStoredRow(r.IsDBNull(0) ? "" : r.GetString(0), r.IsDBNull(1) ? "" : r.GetString(1), Int(r, 2), Long(r, 3)));
            return list;
        }
        catch (SqlException ex)
        {
            log?.LogWarning(ex, "Silver 격리 행 수를 읽지 못해 대조하지 않아요. batch={BatchId} 오류={Number}", batchId, ex.Number);
            return null;
        }
    }

    static async Task<List<DqCheckRow>> ReadChecksAsync(SqlConnection conn, string batchId, CancellationToken ct)
    {
        try
        {
            await using var cmd = new SqlCommand(ChecksSql, conn);
            cmd.Parameters.AddWithValue("@b", batchId);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            var at = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            for (var i = 0; i < r.FieldCount; i++) at[r.GetName(i)] = i;
            string? S(string n) => at.TryGetValue(n, out var i) ? Str(r, i) : null;
            long? L(string n) => at.TryGetValue(n, out var i) ? LongOrNull(r, i) : null;
            int? I(string n) => at.TryGetValue(n, out var i) ? IntOrNull(r, i) : null;
            var list = new List<DqCheckRow>();
            while (await r.ReadAsync(ct))
                list.Add(new DqCheckRow(S("scope_type") ?? "", S("dq_run_id") ?? "", I("attempt_no") ?? 0, S("file_id") ?? "", S("rule_id"), I("column_position"), S("column_name"), S("semantic_type"),
                    L("affected_row_count"), L("evaluated_row_count"), L("evaluated_count"), L("null_or_blank_count"), L("initial_pass_count"), L("initial_fail_count"), L("cleansed_pass_count"), L("final_fail_count"), S("final_result")));
            return list;
        }
        catch (SqlException ex) when (ex.Number == MissingObject)
        {
            return [];
        }
    }

    static async Task<List<ProfileColumnRow>> ReadColumns(SqlConnection conn, string batchId, CancellationToken ct)
    {
        await using var cmd = new SqlCommand(ColumnsSql, conn);
        cmd.Parameters.AddWithValue("@b", batchId);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        var at = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < r.FieldCount; i++) at[r.GetName(i)] = i;
        string? S(string n) => at.TryGetValue(n, out var i) ? Str(r, i) : null;
        long? L(string n) => at.TryGetValue(n, out var i) ? LongOrNull(r, i) : null;
        int? I(string n) => at.TryGetValue(n, out var i) ? IntOrNull(r, i) : null;
        var list = new List<ProfileColumnRow>();
        while (await r.ReadAsync(ct))
            list.Add(new ProfileColumnRow(S("file_id") ?? "", I("column_position") ?? 0, S("column_name") ?? "", S("inferred_data_type"), L("total_count") ?? 0, L("null_count") ?? 0, L("empty_count") ?? 0, L("distinct_count") ?? 0,
                I("min_length"), I("max_length"), S("min_value"), S("max_value"),
                L("blank_count"), L("type_invalid_count"), L("standard_count"), L("normalizable_count"), L("invalid_count"), S("semantic_type"), S("semantic_status"), S("display_type"), S("value_distribution"), S("value_distribution_status")));
        return list;
    }

    static async Task<List<T>> Read<T>(SqlConnection conn, string sql, string batchId, Func<SqlDataReader, T> map, CancellationToken ct)
    {
        await using var cmd = new SqlCommand(sql, conn);
        cmd.Parameters.AddWithValue("@b", batchId);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        var list = new List<T>();
        while (await r.ReadAsync(ct)) list.Add(map(r));
        return list;
    }

    static string? Str(SqlDataReader r, int i) => r.IsDBNull(i) ? null : r.GetString(i);
    static int? IntOrNull(SqlDataReader r, int i) => r.IsDBNull(i) ? null : Convert.ToInt32(r.GetValue(i));
    static long? LongOrNull(SqlDataReader r, int i) => r.IsDBNull(i) ? null : Convert.ToInt64(r.GetValue(i));
    static int Int(SqlDataReader r, int i) => r.IsDBNull(i) ? 0 : Convert.ToInt32(r.GetValue(i));
    static long Long(SqlDataReader r, int i) => r.IsDBNull(i) ? 0 : Convert.ToInt64(r.GetValue(i));
    static DateTime? Time(SqlDataReader r, int i) => r.IsDBNull(i) ? null : r.GetDateTime(i);
}
