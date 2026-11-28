// 2026-11-28(Sat) [legacy delivery has one source] use a separately versioned reviewed delivery for JOIN releases.
using System.Text.Json;
using Maps.Api.Domain;
using Maps.Api.Endpoints;

namespace Maps.Api.Integrations;

internal static class MultiSourceDelivery
{
    const string TargetVersion = "maps-multi-source-target-model-1";
    const string MappingVersion = "maps-multi-source-column-mapping-1";
    const string ReceiptVersion = "maps-multi-source-delivery-receipt-1";

    internal sealed record Artifacts(MappingDeliveryReference Reference, (string Key, byte[] Bytes)[] Documents);

    public static async Task<Artifacts?> BuildAsync(Batch batch, Decision decision, ConfirmedTarget target,
        TargetDesignSelectionStore.StoredDesign design, ISourceSchemaReader schemas,
        MappingReviewEvidenceReader evidence, CancellationToken ct)
    {
        if (target.Structure is not { } structure ||
            design.Policy is not { Join: { } join, Mapping: { } approval }) return null;
        var pins = await MultiSourceMapping.ReadPinsAsync(batch, design.Policy, schemas, evidence, ct);
        if (pins is null || MultiSourceMapping.Digest(pins) != approval.EvidenceDigest) return null;
        var projection = MultiSourceMapping.Project(structure, design, approval.Rules);
        if (projection is null) return null;
        var release = new MultiSourceRelease(join, pins);
        var baseSource = pins.Single(pin => pin.Silver.FileId == join.BaseFileId);
        var resultFingerprint = MultiSourceMapping.Digest(approval.Rules);
        var mappingRevision = MultiSourceMapping.Digest(new { decision.Id, resultFingerprint, release });
        var prefix = $"customers/{batch.CompanyId:D}/projects/{batch.Id:D}";
        var path = $"{target.Version}/{decision.Id:D}/mapping-{mappingRevision}.json";
        var modelKey = $"{prefix}/target_model/{path}";
        var mappingKey = $"{prefix}/column_mapping/{path}";
        var receiptKey = $"{prefix}/column_mapping_receipt/{path}";

        var model = JsonSerializer.SerializeToUtf8Bytes(new
        {
            schemaVersion = TargetVersion, executionAllowed = false, customerId = batch.CompanyId, batchId = batch.Id,
            targetVersion = target.Version, targetDecisionId = decision.Id, targetFingerprint = target.DocumentFingerprint,
            target.StructureFingerprint, mappingRevision, table = projection.Table,
            physicalColumns = design.Tables.Single().Columns, targetColumns = structure.Tables.Single().Columns,
        }, MultiSourceMapping.Json);
        var modelHash = MappingExecutionInput.Sha256(model);
        var mapping = JsonSerializer.SerializeToUtf8Bytes(new
        {
            schemaVersion = MappingVersion, executionAllowed = false, customerId = batch.CompanyId, batchId = batch.Id,
            targetVersion = target.Version, targetDecisionId = decision.Id, targetFingerprint = target.DocumentFingerprint,
            mappingRevision, resultFingerprint, targetModelSha256 = modelHash, sourceJoin = release,
            reviewedRules = approval.Rules, sourceToTarget = projection.Mappings, validations = projection.Validations,
        }, MultiSourceMapping.Json);
        var mappingHash = MappingExecutionInput.Sha256(mapping);
        var receipt = JsonSerializer.SerializeToUtf8Bytes(new
        {
            schemaVersion = ReceiptVersion, executionAllowed = false, mappingRevision,
            targetModelObjectKey = modelKey, targetModelSha256 = modelHash,
            objectKey = mappingKey, sha256 = mappingHash,
        }, MultiSourceMapping.Json);

        var source = baseSource.Silver;
        return new(new(batch.CompanyId, batch.Id, source.FileId, target.Version, decision.Id,
            target.DocumentFingerprint, target.StructureFingerprint, mappingRevision, target.Version, resultFingerprint,
            modelKey, modelHash, mappingKey, mappingHash, receiptKey, MappingExecutionInput.Sha256(receipt),
            source.SourceSchemaId, source.SourceSchemaSha256, baseSource.TypeProfileSha256, release),
            [(modelKey, model), (mappingKey, mapping), (receiptKey, receipt)]);
    }

    public static JsonElement? ExpectedPackage(Guid releaseId, MappingExecutionInput input, JsonElement model,
        JsonElement mapping, JsonElement receipt)
    {
        var d = input.Delivery;
        var basePins = d.MultiSource?.Inputs.Where(pin => pin.Silver.FileId == d.FileId).Take(2).ToArray();
        if (basePins is not { Length: 1 } || basePins[0].Silver != input.Silver || basePins[0].TypeProfileSha256 != d.TypeProfileSha256 ||
            input.Silver.BatchId != d.BatchId.ToString("D") || input.Silver.SourceSchemaId != d.SourceSchemaId ||
            input.Silver.SourceSchemaSha256 != d.SourceSchemaSha256 || d.MultiSource?.Join.BaseFileId != d.FileId) return null;
        static string? Text(JsonElement node, string key) => node.GetProperty(key).GetString();
        if (Text(model, "schemaVersion") != TargetVersion || Text(mapping, "schemaVersion") != MappingVersion ||
            Text(receipt, "schemaVersion") != ReceiptVersion ||
            new[] { model, mapping, receipt }.Any(node => node.GetProperty("executionAllowed").ValueKind != JsonValueKind.False ||
                Text(node, "mappingRevision") != d.MappingRevision) ||
            new[] { model, mapping }.Any(node => Text(node, "customerId") != d.CustomerId.ToString("D") ||
                Text(node, "batchId") != d.BatchId.ToString("D") || Text(node, "targetVersion") != d.TargetVersion ||
                Text(node, "targetDecisionId") != d.TargetDecisionId.ToString("D") ||
                Text(node, "targetFingerprint") != d.TargetFingerprint) ||
            Text(model, "structureFingerprint") != d.StructureFingerprint || Text(mapping, "resultFingerprint") != d.MappingResultFingerprint ||
            Text(mapping, "targetModelSha256") != d.TargetModelSha256 || Text(receipt, "objectKey") != d.ColumnMappingObjectKey ||
            Text(receipt, "sha256") != d.ColumnMappingSha256 || Text(receipt, "targetModelObjectKey") != d.TargetModelObjectKey ||
            Text(receipt, "targetModelSha256") != d.TargetModelSha256 ||
            !JsonElement.DeepEquals(mapping.GetProperty("sourceJoin"), JsonSerializer.SerializeToElement(d.MultiSource, MultiSourceMapping.Json)))
            return null;

        return JsonSerializer.SerializeToElement(new
        {
            package_type = "mapping_release_package",
            plan_schema_version = "1.1",
            mapping_release_id = releaseId.ToString("D"),
            mapping_revision = d.MappingRevision,
            engine = new { min_engine_version = "0.1.0", transform_registry_version = "0.1.0" },
            target_model = new { target_model_id = d.TargetDecisionId.ToString("D"), revision = d.TargetFingerprint,
                tables = new[] { model.GetProperty("table") } },
            mapping_plan = new
            {
                source_schema_ref = new { schema_id = d.SourceSchemaId, sha256 = d.SourceSchemaSha256 },
                type_inference_ref = new { type_profile_sha256 = d.TypeProfileSha256 },
                source_to_target = mapping.GetProperty("sourceToTarget"), validations = mapping.GetProperty("validations"),
            },
            source_join = mapping.GetProperty("sourceJoin"),
        });
    }
}
