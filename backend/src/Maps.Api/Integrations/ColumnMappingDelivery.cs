using System.Text.Json;

namespace Maps.Api.Integrations;

/// <summary>Projects verified review links into a version-scoped, non-executable handoff.</summary>
public static class ColumnMappingDelivery
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static byte[] Build(Guid customerId, Guid batchId, string targetVersion, Guid targetDecisionId,
        string structureFingerprint, string targetFingerprint, TargetMappingSnapshot snapshot,
        string mappingRevision, string targetModelObjectKey, string targetModelSha256)
    {
        // Exclusions remain in the existing complete review artifact.
        var links = snapshot.Rules.Where(r => r.MigrationAction != "EXCLUDE").ToArray();
        if (links.Any(r => r.ApprovalId == Guid.Empty || string.IsNullOrWhiteSpace(r.SourceColumn) ||
            string.IsNullOrWhiteSpace(r.TargetTableId) || string.IsNullOrWhiteSpace(r.TargetColumnId) ||
            string.IsNullOrWhiteSpace(r.TargetTable) || string.IsNullOrWhiteSpace(r.TargetColumn) ||
            r.SourceSystemId != snapshot.Source.SystemId || r.SourceTableId != snapshot.Source.TableId) ||
            links.Select(r => r.ApprovalId).Distinct().Count() != links.Length)
            throw new TargetStoreException("Invalid column mapping links.");

        return JsonSerializer.SerializeToUtf8Bytes(new
        {
            schemaVersion = "maps-column-mapping-delivery-1",
            customerId, batchId, executionAllowed = false,
            targetRef = new
            {
                targetVersion, targetDecisionId, targetModelId = (string?)null,
                structureFingerprint, targetFingerprint, targetModelObjectKey, targetModelSha256,
            },
            mappingRef = new
            {
                mappingReleaseId = (string?)null, mappingRevision,
                mappingResultVersion = snapshot.ResultVersion,
                mappingResultFingerprint = snapshot.ResultFingerprint,
            },
            source = new
            {
                sourceSystem = snapshot.Source.SourceSystem, sourceTable = snapshot.Source.SourceTable,
                sourceSchemaId = snapshot.Source.SchemaId, sourceSchemaSha256 = snapshot.Source.SchemaHash,
                sourceSchemaRevision = snapshot.Source.SchemaRevision, typeProfileSha256 = snapshot.Source.TypeProfileSha256,
                fileId = snapshot.Source.FileId,
                sourceFile = (string?)null,
            },
            linkKey = "tableId+columnId",
            linkScope = "targetVersion",
            mappings = links.Select(r => new
            {
                mappingId = r.ApprovalId, r.SourceColumnId, r.SourceColumn,
                r.SourceDataType, r.TargetTableId, r.TargetTable, r.TargetColumnId,
                r.TargetColumn, r.TargetDataType, transform = Transform(r),
            }).ToArray(),
        }, Json);
    }

    static object Transform(TargetMappingRule rule)
    {
        string? operation = null;
        string? sourceFormat = null;
        var reason = "transform_arguments_unresolved";
        if (rule.MigrationAction == "APPLY" && string.IsNullOrWhiteSpace(rule.CodeMappingRule))
        {
            var text = rule.TransformationRule?.Trim();
            if (rule.ProcessType == "COPY" && (string.IsNullOrEmpty(text) || text == "COPY"))
                operation = "identity";
            else if (!string.IsNullOrEmpty(text))
            {
                try
                {
                    using var doc = JsonDocument.Parse(text);
                    var root = doc.RootElement;
                    if (root.ValueKind == JsonValueKind.Object &&
                        root.EnumerateObject().Select(p => p.Name).Distinct().Count() == root.EnumerateObject().Count() &&
                        root.TryGetProperty("op", out var op) && op.ValueKind == JsonValueKind.String &&
                        root.EnumerateObject().All(p => p.Name is "op" or "args"))
                    {
                        var hasArgs = root.TryGetProperty("args", out var args);
                        if (rule.ProcessType == "COPY" && (op.GetString() is "COPY" or "identity") &&
                            (!hasArgs || (args.ValueKind == JsonValueKind.Object && !args.EnumerateObject().Any())))
                            operation = "identity";
                        else if (rule.ProcessType == "FORMAT" && (op.GetString() is "parse_date" or "parse_timestamp") &&
                            hasArgs && args.ValueKind == JsonValueKind.Object &&
                            args.EnumerateObject().Count() == 1 && args.TryGetProperty("format", out var format) &&
                            format.ValueKind == JsonValueKind.String && format.GetString() is { Length: > 0 and <= 40 } value &&
                            System.Text.RegularExpressions.Regex.IsMatch(value, @"\A[yMdHhmsSaZXxz'\-/:.\s]{1,40}\z"))
                        {
                            operation = op.GetString();
                            sourceFormat = value;
                        }
                    }
                }
                catch (JsonException)
                {
                    reason = "transform_rule_not_structured";
                }
            }
        }
        if (operation is not null) reason = "none";
        return new
        {
            operation,
            argumentState = operation is null ? "unresolved" : "provided",
            reasonCode = reason,
            args = new
            {
                sourceFormat,
                constantValue = (object?)null,
                valueMap = (object?)null,
                codeGroupId = (string?)null,
            },
        };
    }
}
