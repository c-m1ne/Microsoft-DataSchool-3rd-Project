// 2026-11-28(Sat) [integrated review binds every approved rule to exact source evidence] validate and project the reviewed plan.
using System.Text.Json;
using System.Text.RegularExpressions;
using Maps.Api.Domain;
using Maps.Api.Endpoints;

namespace Maps.Api.Integrations;

public sealed record MultiSourceMappingRule(string TargetColumnId, string? FileId, SourceJoinKey? Source,
    string Operation, JsonElement Args);
public sealed record MultiSourceMappingApproval(string EvidenceDigest, MultiSourceMappingRule[] Rules);
public sealed record MultiSourceSilverPin(MappingReviewEvidence Silver, string TypeProfileSha256);
public sealed record MultiSourceRelease(SourceJoinPlan Join, MultiSourceSilverPin[] Inputs);

internal static class MultiSourceMapping
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    static readonly Regex PhysicalName = new(@"\A[A-Za-z_][A-Za-z0-9_]{0,127}\z", RegexOptions.CultureInvariant);

    public static bool ValidShape(MultiSourceMappingRule[]? rules, IEnumerable<string> targetColumnIds,
        IEnumerable<Stage12SourceBinding> sources)
    {
        var expected = targetColumnIds.ToHashSet(StringComparer.Ordinal);
        var ids = sources.Select(source => source.FileId).ToHashSet(StringComparer.Ordinal);
        return rules is not null && rules.Length == expected.Count && rules.All(rule =>
            rule is not null && expected.Remove(rule.TargetColumnId) && rule.Args.ValueKind == JsonValueKind.Object &&
            (rule.Operation == "exclude" ? rule.FileId is null && rule.Source is null && !rule.Args.EnumerateObject().Any()
                : rule.Operation is "identity" or "cast" or "parse_date" or "parse_timestamp" or "parse_boolean" &&
                  rule.FileId is not null && ids.Contains(rule.FileId) && rule.Source is { Position: >= 1 and <= 64, Name.Length: > 0 and <= 256 }));
    }

    public static async Task<MultiSourceSilverPin[]?> ReadPinsAsync(Batch batch, Stage12TargetPolicy policy,
        ISourceSchemaReader schemas, MappingReviewEvidenceReader reader, CancellationToken ct)
    {
        var selected = new Dictionary<string, SourceSchemaView>(StringComparer.Ordinal);
        foreach (var binding in policy.Sources ?? [])
        {
            var source = await BronzeSourceEndpoints.CurrentViewAsync(batch.Id, binding.FileId, schemas, ct);
            if (source?.State != SourceSchemaEvaluator.Ready || source.Revision != binding.SchemaRevision ||
                !TargetMappingDelivery.IsTypeProfileHash(source.TypeProfileSha256)) return null;
            selected.Add(binding.FileId, source);
        }
        var pins = await reader.ReadSelectedAsync(batch, selected, ct);
        return pins?.Select(pin => new MultiSourceSilverPin(pin, selected[pin.FileId].TypeProfileSha256!)).ToArray();
    }

    public static string Digest<T>(T value) =>
        MappingExecutionInput.Sha256(JsonSerializer.SerializeToUtf8Bytes(value, Json));

    public static Projection? Project(TargetStructure structure, TargetDesignSelectionStore.StoredDesign design,
        MultiSourceMappingRule[] rules)
    {
        var table = structure.Tables.Single();
        var selection = design.Tables.Single();
        if (design.Policy?.Constants is { Length: > 0 } || !PhysicalName.IsMatch(table.TableId) || selection.KeyPolicy is not { } keyPolicy ||
            keyPolicy.Strategy != "FROM_SOURCE" || selection.Columns is null || !ValidShape(rules,
                table.Columns.Select(column => column.ColumnId), design.Policy?.Sources ?? [])) return null;

        var columns = new List<Dictionary<string, object>>();
        var mappings = new List<object>();
        var validations = new List<object>();
        var mappedById = rules.ToDictionary(rule => rule.TargetColumnId, StringComparer.Ordinal);
        foreach (var column in table.Columns)
        {
            if (!PhysicalName.IsMatch(column.Name)) return null;
            var physical = selection.Columns.Single(item => item.ColumnId == column.ColumnId);
            var pk = selection.PrimaryKeyColumnId == column.ColumnId;
            var (type, length) = ExecutionPackageContent.Physical(physical.DataType);
            var entry = new Dictionary<string, object> { ["name"] = column.Name, ["type"] = type, ["nullable"] = !pk };
            if (pk) entry["key_role"] = "PK";
            columns.Add(entry);
            var mapping = mappedById[column.ColumnId];
            if (mapping.Operation == "exclude")
            {
                if (pk) return null;
                continue;
            }
            var args = EngineArgs(mapping.Operation, mapping.Args, physical.DataType, type);
            if (args is null || mapping.Source is null || mapping.FileId is null) return null;
            // An outer-joined reference can be absent while the target key is mandatory.
            if (pk && design.Policy!.Join!.Edges.Any(edge => edge.ReferenceFileId == mapping.FileId && edge.Kind == "LEFT"))
                return null;
            var alias = $"source_{Guid.Parse(mapping.FileId):N}_{mapping.Source.Position}";
            mappings.Add(new { target_table = table.TableId, target_column = column.Name, source_column = alias,
                transform = new { op = mapping.Operation, args } });
            if (length is not null)
                validations.Add(new { target = $"{table.TableId}.{column.Name}", rule = "max_length",
                    args = new { max = length }, on_fail = "QUARANTINE_ROW" });
        }
        if (mappings.Count == 0) return null;
        return new(new { name = table.TableId, columns,
            key_policy = new { strategy = keyPolicy.Strategy, on_duplicate_in_batch = keyPolicy.OnDuplicateInBatch } },
            mappings, validations);
    }

    static object? EngineArgs(string op, JsonElement args, string physicalType, string engineType)
    {
        var properties = args.EnumerateObject().ToArray();
        switch (op)
        {
            case "identity" when properties.Length == 0 && MappingReviewTransform.AllowsIdentity(physicalType):
                return new Dictionary<string, string>();
            case "cast" when properties.Length == 0 && engineType is "INT" or "LONG" or "DOUBLE":
                return new { to = engineType };
            case "parse_date" or "parse_timestamp":
                if (properties.Length != 1 || properties[0].Name != "sourceFormat") return null;
                var rule = JsonSerializer.SerializeToElement(new { op, args = new { format = properties[0].Value } });
                return MappingReviewTransform.TryReadFormatRule(rule, physicalType, out _, out var format) && format is not null
                    ? new { format } : null;
            case "parse_boolean" when engineType == "BOOLEAN":
                if (properties.Length != 1 || properties[0].Name != "valueMap" ||
                    properties[0].Value.ValueKind != JsonValueKind.Object) return null;
                var values = properties[0].Value.EnumerateObject().ToArray();
                return values.Length is > 0 and <= 64 && values.Select(value => value.Name).Distinct().Count() == values.Length &&
                    values.All(value => value.Name.Length is > 0 and <= 128 && value.Name == value.Name.Trim() &&
                        !value.Name.Any(char.IsControl) && value.Value.ValueKind is JsonValueKind.True or JsonValueKind.False)
                    ? new { mapping = properties[0].Value } : null;
            default: return null;
        }
    }

    internal sealed record Projection(object Table, IReadOnlyList<object> Mappings, IReadOnlyList<object> Validations);
}
