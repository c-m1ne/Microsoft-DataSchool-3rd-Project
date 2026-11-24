using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Azure.Identity;
using Azure.Storage.Blobs;
using Maps.Api.Data;
using Maps.Api.Endpoints;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Integrations;

public sealed record TargetModelDeliveryResult(string State, string Code);

// A Target design artifact, not a mapping release. No Source rows, mapping rules,
// execution request, or DQ/Gold operation is produced here.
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
        var container = new BlobServiceClient(location.ServiceUri, new DefaultAzureCredential())
            .GetBlobContainerClient(location.Container);
        return new(new BlobJsonObjectStore(container, location.Prefix), new BlobJsonObjectReader(container, location.Prefix));
    }

    static TargetModelDeliveryResult Hold(string code) => new("hold", code);
    static string Digest(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    public async Task<TargetModelDeliveryResult> PublishAsync(Guid batchId, MapsDbContext db,
        ITargetDocumentReader targets, CancellationToken ct)
    {
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId &&
            b.FinishedAt == null && b.RejectedAt == null, ct);
        if (batch is null) return Hold("target_delivery_batch_not_open");
        var active = await db.Decisions.AsNoTracking().Where(d => d.BatchId == batchId &&
            d.Stage == TargetEndpoints.StageTarget && d.Action == TargetEndpoints.Confirm && d.RevertedByDecisionId == null)
            .SingleOrDefaultAsync(ct);
        if (active is null) return Hold("target_delivery_not_confirmed");
        var target = await ConfirmedTargetReader.ReadAsync(batch, active, targets, ct);
        if (target is null || !TargetEndpoints.Id(target.Version)) return Hold("target_delivery_document_unverified");
        var design = await TargetDesignSelectionStore.ReadDesignAsync(batch, active, target, targets, ct);
        if (design is null || design.Tables.Any(t => t.Columns is null || t.PrimaryKeyColumnId is null))
            return Hold("target_delivery_design_metadata_required");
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
        var document = JsonSerializer.SerializeToUtf8Bytes(new
        {
            schemaVersion = "maps-target-model-delivery-1",
            customerId = batch.CompanyId, batchId, targetVersion = target.Version,
            targetDecisionId = active.Id, structureFingerprint = target.StructureFingerprint,
            targetFingerprint = target.DocumentFingerprint,
            executionAllowed = false, tables, tableOrder = order,
            constants = design.Policy?.Constants,
        }, Json);
        if (document.Length > MaxBytes) return Hold("target_delivery_too_large");

        async Task<bool> StillCurrent()
        {
            var latest = await db.Decisions.AsNoTracking().Where(d => d.BatchId == batchId &&
                d.Stage == TargetEndpoints.StageTarget && d.Action == TargetEndpoints.Confirm && d.RevertedByDecisionId == null)
                .SingleOrDefaultAsync(ct);
            if (latest is null || latest.Id != active.Id || latest.Target != active.Target || latest.Note != active.Note ||
                !await db.Batches.AsNoTracking().AnyAsync(b => b.Id == batchId && b.CompanyId == batch.CompanyId &&
                    b.FinishedAt == null && b.RejectedAt == null, ct)) return false;
            var verified = await ConfirmedTargetReader.ReadAsync(batch, latest, targets, ct);
            return verified is not null && verified.DocumentFingerprint == target.DocumentFingerprint;
        }

        if (!await StillCurrent()) return Hold("target_delivery_confirmation_changed");
        var root = $"customers/{batch.CompanyId:D}/projects/{batchId:D}";
        var key = $"{root}/target_model/{target.Version}/{active.Id:D}.json";
        var receiptKey = $"{root}/target_model_receipt/{target.Version}/{active.Id:D}.json";
        await writer.PutAsync(key, document, ct);
        var readback = await reader.GetAsync(key, ct);
        if (readback is null || !readback.AsSpan().SequenceEqual(document)) return Hold("target_delivery_readback_failed");
        if (!await StillCurrent()) return Hold("target_delivery_confirmation_changed");
        var receipt = JsonSerializer.SerializeToUtf8Bytes(new
        {
            schemaVersion = "maps-target-model-delivery-receipt-1",
            targetVersion = target.Version, targetDecisionId = active.Id,
            objectKey = key, sha256 = Digest(document), executionAllowed = false,
        }, Json);
        await writer.PutAsync(receiptKey, receipt, ct);
        var pinned = await reader.GetAsync(receiptKey, ct);
        if (pinned is null || !pinned.AsSpan().SequenceEqual(receipt)) return Hold("target_delivery_receipt_failed");
        if (!await StillCurrent()) return Hold("target_delivery_confirmation_changed");
        return new("stored", "target_delivery_verified");
    }
}
