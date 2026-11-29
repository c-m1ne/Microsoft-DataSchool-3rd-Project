using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Azure.Identity;
using Azure.Storage.Blobs;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Endpoints;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Integrations;

public sealed record TargetModelDeliveryResult(string State, string Code, MappingDeliveryReference? Reference = null);

// Target model delivery, optionally enriched with reviewed mapping metadata.
// No execution request, Source data rows, or DQ/Gold operation is produced here.
public sealed class TargetModelDelivery(IJsonObjectStore writer, IJsonObjectReader reader)
{
    static readonly Regex Name = new(@"\A[A-Za-z_][A-Za-z0-9_]{0,127}\z", RegexOptions.CultureInvariant);
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    const int MaxBytes = 4 * 1024 * 1024;

    public static TargetModelDelivery? Create(IConfiguration settings)
    {
        if (!settings.GetValue<bool>("Stage12TargetDelivery:AllowWrites")) return null;
        var location = Stage12PhysicalReviewStore.ResolveOneLakeLocation(settings);
        if (location is null) return null;
        var container = new BlobServiceClient(location.ServiceUri, OperationTimeouts.CreateCredential(), OperationTimeouts.CreateBlobOptions())
            .GetBlobContainerClient(location.Container);
        return new(new BlobJsonObjectStore(container, location.Prefix), new BlobJsonObjectReader(container, location.Prefix));
    }

    static TargetModelDeliveryResult Hold(string code) => new("hold", code);
    static string Digest(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    public Task<TargetModelDeliveryResult> PublishAsync(Guid batchId, MapsDbContext db,
        ITargetDocumentReader targets, CancellationToken ct) =>
        PublishCoreAsync(batchId, db, targets, null, ct);

    public Task<TargetModelDeliveryResult> PublishMappedAsync(Guid batchId, MapsDbContext db,
        ITargetDocumentReader targets, IMappingAuthority authority, IMappingResultReader results,
        ISourceSchemaReader schemas, CancellationToken ct, string? expectedTargetVersion = null,
        MappingReviewEvidenceReader? multiEvidence = null, Guid? fileId = null) =>
        PublishCoreAsync(batchId, db, targets, (batch, decision, target, design) =>
            TargetMappingDelivery.ReadAsync(db, batch, decision, target, design, authority, targets, results, schemas, ct, fileId),
            ct, expectedTargetVersion, multiEvidence is null || fileId is not null ? null : (batch, decision, target, design) =>
                MultiSourceDelivery.BuildAsync(batch, decision, target, design, schemas, multiEvidence, ct));

    async Task<TargetModelDeliveryResult> PublishCoreAsync(Guid batchId, MapsDbContext db,
        ITargetDocumentReader targets,
        Func<Batch, Decision, ConfirmedTarget, TargetDesignSelectionStore.StoredDesign, Task<TargetMappingSnapshot?>>? readMapping,
        CancellationToken ct, string? expectedTargetVersion = null,
        Func<Batch, Decision, ConfirmedTarget, TargetDesignSelectionStore.StoredDesign, Task<MultiSourceDelivery.Artifacts?>>? readMulti = null)
    {
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId &&
            b.FinishedAt == null && b.RejectedAt == null, ct);
        if (batch is null) return Hold("target_delivery_batch_not_open");
        var active = await TargetEndpoints.ActiveAsync(db, batchId, ct);
        if (active is null) return Hold("target_delivery_not_confirmed");
        var target = await ConfirmedTargetReader.ReadAsync(batch, active, targets, ct);
        if (target is null || !TargetEndpoints.Id(target.Version)) return Hold("target_delivery_document_unverified");
        if (expectedTargetVersion is not null && target.Version != expectedTargetVersion)
            return Hold("mapping_execution_evidence_changed");
        var design = await TargetDesignSelectionStore.ReadDesignAsync(batch, active, target, targets, ct);
        if (design is null || design.Tables.Any(t => t.Columns is null || t.PrimaryKeyColumnId is null))
            return Hold("target_delivery_design_metadata_required");
        if (design.Policy?.DesignColumnSources is not null)
        {
            if (readMulti is null) return Hold("multi_source_delivery_not_connected");
            var delivery = await readMulti(batch, active, target, design);
            if (delivery is null) return Hold("multi_source_delivery_evidence_required");
            foreach (var (objectKey, bytes) in delivery.Documents)
            {
                if (bytes.Length > MaxBytes) return Hold("target_delivery_too_large");
                var existing = await reader.GetAsync(objectKey, ct);
                if (existing is null)
                {
                    await writer.PutAsync(objectKey, bytes, ct);
                    existing = await reader.GetAsync(objectKey, ct);
                }
                if (existing is null || !existing.AsSpan().SequenceEqual(bytes)) return Hold("multi_source_delivery_readback_failed");
            }
            var current = await TargetEndpoints.ActiveAsync(db, batchId, ct);
            if (current?.Id != active.Id || (await readMulti(batch, active, target, design))?.Reference.MappingRevision != delivery.Reference.MappingRevision)
                return Hold("target_delivery_confirmation_changed");
            return new("stored", "target_delivery_mapping_verified", delivery.Reference);
        }
        var groups = target.Columns.GroupBy(c => c.TableId).ToArray();
        if (groups.Length == 0 || groups.Length != design.Tables.Count ||
            groups.Select(g => g.Key).Distinct(StringComparer.OrdinalIgnoreCase).Count() != groups.Length ||
            groups.Any(g => !Name.IsMatch(g.Key) || g.Any(c => !Name.IsMatch(c.Name)) ||
                g.Select(c => c.Name).Distinct(StringComparer.OrdinalIgnoreCase).Count() != g.Count()))
            return Hold("target_delivery_invalid_physical_names");
        var selected = design.Tables.ToDictionary(t => t.TableId, StringComparer.Ordinal);
        var tables = groups.Select(g => new
        {
            tableId = g.Key,
            tableName = g.Key,
            columns = g.Select(c =>
            {
                var table = selected[c.TableId];
                var column = table.Columns!.Single(x => x.ColumnId == c.ColumnId);
                var pk = table.PrimaryKeyColumnId == c.ColumnId;
                return new { columnId = c.ColumnId, columnName = c.Name, dataType = column.DataType,
                    key = pk ? "PK" : "", nullable = pk ? "N" : "Y", description = column.LogicalLabel, termId = c.TermId };
            }).ToArray(),
        }).ToArray();
        var order = design.Policy?.TableOrder ?? (groups.Length == 1 ? new[] { groups[0].Key } : null);
        // Preserve explicit design-time constant choices, if present, as metadata only.
        // Missing values and multi-table load order are not fabricated or interpreted as approval.
        var model = new
        {
            schemaVersion = "maps-target-model-delivery-1",
            customerId = batch.CompanyId, batchId, targetVersion = target.Version,
            targetDecisionId = active.Id, structureFingerprint = target.StructureFingerprint,
            targetFingerprint = target.DocumentFingerprint,
            executionAllowed = false, tables, tableOrder = order,
            constants = design.Policy?.Constants,
        };
        TargetMappingSnapshot? mapping = null;
        string? mappingRevision = null;
        if (readMapping is not null)
        {
            mapping = await readMapping(batch, active, target, design);
            if (mapping is null) return Hold("target_delivery_mapping_not_ready");
            mappingRevision = ColumnMappingDelivery.Revision(mapping);
        }
        var document = JsonSerializer.SerializeToUtf8Bytes(model, Json);
        if (mapping is not null)
        {
            var combined = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(document, Json)!;
            combined["schemaVersion"] = JsonSerializer.SerializeToElement("maps-target-model-delivery-2", Json);
            combined["mappingRevision"] = JsonSerializer.SerializeToElement(mappingRevision, Json);
            combined["mappingStatus"] = JsonSerializer.SerializeToElement(mapping.Status, Json);
            combined["mappingResultVersion"] = JsonSerializer.SerializeToElement(mapping.ResultVersion, Json);
            combined["mappingResultFingerprint"] = JsonSerializer.SerializeToElement(mapping.ResultFingerprint, Json);
            combined["mappingSource"] = JsonSerializer.SerializeToElement(mapping.Source, Json);
            combined["mappingReview"] = JsonSerializer.SerializeToElement(new { mapping.ReviewedCount, mapping.RejectedCount, mapping.ReviewedDecisionIds }, Json);
            combined["mappingRules"] = JsonSerializer.SerializeToElement(mapping.Rules, Json);
            if (design.Tables.Any(t => t.KeyPolicy is not null))
            {
                combined["tables"] = JsonSerializer.SerializeToElement(combined["tables"].EnumerateArray().Select(table =>
                {
                    var policy = selected[table.GetProperty("tableId").GetString()!].KeyPolicy;
                    if (policy is null) return table;
                    var fields = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(table, Json)!;
                    fields["keyPolicy"] = JsonSerializer.SerializeToElement(policy, Json);
                    return JsonSerializer.SerializeToElement(fields, Json);
                }).ToArray(), Json);
            }
            document = JsonSerializer.SerializeToUtf8Bytes(combined, Json);
        }
        if (document.Length > MaxBytes) return Hold("target_delivery_too_large");

        async Task<bool> StillCurrent()
        {
            var latest = await TargetEndpoints.ActiveAsync(db, batchId, ct);
            if (latest is null || latest.Id != active.Id || latest.Target != active.Target || latest.Note != active.Note ||
                !await db.Batches.AsNoTracking().AnyAsync(b => b.Id == batchId && b.CompanyId == batch.CompanyId &&
                    b.FinishedAt == null && b.RejectedAt == null, ct)) return false;
            var verified = await ConfirmedTargetReader.ReadAsync(batch, latest, targets, ct);
            if (verified is null || verified.DocumentFingerprint != target.DocumentFingerprint) return false;
            if (readMapping is null) return true;
            var latestDesign = await TargetDesignSelectionStore.ReadDesignAsync(batch, latest, verified, targets, ct);
            if (latestDesign is null) return false;
            var currentMapping = await readMapping(batch, latest, verified, latestDesign);
            return currentMapping is not null && ColumnMappingDelivery.Revision(currentMapping) == mappingRevision;
        }

        var root = $"customers/{batch.CompanyId:D}/projects/{batchId:D}";
        // Keep the original design-only object byte-for-byte compatible. Mapping approval
        // changes create a new content-addressed snapshot under the same Target decision.
        var suffix = mappingRevision is null ? $"{active.Id:D}.json" : $"{active.Id:D}/mapping-{mappingRevision}.json";
        var key = $"{root}/target_model/{target.Version}/{suffix}";
        var receiptKey = $"{root}/target_model_receipt/{target.Version}/{suffix}";
        var targetDigest = Digest(document);
        var receiptModel = new
        {
            schemaVersion = mapping is null ? "maps-target-model-delivery-receipt-1" : "maps-target-model-delivery-receipt-2",
            targetVersion = target.Version, targetDecisionId = active.Id,
            objectKey = key, sha256 = targetDigest, executionAllowed = false,
        };
        var receipt = JsonSerializer.SerializeToUtf8Bytes(receiptModel, Json);
        var objects = new List<(string Key, byte[] Bytes, string ReadbackFailure)>
        {
            (key, document, "target_delivery_readback_failed"),
            (receiptKey, receipt, "target_delivery_receipt_failed"),
        };
        MappingDeliveryReference? reference = null;
        var allExisting = false;
        if (mapping is not null)
        {
            var mappingDocument = ColumnMappingDelivery.Build(batch.CompanyId, batchId, target.Version,
                active.Id, target.StructureFingerprint, target.DocumentFingerprint, mapping, mappingRevision!,
                key, targetDigest);
            if (mappingDocument.Length > MaxBytes) return Hold("column_mapping_delivery_too_large");
            var mappingKey = $"{root}/column_mapping/{target.Version}/{suffix}";
            var mappingReceiptKey = $"{root}/column_mapping_receipt/{target.Version}/{suffix}";
            var mappingReceipt = JsonSerializer.SerializeToUtf8Bytes(new
            {
                schemaVersion = "maps-column-mapping-delivery-receipt-1",
                targetVersion = target.Version, targetDecisionId = active.Id, mappingRevision,
                objectKey = mappingKey, sha256 = Digest(mappingDocument),
                targetModelObjectKey = key, targetModelSha256 = targetDigest,
                executionAllowed = false,
            }, Json);
            if (mappingReceipt.Length > MaxBytes) return Hold("column_mapping_delivery_too_large");
            objects.Add((mappingKey, mappingDocument, "column_mapping_delivery_readback_failed"));
            objects.Add((mappingReceiptKey, mappingReceipt, "column_mapping_delivery_receipt_failed"));
            reference = new(batch.CompanyId, batchId, mapping.Source.FileId, target.Version, active.Id,
                target.DocumentFingerprint, target.StructureFingerprint, mappingRevision!, mapping.ResultVersion,
                mapping.ResultFingerprint, key, targetDigest, mappingKey, Digest(mappingDocument),
                mappingReceiptKey, Digest(mappingReceipt), mapping.Source.SchemaId, mapping.Source.SchemaHash,
                mapping.Source.TypeProfileSha256!);

            // A retry can complete this revision only when its existing bytes match.
            // The writer's conditional create also protects against races after this read.
            allExisting = true;
            foreach (var item in objects)
            {
                var existing = await reader.GetAsync(item.Key, ct);
                if (existing is null) allExisting = false;
                else if (!existing.AsSpan().SequenceEqual(item.Bytes))
                    return Hold("target_delivery_revision_conflict");
            }
        }
        if (receipt.Length > MaxBytes) return Hold("target_delivery_too_large");
        if (!await StillCurrent()) return Hold("target_delivery_confirmation_changed");
        // An immutable revision with all four objects verified needs no repeated write.
        // Incomplete revisions retain the original ordered writes and per-object checks.
        if (allExisting) return new("stored", "target_delivery_mapping_verified", reference);
        foreach (var item in objects)
        {
            await writer.PutAsync(item.Key, item.Bytes, ct);
            var readback = await reader.GetAsync(item.Key, ct);
            if (readback is null || !readback.AsSpan().SequenceEqual(item.Bytes)) return Hold(item.ReadbackFailure);
            if (!await StillCurrent()) return Hold("target_delivery_confirmation_changed");
        }
        return new("stored", mapping is null ? "target_delivery_verified" : "target_delivery_mapping_verified", reference);
    }
}
