using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using Maps.Api.Data;
using Maps.Api.Endpoints;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Integrations;

public sealed record MappingDeliveryReference(Guid CustomerId, Guid BatchId, string FileId,
    string TargetVersion, Guid TargetDecisionId, string TargetFingerprint, string StructureFingerprint,
    string MappingRevision, string MappingResultVersion, string MappingResultFingerprint,
    string TargetModelObjectKey, string TargetModelSha256, string ColumnMappingObjectKey, string ColumnMappingSha256,
    string ColumnMappingReceiptObjectKey, string ColumnMappingReceiptSha256,
    string SourceSchemaId, string SourceSchemaSha256, string TypeProfileSha256,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] MultiSourceRelease? MultiSource = null);

public sealed record MappingExecutionInput(MappingDeliveryReference Delivery, MappingReviewEvidence Silver)
{
    public Dictionary<string, string> Request(Guid releaseId) => new(StringComparer.Ordinal)
    {
        ["file_id"] = Delivery.FileId,
        ["batch_id"] = Delivery.BatchId.ToString("D"),
        ["silver_snapshot_id"] = Silver.SilverSnapshotId,
        ["source_schema_id"] = Delivery.SourceSchemaId,
        ["source_schema_sha256"] = Delivery.SourceSchemaSha256,
        ["source_schema_revision"] = Silver.SourceRevision,
        ["dq_run_id"] = Silver.DqRunId,
        ["dq_rule_revision"] = Silver.DqRuleRevision,
        ["mapping_release_id"] = releaseId.ToString("D"),
        ["mapping_revision"] = Delivery.MappingRevision,
        ["target_model_id"] = Delivery.TargetDecisionId.ToString("D"),
        ["target_model_revision"] = Delivery.TargetFingerprint,
        ["idempotency_key"] = releaseId.ToString("D"),
    };

    public static string Sha256(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));
}

public sealed class MappingExecutionEvidence(MapsDbContext db, ITargetDocumentReader targets,
    IMappingAuthority authority, IMappingResultReader results, ISourceSchemaReader schemas,
    MappingReviewEvidenceReader evidence, IConfiguration? settings = null)
{
    public async Task<MappingReviewEvidence?> ReadAsync(MappingDeliveryReference pin, CancellationToken ct)
    {
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == pin.BatchId &&
            b.CompanyId == pin.CustomerId && b.FinishedAt == null && b.RejectedAt == null, ct);
        if (batch is null) return null;

        var decision = await TargetEndpoints.ActiveAsync(db, pin.BatchId, ct);
        if (decision?.Id != pin.TargetDecisionId) return null;
        var target = await ConfirmedTargetReader.ReadAsync(batch, decision, targets, ct);
        if (target is null || target.Version != pin.TargetVersion || target.DocumentFingerprint != pin.TargetFingerprint ||
            target.StructureFingerprint != pin.StructureFingerprint) return null;
        var design = await TargetDesignSelectionStore.ReadDesignAsync(batch, decision, target, targets, ct);
        if (design is null) return null;
        if (pin.MultiSource is { } multi)
        {
            if (settings?.GetValue<bool>("MappingExecution:MultiSourceEnabled") != true) return null;
            var current = await MultiSourceDelivery.BuildAsync(batch, decision, target, design, schemas, evidence, ct);
            return current is not null && JsonElement.DeepEquals(
                JsonSerializer.SerializeToElement(current.Reference, ExecutionReleaseStore.Json),
                JsonSerializer.SerializeToElement(pin, ExecutionReleaseStore.Json))
                ? multi.Inputs.Single(source => source.Silver.FileId == pin.FileId).Silver : null;
        }

        Guid? fileId = null;
        if (TargetSourceBinding.IsIndependentMapping(design))
        {
            if (!Guid.TryParseExact(pin.FileId, "D", out var selectedFileId))
                return null;

            if (TargetSourceBinding.SelectForMapping(design, selectedFileId) is null)
                return null;

            fileId = selectedFileId;
        }

        var mapping = await TargetMappingDelivery.ReadAsync(
            db, batch, decision, target, design,
            authority, targets, results, schemas, ct, fileId);
        if (mapping is null || mapping.ResultVersion != pin.MappingResultVersion ||
            mapping.ResultFingerprint != pin.MappingResultFingerprint || ColumnMappingDelivery.Revision(mapping) != pin.MappingRevision ||
            mapping.Source.FileId != pin.FileId || mapping.Source.SchemaId != pin.SourceSchemaId ||
            mapping.Source.SchemaHash != pin.SourceSchemaSha256 || mapping.Source.TypeProfileSha256 != pin.TypeProfileSha256) return null;
        var source = await BronzeSourceEndpoints.CurrentViewAsync(batch.Id, pin.FileId, schemas, ct);
        if (source is null || source.Revision != mapping.Source.SchemaRevision ||
            source.TypeProfileSha256 != pin.TypeProfileSha256) return null;
        return await evidence.ReadAsync(batch, pin.FileId, source, ct);
    }

    public static MappingExecutionInput Deserialize(string json) =>
        JsonSerializer.Deserialize<MappingExecutionInput>(json, ExecutionReleaseStore.Json)!;
}
