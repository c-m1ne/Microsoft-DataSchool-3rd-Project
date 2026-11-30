// 2026-11-30(월) [Gold 테이블을 CSV로 내려받으려고] Gold 레이크하우스 테이블 행을 SQL 분석 엔드포인트로 읽는 인터페이스와 구현 추가
using System.Text;
using Maps.Api.Endpoints;
using Microsoft.Data.SqlClient;

namespace Maps.Api.Integrations;

public enum GoldReadOutcome { Done, NotConfigured, NotFound, ReadFailed }

public interface IGoldRowSink
{
    /// <summary>컬럼 이름이 정해진 뒤 행을 보내기 전에 한 번 불린다. 이 뒤로는 오류를 JSON으로 돌려줄 수 없다.</summary>
    Task BeginAsync(IReadOnlyList<string> columns, CancellationToken ct);
    Task RowAsync(object?[] values, CancellationToken ct);
}

public interface IGoldTableReader
{
    /// <summary>Gold 테이블의 모든 행을 한 줄씩 sink에 넘긴다. 메모리에 모으지 않는다.</summary>
    Task<GoldReadOutcome> ReadAsync(string table, IGoldRowSink sink, CancellationToken ct);
}

public sealed class NotConfiguredGoldTableReader : IGoldTableReader
{
    public Task<GoldReadOutcome> ReadAsync(string table, IGoldRowSink sink, CancellationToken ct) => Task.FromResult(GoldReadOutcome.NotConfigured);
}

public sealed class FabricGoldTableReader(string connectionString, ILogger<FabricGoldTableReader> log) : IGoldTableReader
{
    public async Task<GoldReadOutcome> ReadAsync(string table, IGoldRowSink sink, CancellationToken ct)
    {
        // 테이블 이름이 쿼리에 직접 들어가므로 식별자 문자만 허용한다
        if (!ExportEndpoints.IsValidTable(table)) return GoldReadOutcome.NotFound;
        try
        {
            await using var conn = new SqlConnection(connectionString);
            await conn.OpenAsync(ct);
            await using (var exists = new SqlCommand("SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = @t", conn))
            {
                exists.Parameters.AddWithValue("@t", table);
                if (await exists.ExecuteScalarAsync(ct) is null) return GoldReadOutcome.NotFound;
            }
            await using var cmd = new SqlCommand($"SELECT * FROM [dbo].[{table}]", conn) { CommandTimeout = 600 };
            await using var r = await cmd.ExecuteReaderAsync(System.Data.CommandBehavior.SequentialAccess, ct);
            var names = Enumerable.Range(0, r.FieldCount).Select(r.GetName).ToList();
            await sink.BeginAsync(names, ct);
            while (await r.ReadAsync(ct))
            {
                var values = new object?[r.FieldCount];
                r.GetValues(values);
                for (var i = 0; i < values.Length; i++) if (values[i] is DBNull) values[i] = null;
                await sink.RowAsync(values, ct);
            }
            return GoldReadOutcome.Done;
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            log.LogWarning(ex, "Gold 테이블을 읽지 못했어요. table={Table}", table);
            return GoldReadOutcome.ReadFailed;
        }
    }
}
