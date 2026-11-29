// 2026-11-16(월) [적재 결과 화면에 실제 Bronze 건수 · 테이블을 보여주려고] Fabric SQL 분석 엔드포인트에서 배치별 Bronze 테이블을 읽는 구현 추가
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;

namespace Maps.Api.Integrations;

// 2026-11-19(목) [프로파일링 · DQ 파이프라인에 넘길 파일 ID가 필요해서] 테이블 이름의 32자 값(file_id의 hex)에서 file_id(하이픈 형식)를 구하는 FileId 추가 (데이터 팀 노트북 _file_id · __maps_meta_file_id 규칙)
public record BronzeTableInfo(string Name, string SourceFileName, long RowCount, IReadOnlyList<string> Columns)
{
    public string? FileId =>
        Name.StartsWith("bronze_file_", StringComparison.Ordinal) && Guid.TryParseExact(Name["bronze_file_".Length..], "N", out var g) ? g.ToString("D") : null;
}

public interface IBronzeReader
{
    /// <summary>배치 ID로 적재된 Bronze 테이블을 찾는다. 설정이 없으면 null, 아직 보이는 테이블이 없으면 빈 목록.</summary>
    Task<IReadOnlyList<BronzeTableInfo>?> GetTablesAsync(Guid batchId, CancellationToken ct);
}

public class NotConfiguredBronzeReader : IBronzeReader
{
    public Task<IReadOnlyList<BronzeTableInfo>?> GetTablesAsync(Guid batchId, CancellationToken ct) => Task.FromResult<IReadOnlyList<BronzeTableInfo>?>(null);
}

public partial class FabricBronzeReader(string connectionString, ILogger<FabricBronzeReader>? log = null) : IBronzeReader
{
    const string MetaBatch = "__maps_meta_batch_id";
    const string MetaSource = "__maps_meta_source_file_name";

    // 테이블 이름은 쿼리에 직접 들어가므로 데이터 팀 규칙(bronze_file_ + 해시 32자)에 맞는 것만 쓴다
    [GeneratedRegex("^bronze_file_[0-9a-f]{32}$")]
    private static partial Regex TableName();

    public static string BuildConnectionString(string sqlEndpoint, string database) =>
        $"Server=tcp:{sqlEndpoint},1433;Database={database};Authentication=Active Directory Default;Encrypt=True;TrustServerCertificate=False;Connect Timeout=30";

    public async Task<IReadOnlyList<BronzeTableInfo>?> GetTablesAsync(Guid batchId, CancellationToken ct)
    {
        await using var conn = new SqlConnection(connectionString);
        await conn.OpenAsync(ct);

        var columns = new Dictionary<(string Schema, string Name), List<string>>();
        await using (var cmd = new SqlCommand(
            """
            SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA IN ('bronze', 'dbo') AND TABLE_NAME LIKE 'bronze[_]file[_]%'
            ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION
            """, conn))
        await using (var r = await cmd.ExecuteReaderAsync(ct))
            while (await r.ReadAsync(ct))
            {
                var table = (Schema: r.GetString(0), Name: r.GetString(1));
                if (table.Schema is not ("bronze" or "dbo") || !TableName().IsMatch(table.Name)) continue;
                if (!columns.TryGetValue(table, out var list)) columns[table] = list = [];
                list.Add(r.GetString(2));
            }

        var candidates = columns.Where(t => t.Value.Contains(MetaBatch) && t.Value.Contains(MetaSource)).Select(t => t.Key).ToList();
        // 2026-11-16(월) [적재 직후 테이블이 안 보이는 원인을 로그로 구분]하려고 엔드포인트가 본 Bronze 테이블 수와 후보 수 기록 추가
        log?.LogInformation("Bronze 테이블 조회: 엔드포인트가 본 테이블 {Seen}개, 메타 컬럼을 가진 후보 {Candidates}개. batch={BatchId}", columns.Count, candidates.Count, batchId);
        if (candidates.Count == 0) return [];

        var sql = string.Join(" UNION ALL ", candidates.Select(t =>
            $"SELECT '{t.Schema}' AS s, '{t.Name}' AS t, COUNT_BIG(*) AS n, MIN(CAST([{MetaSource}] AS nvarchar(400))) AS f FROM [{t.Schema}].[{t.Name}] WHERE CAST([{MetaBatch}] AS varchar(36)) = @b"));
        var found = new Dictionary<string, BronzeTableInfo>(StringComparer.Ordinal);
        await using (var cmd = new SqlCommand(sql, conn))
        {
            cmd.Parameters.AddWithValue("@b", batchId.ToString());
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                var rows = r.GetInt64(2);
                if (rows == 0) continue;
                var table = (Schema: r.GetString(0), Name: r.GetString(1));
                // The same batch can be reloaded into the new schema while the legacy table remains.
                if (table.Schema == "dbo" && found.ContainsKey(table.Name)) continue;
                found[table.Name] = new BronzeTableInfo(table.Name, r.IsDBNull(3) ? "" : r.GetString(3),
                    rows, columns[table].Where(c => !c.StartsWith("__maps_meta_", StringComparison.Ordinal)).ToList());
            }
        }
        return found.Values.OrderBy(t => t.SourceFileName, StringComparer.Ordinal).ToList();
    }
}
