using System.Security.Cryptography;
using System.Text.Json;

namespace Maps.Api.Integrations;

/// <summary>Projects verified review links into a version-scoped, non-executable handoff.</summary>
public static class ColumnMappingDelivery
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    static IEnumerable<TargetMappingRule> Links(TargetMappingSnapshot snapshot) =>
        snapshot.Rules.Where(r => r.MigrationAction != "EXCLUDE");

    internal static string Revision(TargetMappingSnapshot snapshot)
    {
        // Only review content and the actual link transforms are inputs. Object keys depend on this digest.
        var bytes = JsonSerializer.SerializeToUtf8Bytes(new
        {
            snapshot, transforms = Links(snapshot).Select(r => new { mappingId = r.ApprovalId, transform = Transform(r) }).ToArray(),
        }, Json);
        return Convert.ToHexStringLower(SHA256.HashData(bytes));
    }

    public static byte[] Build(Guid customerId, Guid batchId, string targetVersion, Guid targetDecisionId,
        string structureFingerprint, string targetFingerprint, TargetMappingSnapshot snapshot,
        string mappingRevision, string targetModelObjectKey, string targetModelSha256)
    {
        if (!TargetMappingDelivery.IsTypeProfileHash(snapshot.Source.TypeProfileSha256))
            throw new TargetStoreException("Invalid column mapping type profile hash.");
        // Exclusions remain in the existing complete review artifact.
        var links = Links(snapshot).ToArray();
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

    internal static bool HasResolvedTransform(TargetMappingRule rule) => ResolveTransform(rule).operation is not null;

    static (string? operation, object body) ResolveTransform(TargetMappingRule rule)
    {
        string? operation = null;
        string? sourceFormat = null;
        if (rule.MigrationAction == "APPLY" && string.IsNullOrWhiteSpace(rule.CodeMappingRule))
        {
            var text = rule.TransformationRule?.Trim();
            var copy = rule.ProcessType == "COPY" && MappingReviewTransform.AllowsIdentity(rule.TargetDataType);
            if (copy && (string.IsNullOrEmpty(text) || text == "COPY"))
                operation = "identity";
            else if (!string.IsNullOrEmpty(text) && (copy || rule.ProcessType == "FORMAT"))
            {
                try
                {
                    using var doc = JsonDocument.Parse(text);
                    var root = doc.RootElement;
                    if (copy && root.ValueKind == JsonValueKind.Object &&
                        root.EnumerateObject().Select(p => p.Name).Distinct().Count() == root.EnumerateObject().Count() &&
                        root.TryGetProperty("op", out var op) && op.ValueKind == JsonValueKind.String &&
                        root.EnumerateObject().All(p => p.Name is "op" or "args"))
                    {
                        var hasArgs = root.TryGetProperty("args", out var args);
                        if ((op.GetString() is "COPY" or "identity") &&
                            (!hasArgs || (args.ValueKind == JsonValueKind.Object && !args.EnumerateObject().Any())))
                            operation = "identity";
                    }
                    else if (rule.ProcessType == "FORMAT" &&
                        MappingReviewTransform.TryReadFormatRule(root, rule.TargetDataType, out var dateOperation, out var format) &&
                        format is not null)
                    {
                        operation = dateOperation;
                        sourceFormat = format;
                    }
                }
                catch (JsonException) { /* Malformed legacy review rules stay unresolved. */ }
            }
        }
        return (operation, new
        {
            operation,
            argumentState = operation is null ? "unresolved" : "provided",
            reasonCode = operation is null ? "transform_arguments_unresolved" : "none",
            args = new
            {
                sourceFormat,
                constantValue = (object?)null,
                valueMap = (object?)null,
                codeGroupId = (string?)null,
            },
        });
    }

    static object Transform(TargetMappingRule rule) => ResolveTransform(rule).body;
}
