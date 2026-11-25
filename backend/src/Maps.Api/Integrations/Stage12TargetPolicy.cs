using System.Text.Json;
using System.Text.Json.Serialization;

namespace Maps.Api.Integrations;

// These choices are retained by the existing authenticated Target confirmation.
// Source labels are explicit contract labels, not a fabricated Silver location.
public sealed record Stage12SourceBinding(string SystemId, string TableId, string FileId,
    string SchemaRevision, string SourceSystem, string SourceTable);
public sealed record Stage12TableSourceBinding(string TargetTableId, string FileId);
public sealed record Stage12TargetPolicy(string[]? TableOrder, Stage12ConstantRule[]? Constants,
    Stage12SourceBinding[]? Sources,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Stage12TableSourceBinding[]? TableSources = null);

public static class Stage12TargetPolicyValidator
{
    static bool Text(string? value) => !string.IsNullOrWhiteSpace(value) && value.Length <= 256 &&
        value == value.Trim() && !value.Any(char.IsControl);
    static bool Hash(string? value) => value is { Length: 64 } && value.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');
    static bool Scalar(JsonElement? value) => value.HasValue && (value.Value.ValueKind switch
    {
        JsonValueKind.String => value.Value.GetString() is { Length: <= 4096 },
        JsonValueKind.Number => value.Value.TryGetDecimal(out _),
        JsonValueKind.True or JsonValueKind.False => true,
        _ => false,
    });

    public static bool Valid(Stage12TargetPolicy policy, IReadOnlyList<(string TableId, string ColumnId, string TermId)> columns,
        IReadOnlyList<TargetKeySelection> selections)
    {
        var tables = columns.Select(c => c.TableId).ToHashSet(StringComparer.Ordinal);
        if (policy.TableOrder is not null && (policy.TableOrder.Length != tables.Count ||
            !policy.TableOrder.ToHashSet(StringComparer.Ordinal).SetEquals(tables))) return false;
        var sources = policy.Sources ?? [];
        if (sources.Length > 64 || sources.Any(s => s is null || !Text(s.SystemId) || !Text(s.TableId) ||
            !Text(s.SourceSystem) || !Text(s.SourceTable) || !Guid.TryParseExact(s.FileId, "D", out var file) ||
            file.ToString("D") != s.FileId || file == Guid.Empty || !Hash(s.SchemaRevision)) ||
            sources.Select(s => (s.SystemId, s.TableId)).Distinct().Count() != sources.Length ||
            sources.Select(s => s.FileId).Distinct().Count() != sources.Length ||
            sources.Select(s => (s.SourceSystem, s.SourceTable)).Distinct().Count() != sources.Length) return false;
        if (policy.TableSources is { } links &&
            (links.Length != tables.Count || links.Any(link => link is null ||
                !tables.Contains(link.TargetTableId) || !sources.Any(s => s.FileId == link.FileId)) ||
                links.Select(link => link.TargetTableId).Distinct(StringComparer.Ordinal).Count() != links.Length))
            return false;
        var constants = policy.Constants ?? [];
        if (constants.Length > 4096) return false;
        var targets = columns.ToDictionary(c => (c.TableId, c.ColumnId));
        var keys = selections.ToDictionary(s => s.TableId, s => s.PrimaryKeyColumnId);
        var bindings = sources.Select(s => (s.SystemId, s.TableId)).ToHashSet();
        var seen = new HashSet<(string, string, string, string)>();
        foreach (var constant in constants)
        {
            if (constant is null || !bindings.Contains((constant.SystemId, constant.TableId)) ||
                !targets.TryGetValue((constant.TargetTableId, constant.TargetColumnId), out var column) ||
                column.TermId != "" || !keys.TryGetValue(column.TableId, out var key) || key == column.ColumnId ||
                !Scalar(constant.Value) ||
                !seen.Add((constant.SystemId, constant.TableId, constant.TargetTableId, constant.TargetColumnId)))
                return false;
        }
        return true;
    }
}
