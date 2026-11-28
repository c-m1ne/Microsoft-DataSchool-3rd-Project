using System.Text.Json;
using System.Text.RegularExpressions;

namespace Maps.Api.Integrations;

/// <summary>Checks the executable projection against the backend's pinned delivery objects.</summary>
internal static class ExecutionPackageContent
{
    static readonly Regex Bounded = new(@"\A(VARCHAR2?|NVARCHAR)\(([1-9][0-9]{0,3})\)\z", RegexOptions.CultureInvariant);

    static string? Text(JsonElement value, string key) => value.GetProperty(key).GetString();

    internal static (string Type, int? Length) Physical(string? type)
    {
        var bounded = Bounded.Match(type ?? "");
        if (bounded.Success && int.TryParse(bounded.Groups[2].Value, out var length) &&
            length <= (bounded.Groups[1].Value == "VARCHAR" ? 8000 : 4000)) return ("STRING", length);
        return (type switch
        {
            "TEXT" or "STRING" => "STRING",
            "INTEGER" or "INT" => "INT",
            "BIGINT" or "LONG" => "LONG",
            "BIT" or "BOOL" or "BOOLEAN" => "BOOLEAN",
            "DATETIME" or "TIMESTAMP" => "TIMESTAMP",
            "DATE" or "DOUBLE" => type,
            _ => throw new JsonException("Unsupported delivery type."),
        }, null);
    }

    public static bool Matches(Guid releaseId, MappingExecutionInput input, JsonElement package,
        JsonElement target, JsonElement mapping, JsonElement receipt)
    {
        if (input.Delivery.MultiSource is not null)
        {
            var multi = MultiSourceDelivery.ExpectedPackage(releaseId, input, target, mapping, receipt);
            return multi is { } expectedMulti && HasUniqueKeys(package) && JsonElement.DeepEquals(expectedMulti, package);
        }
        var d = input.Delivery;
        var s = input.Silver;
        var result = mapping.GetProperty("mappingRef");
        var source = mapping.GetProperty("source");
        if (s.BatchId != d.BatchId.ToString("D") || s.FileId != d.FileId ||
            s.SourceSchemaId != d.SourceSchemaId || s.SourceSchemaSha256 != d.SourceSchemaSha256 ||
            Text(source, "sourceSchemaRevision") != s.SourceRevision ||
            Text(source, "fileId") != d.FileId || Text(source, "sourceSchemaId") != d.SourceSchemaId ||
            Text(source, "sourceSchemaSha256") != d.SourceSchemaSha256 || Text(source, "typeProfileSha256") != d.TypeProfileSha256 ||
            Text(target, "customerId") != d.CustomerId.ToString("D") || Text(target, "batchId") != s.BatchId ||
            Text(mapping, "customerId") != d.CustomerId.ToString("D") || Text(mapping, "batchId") != s.BatchId ||
            Text(target, "targetVersion") != d.TargetVersion || Text(target, "targetDecisionId") != d.TargetDecisionId.ToString("D") ||
            Text(target, "targetFingerprint") != d.TargetFingerprint || Text(target, "structureFingerprint") != d.StructureFingerprint ||
            Text(target, "mappingRevision") != d.MappingRevision || Text(result, "mappingRevision") != d.MappingRevision ||
            Text(target, "mappingResultVersion") != d.MappingResultVersion || Text(result, "mappingResultVersion") != d.MappingResultVersion ||
            Text(target, "mappingResultFingerprint") != d.MappingResultFingerprint || Text(result, "mappingResultFingerprint") != d.MappingResultFingerprint ||
            Text(receipt, "objectKey") != d.ColumnMappingObjectKey || Text(receipt, "sha256") != d.ColumnMappingSha256 ||
            Text(receipt, "targetModelObjectKey") != d.TargetModelObjectKey || Text(receipt, "targetModelSha256") != d.TargetModelSha256)
            return false;

        var tables = new List<Dictionary<string, object>>();
        var types = new Dictionary<(string? Table, string? Column), string>();
        var validations = new List<object>();
        foreach (var table in target.GetProperty("tables").EnumerateArray())
        {
            var name = Text(table, "tableName");
            var columns = new List<Dictionary<string, object>>();
            foreach (var column in table.GetProperty("columns").EnumerateArray())
            {
                var columnName = Text(column, "columnName")!;
                var (type, length) = Physical(Text(column, "dataType"));
                types.Add((name, columnName), type);
                var projected = new Dictionary<string, object> { ["name"] = columnName, ["type"] = type, ["nullable"] = Text(column, "nullable") == "Y" };
                if (Text(column, "key") == "PK") projected["key_role"] = "PK";
                columns.Add(projected);
                if (length is not null)
                    validations.Add(new { target = $"{name}.{columnName}", rule = "max_length", args = new { max = length }, on_fail = "QUARANTINE_ROW" });
            }
            var projectedTable = new Dictionary<string, object> { ["name"] = name!, ["columns"] = columns };
            if (table.TryGetProperty("keyPolicy", out var policy) && policy.ValueKind != JsonValueKind.Null)
                projectedTable["key_policy"] = new { strategy = Text(policy, "strategy"), on_duplicate_in_batch = Text(policy, "onDuplicateInBatch") };
            tables.Add(projectedTable);
        }

        var mappings = new List<object>();
        foreach (var link in mapping.GetProperty("mappings").EnumerateArray())
        {
            var table = Text(link, "targetTable");
            var column = Text(link, "targetColumn");
            if (!types.TryGetValue((table, column), out var type)) return false;
            var transform = link.GetProperty("transform");
            var args = transform.GetProperty("args");
            var operation = Text(transform, "operation");
            if (Text(transform, "argumentState") != "provided") return false;
            object engineArgs = operation switch
            {
                "identity" => new Dictionary<string, string>(),
                "parse_date" or "parse_timestamp" => new { format = Text(args, "sourceFormat") },
                "parse_boolean" => new { mapping = args.GetProperty("valueMap") },
                "cast" => new { to = type },
                _ => throw new JsonException("Unsupported delivery transform."),
            };
            mappings.Add(new { target_table = table, target_column = column, source_column = Text(link, "sourceColumn"),
                transform = new { op = operation, args = engineArgs } });
        }
        if (tables.Count == 0 || mappings.Count == 0) return false;

        var expected = JsonSerializer.SerializeToElement(new
        {
            package_type = "mapping_release_package",
            plan_schema_version = "1.0",
            mapping_release_id = releaseId.ToString("D"),
            mapping_revision = d.MappingRevision,
            engine = new { min_engine_version = "0.1.0", transform_registry_version = "0.1.0" },
            target_model = new { target_model_id = d.TargetDecisionId.ToString("D"), revision = d.TargetFingerprint, tables },
            mapping_plan = new
            {
                source_schema_ref = new { schema_id = d.SourceSchemaId, sha256 = d.SourceSchemaSha256 },
                type_inference_ref = new { type_profile_sha256 = d.TypeProfileSha256 },
                source_to_target = mappings, validations,
            },
        });
        return HasUniqueKeys(package) && JsonElement.DeepEquals(expected, package);
    }

    static bool HasUniqueKeys(JsonElement node) => node.ValueKind switch
    {
        JsonValueKind.Array => node.EnumerateArray().All(HasUniqueKeys),
        JsonValueKind.Object => node.EnumerateObject().Select(x => x.Name).Distinct(StringComparer.Ordinal).Count() ==
            node.EnumerateObject().Count() && node.EnumerateObject().All(x => HasUniqueKeys(x.Value)),
        _ => true,
    };
}
