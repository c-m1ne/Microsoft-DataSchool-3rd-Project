using System.Text.Json;
using System.Text.Json.Serialization;

namespace Maps.Api.Integrations;

// These choices are retained by the existing authenticated Target confirmation.
// Source labels are explicit contract labels, not a fabricated Silver location.
public sealed record Stage12SourceBinding(string SystemId, string TableId, string FileId,
    string SchemaRevision, string SourceSystem, string SourceTable);
public sealed record Stage12TableSourceBinding(string TargetTableId, string FileId);
public sealed record Stage12DesignColumnSource(string TargetTableId, string TargetColumnId, string FileId,
    string SourceColumnName, int SourceColumnPosition);
public sealed record Stage12TargetPolicy(string[]? TableOrder, Stage12ConstantRule[]? Constants,
    Stage12SourceBinding[]? Sources,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Stage12TableSourceBinding[]? TableSources = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Stage12DesignColumnSource[]? DesignColumnSources = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SourceJoinPlan? Join = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] MultiSourceMappingApproval? Mapping = null);

public sealed record SourceJoinKey(string Name, int Position);
public sealed record SourceJoinEdge(string ReferenceFileId, SourceJoinKey BaseKey, SourceJoinKey ReferenceKey,
    string Kind, string Cardinality);
public sealed record SourceJoinPlan(string SchemaVersion, string BaseFileId, string Comparison, SourceJoinEdge[] Edges)
{
    public const string Version = "maps.source-join.v1";

    public bool IsValid(IReadOnlyCollection<Stage12SourceBinding> sources)
    {
        var selected = sources.Select(source => source.FileId).ToHashSet(StringComparer.Ordinal);
        if (SchemaVersion != Version || Comparison != "exact" || selected.Count is < 2 or > 32 ||
            BaseFileId is null || !selected.Remove(BaseFileId) || Edges is null || Edges.Length != selected.Count)
            return false;

        return Edges.All(edge => edge is not null && edge.ReferenceFileId is not null &&
            selected.Remove(edge.ReferenceFileId) && edge.Kind is "LEFT" or "INNER" &&
            edge.Cardinality is "N:1" or "1:1" && ValidKey(edge.BaseKey) && ValidKey(edge.ReferenceKey));
    }

    static bool ValidKey(SourceJoinKey? key) => key is { Position: >= 1 and <= 64, Name.Length: >= 1 and <= 256 } &&
        !string.IsNullOrWhiteSpace(key.Name) && key.Name == key.Name.Trim() && !key.Name.Any(char.IsControl);
}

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
        if (policy.TableSources is { } links)
        {
            if (links.Any(link => link is null || !tables.Contains(link.TargetTableId) || !sources.Any(s => s.FileId == link.FileId)) ||
                links.Select(link => (link.TargetTableId, link.FileId)).Distinct().Count() != links.Length ||
                !links.Select(link => link.TargetTableId).ToHashSet(StringComparer.Ordinal).SetEquals(tables)) return false;
            if (policy.DesignColumnSources is null && links.Length != tables.Count) return false;
        }
        if (policy.DesignColumnSources is { } provenance)
        {
            var expected = columns.Select(c => (c.TableId, c.ColumnId)).ToHashSet();
            if (tables.Count != 1 || sources.Length < 2 || sources.Length > 32 ||
                policy.TableSources is not { } exact || exact.Length != sources.Length ||
                !exact.Select(link => link.FileId).ToHashSet(StringComparer.Ordinal).SetEquals(sources.Select(s => s.FileId)) ||
                provenance.Length != expected.Count || provenance.Length is < 1 or > 64 ||
                provenance.Any(p => p is null || !Text(p.SourceColumnName) || p.SourceColumnPosition is < 1 or > 64 ||
                    !exact.Any(link => link.TargetTableId == p.TargetTableId && link.FileId == p.FileId)) ||
                !provenance.Select(p => (p.TargetTableId, p.TargetColumnId)).ToHashSet().SetEquals(expected) ||
                provenance.Select(p => (p.FileId, p.SourceColumnPosition)).Distinct().Count() != provenance.Length) return false;
        }
        if (policy.Join is not null && (policy.DesignColumnSources is null || !policy.Join.IsValid(sources))) return false;
        if (policy.Mapping is { } mapping && (policy.Join is null || !Hash(mapping.EvidenceDigest) ||
            !MultiSourceMapping.ValidShape(mapping.Rules, columns.Select(c => c.ColumnId), sources))) return false;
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
