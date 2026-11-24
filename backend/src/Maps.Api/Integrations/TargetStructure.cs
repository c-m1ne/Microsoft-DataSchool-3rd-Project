// 2026-11-23(월) [확정한 타겟 판본의 구조와 지문을 AI 코드와 같은 규칙으로 만들어야 해서] 타겟 구조 · 저장소 인터페이스 · 구조 지문 추가 (저장소 기본 구현은 미연결)
using System.Security.Cryptography;
using System.Text;

namespace Maps.Api.Integrations;

public record TargetColumnDoc(string ColumnId, string Name, string DataType, string TermId);
public record TargetTableDoc(string TableId, string Name, IReadOnlyList<TargetColumnDoc> Columns);
public record TargetStructure(string Version, IReadOnlyList<TargetTableDoc> Tables);
public record TargetScope(string CustomerId, string ProjectId);
public record TargetSaveRequest(TargetScope Scope, string Revision, bool CustomerProvided, TargetStructure Structure,
    string StructureFingerprint, Guid DecisionId, IReadOnlyList<TargetKeySelection>? DesignSelections = null, Stage12TargetPolicy? Stage12Policy = null);

public interface ITargetStore
{
    bool SupportsDesignSelection => false;
    /// <summary>draft, review, confirmed 판본을 차례로 저장한다. confirmed에는 DecisionId를 넣는다. 설정이 없으면 false.</summary>
    Task<bool> SaveConfirmedAsync(TargetSaveRequest request, CancellationToken ct);
}

public class NotConfiguredTargetStore : ITargetStore
{
    public Task<bool> SaveConfirmedAsync(TargetSaveRequest request, CancellationToken ct) => Task.FromResult(false);
}

/// <summary>AI 저장소 contracts.digest와 같은 값을 만든다: 키 정렬, 공백 없는 JSON, 비ASCII 그대로, UTF-8 SHA-256.</summary>
public static class TargetFingerprint
{
    static readonly UTF8Encoding Utf8 = new(false, true);

    // 키 순서는 Python sort_keys와 같게 고정한다(구조의 키는 정해져 있다).
    public static string Canonical(TargetStructure structure)
    {
        var sb = new StringBuilder("{\"tables\":[");
        for (var i = 0; i < structure.Tables.Count; i++)
        {
            if (i > 0) sb.Append(',');
            var table = structure.Tables[i];
            sb.Append("{\"columns\":[");
            for (var j = 0; j < table.Columns.Count; j++)
            {
                if (j > 0) sb.Append(',');
                var column = table.Columns[j];
                sb.Append("{\"column_id\":"); Str(sb, column.ColumnId);
                sb.Append(",\"data_type\":"); Str(sb, column.DataType);
                sb.Append(",\"name\":"); Str(sb, column.Name);
                sb.Append(",\"term_id\":"); Str(sb, column.TermId);
                sb.Append('}');
            }
            sb.Append("],\"name\":"); Str(sb, table.Name);
            sb.Append(",\"table_id\":"); Str(sb, table.TableId);
            sb.Append('}');
        }
        sb.Append("],\"version\":"); Str(sb, structure.Version);
        return sb.Append('}').ToString();
    }

    public static string Compute(TargetStructure structure) =>
        Convert.ToHexStringLower(SHA256.HashData(Utf8.GetBytes(Canonical(structure))));

    // Python json.dumps(ensure_ascii=False)와 같은 이스케이프: 따옴표, 역슬래시, 제어문자만 바꾼다.
    // 2026-11-23(월) [ADLS에 저장하는 문서(CanonicalJson)도 같은 이스케이프를 써야 해서] Str을 internal로 수정
    internal static void Str(StringBuilder sb, string value)
    {
        sb.Append('"');
        foreach (var ch in value)
        {
            switch (ch)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                case '\b': sb.Append("\\b"); break;
                case '\f': sb.Append("\\f"); break;
                default:
                    if (ch < 0x20) sb.Append("\\u").Append(((int)ch).ToString("x4"));
                    else sb.Append(ch);
                    break;
            }
        }
        sb.Append('"');
    }
}
