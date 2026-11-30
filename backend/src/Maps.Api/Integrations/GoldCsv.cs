// 2026-11-30(월) [Gold 테이블을 CSV로 내려받으려고] UTF-8 BOM · 쉼표 · CRLF 형식으로 응답에 바로 쓰는 CSV 작성기 추가
using System.Globalization;
using System.Text;

namespace Maps.Api.Integrations;

public static class GoldCsv
{
    public static string Cell(object? value)
    {
        var text = value switch
        {
            null => "",
            string s => s,
            bool b => b ? "true" : "false",
            DateTime d => d.ToString("yyyy-MM-dd HH:mm:ss.FFFFFFF", CultureInfo.InvariantCulture),
            DateTimeOffset o => o.ToString("yyyy-MM-dd HH:mm:ss.FFFFFFFzzz", CultureInfo.InvariantCulture),
            byte[] bytes => Convert.ToHexString(bytes),
            IFormattable f => f.ToString(null, CultureInfo.InvariantCulture),
            _ => value.ToString() ?? "",
        };
        return text.IndexOfAny([',', '"', '\r', '\n']) >= 0 || text.StartsWith(' ') || text.EndsWith(' ')
            ? "\"" + text.Replace("\"", "\"\"") + "\""
            : text;
    }

    public static string Line(IEnumerable<object?> values) => string.Join(',', values.Select(Cell)) + "\r\n";
}

public sealed class GoldCsvSink(HttpResponse response, string fileName) : IGoldRowSink
{
    const int FlushEvery = 1000;
    StreamWriter? _writer;
    int _rows;

    public bool Started => _writer is not null;

    public async Task BeginAsync(IReadOnlyList<string> columns, CancellationToken ct)
    {
        response.ContentType = "text/csv; charset=utf-8";
        response.Headers.ContentDisposition = $"attachment; filename=\"{fileName}\"";
        // 엑셀에서 한글이 깨지지 않도록 UTF-8 BOM을 먼저 쓴다
        await response.Body.WriteAsync(new byte[] { 0xEF, 0xBB, 0xBF }, ct);
        _writer = new StreamWriter(response.Body, new UTF8Encoding(false), 16 * 1024, leaveOpen: true);
        await _writer.WriteAsync(GoldCsv.Line(columns));
    }

    public async Task RowAsync(object?[] values, CancellationToken ct)
    {
        await _writer!.WriteAsync(GoldCsv.Line(values));
        if (++_rows % FlushEvery == 0) await _writer.FlushAsync(ct);
    }

    public Task FinishAsync() => _writer is null ? Task.CompletedTask : _writer.FlushAsync();
}
