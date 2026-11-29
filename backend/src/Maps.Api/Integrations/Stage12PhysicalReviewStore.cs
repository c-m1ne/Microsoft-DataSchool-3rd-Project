using System.Diagnostics.CodeAnalysis;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Azure.Identity;
using Azure.Storage.Blobs;
using Maps.Api.Data;
using Maps.Api.Endpoints;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Integrations;

public sealed record Stage12PhysicalReviewReceipt(string ObjectKey, string Sha256);

/// <summary>
/// An optional immutable physical review sidecar. Only a trusted server caller may
/// supply confirmed Target identity, reviewed source-free columns and Source inventory.
/// This is not a browser DTO, an authorization provider or an execution release.
/// </summary>
public sealed class Stage12PhysicalReviewStore(IJsonObjectStore writer, IJsonObjectReader reader, bool allowWrites = false)
{
    const string Schema = "maps-stage12-physical-review-1";
    const int MaxBytes = 4 * 1024 * 1024;
    const string ReceiptSchema = "maps-stage12-physical-review-receipt-1";
    const int MaxReceiptBytes = 16 * 1024;
    static readonly Regex NamePattern = new(@"\A[A-Za-z_][A-Za-z0-9_]{0,127}\z", RegexOptions.CultureInvariant);
    static readonly Regex HashPattern = new(@"\A[0-9a-f]{64}\z", RegexOptions.CultureInvariant);
    static readonly Regex TypePattern = new(@"\A[A-Za-z][A-Za-z0-9_]*(?:\s*\(\s*(?:[0-9]+|MAX)(?:\s*,\s*[0-9]+)?\s*\))?\z", RegexOptions.CultureInvariant | RegexOptions.IgnoreCase);
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        MaxDepth = 16,
    };

    /// <summary>Resolve the existing OneLake result location for physical Target delivery.
    /// ADLS is never accepted as a fallback when OneLake delivery is explicitly selected.</summary>
    public static MappingResultLocation? ResolveOneLakeLocation(IConfiguration settings)
    {
        if (!string.Equals(settings["Stage12PhysicalReview:Backend"]?.Trim(), "onelake", StringComparison.OrdinalIgnoreCase) ||
            !string.Equals(settings["MappingResultStore:Backend"]?.Trim(), "onelake", StringComparison.OrdinalIgnoreCase))
            return null;
        var location = MappingResultLocations.Resolve(settings);
        if (location is null || !location.Prefix.Split('/').All(part =>
            Regex.IsMatch(part, @"\A[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}\z")))
            return null;
        return location;
    }

    /// <summary>Creates only a physical Target store. Logical Target confirmation stays in ADLS.
    /// The OneLake option reuses the configured Fabric workspace, lakehouse and Files prefix;
    /// it has its own write gate, independent of mapping-result publication.
    /// Constructing the client does not contact storage or trigger a pipeline.</summary>
    public static Stage12PhysicalReviewStore? Create(IConfiguration settings)
    {
        var backend = settings["Stage12PhysicalReview:Backend"]?.Trim();
        if (string.Equals(backend, "onelake", StringComparison.OrdinalIgnoreCase))
        {
            var location = ResolveOneLakeLocation(settings);
            if (location is null) return null;
            var oneLake = new BlobServiceClient(location.ServiceUri, OperationTimeouts.CreateCredential(), OperationTimeouts.CreateBlobOptions())
                .GetBlobContainerClient(location.Container);
            return new(new BlobJsonObjectStore(oneLake, location.Prefix), new BlobJsonObjectReader(oneLake, location.Prefix),
                settings.GetValue<bool>("Stage12PhysicalReview:AllowWrites"));
        }
        if (!string.IsNullOrEmpty(backend) && !backend.Equals("adls", StringComparison.OrdinalIgnoreCase)) return null;
        var account = settings["Storage:AccountName"];
        var container = settings["TargetStore:Container"];
        var prefix = settings["TargetStore:Prefix"];
        if (account is null || !Regex.IsMatch(account, @"\A[a-z0-9]{3,24}\z") ||
            string.IsNullOrWhiteSpace(container) || string.IsNullOrWhiteSpace(prefix)) return null;
        var normalized = prefix.Trim('/');
        if (normalized.Length == 0 || normalized.Split('/').Any(part => part is "." or ".." ||
            !Regex.IsMatch(part, @"\A[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}\z"))) return null;
        var blobs = new BlobServiceClient(new Uri($"https://{account}.blob.core.windows.net"),
            OperationTimeouts.CreateCredential(), OperationTimeouts.CreateBlobOptions()).GetBlobContainerClient(container);
        return new(new BlobJsonObjectStore(blobs, normalized), new BlobJsonObjectReader(blobs, normalized),
            settings.GetValue<bool>("Stage12PhysicalReview:AllowWrites") && settings.GetValue<bool>("TargetStore:AllowWrites"));
    }

    // Separate storage DTO deliberately has no relationship fields.
    sealed record StoredColumn(string TableId, string ColumnId, string TableName, string ColumnName,
        string DataType, string Key, string Nullable, string Description);
    sealed record Document(string SchemaVersion, Guid CustomerId, Guid BatchId, string TargetVersion,
        string StructureFingerprint, string TargetFingerprint, Guid TargetDecisionId,
        string SourceInventoryHash, string SourceFreeTargetsHash, StoredColumn[] Columns, string[] TableOrder, Stage12ConstantRule[] Constants);

    sealed record StoredReceipt(string SchemaVersion, Guid CustomerId, Guid BatchId, string TargetVersion,
        string StructureFingerprint, string TargetFingerprint, Guid TargetDecisionId, string ObjectKey, string Sha256);

    static void Require([DoesNotReturnIf(false)] bool condition, string code)
    {
        if (!condition) throw new InvalidOperationException(code);
    }

    static bool Present(string? value) => !string.IsNullOrWhiteSpace(value) && !value.Any(char.IsControl);
    static bool Hash(string? value) => value is not null && HashPattern.IsMatch(value);
    static string Digest(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    static string ObjectKey(Guid customerId, Guid batchId, ConfirmedTarget target, Guid decisionId)
    {
        Require(customerId != Guid.Empty && batchId != Guid.Empty && decisionId != Guid.Empty &&
            TargetEndpoints.Id(target.Version) && Hash(target.StructureFingerprint) && Hash(target.DocumentFingerprint),
            "stage12_physical_invalid_scope");
        return $"customers/{customerId:D}/projects/{batchId:D}/target_physical_review/{target.Version}/{decisionId:D}.json";
    }

    static string ReceiptKey(Guid customerId, Guid batchId, ConfirmedTarget target, Guid decisionId)
    {
        _ = ObjectKey(customerId, batchId, target, decisionId);
        return $"customers/{customerId:D}/projects/{batchId:D}/target_physical_review_receipt/{target.Version}/{decisionId:D}.json";
    }

    static StoredReceipt ReceiptDocument(Guid customerId, Guid batchId, ConfirmedTarget target,
        Guid decisionId, Stage12PhysicalReviewReceipt receipt)
    {
        Require(receipt.ObjectKey == ObjectKey(customerId, batchId, target, decisionId) &&
            Hash(receipt.Sha256), "stage12_physical_receipt_mismatch");
        return new(ReceiptSchema, customerId, batchId, target.Version, target.StructureFingerprint,
            target.DocumentFingerprint, decisionId, receipt.ObjectKey, receipt.Sha256);
    }

    // A receipt is a separate immutable object in the trusted Target store.
    // It is not a signature, an independent SQL audit anchor, or execution authority.
    async Task PinReceiptAsync(Guid customerId, Guid batchId, ConfirmedTarget target, Guid decisionId,
        Stage12PhysicalReviewReceipt receipt, CancellationToken ct)
    {
        Require(allowWrites, "stage12_physical_writes_disabled");
        var bytes = JsonSerializer.SerializeToUtf8Bytes(ReceiptDocument(customerId, batchId, target, decisionId, receipt), Json);
        Require(bytes.Length <= MaxReceiptBytes, "stage12_physical_receipt_too_large");
        await writer.PutAsync(ReceiptKey(customerId, batchId, target, decisionId), bytes, ct);
        var stored = await ReadPinnedReceiptAsync(customerId, batchId, target, decisionId, ct);
        Require(stored == receipt, "stage12_physical_receipt_mismatch");
    }

    /// <summary>Loads a server-created receipt using the confirmed scope, never a browser-supplied path or hash.</summary>
    public async Task<Stage12PhysicalReviewReceipt> ReadPinnedReceiptAsync(Guid customerId, Guid batchId,
        ConfirmedTarget target, Guid decisionId, CancellationToken ct)
    {
        var bytes = await reader.GetAsync(ReceiptKey(customerId, batchId, target, decisionId), ct);
        Require(bytes is not null && bytes.Length > 0 && bytes.Length <= MaxReceiptBytes,
            "stage12_physical_receipt_unavailable");
        StoredReceipt? stored;
        try { stored = JsonSerializer.Deserialize<StoredReceipt>(bytes!, Json); }
        catch (JsonException) { throw new InvalidOperationException("stage12_physical_receipt_invalid"); }
        Require(stored is not null, "stage12_physical_receipt_invalid");
        var receipt = new Stage12PhysicalReviewReceipt(stored!.ObjectKey, stored.Sha256);
        var expected = ReceiptDocument(customerId, batchId, target, decisionId, receipt);
        Require(JsonSerializer.SerializeToUtf8Bytes(expected, Json).AsSpan().SequenceEqual(bytes!),
            "stage12_physical_receipt_mismatch");
        return receipt;
    }

    internal static bool Compatible(string logical, string physical)
    {
        if (physical.Length > 128 || !TypePattern.IsMatch(physical)) return false;
        var type = string.Concat(physical.Where(c => !char.IsWhiteSpace(c))).ToUpperInvariant();
        var root = type.Split('(')[0];
        var args = type.Contains('(') ? type[(root.Length + 1)..^1].Split(',') : Array.Empty<string>();
        static bool Positive(string value, int max) => int.TryParse(value, out var number) && number > 0 && number <= max;
        // Design metadata acceptance does not grant Gold execution compatibility.
        if (root is "VARCHAR" or "VARCHAR2" or "NVARCHAR" or "CHAR" or "NCHAR")
            return logical == "string" && args.Length == 1 &&
                (Positive(args[0], root is "VARCHAR2" or "NVARCHAR" or "NCHAR" ? 4000 : 8000) || ((root is "VARCHAR" or "NVARCHAR") && args[0] == "MAX"));
        if (root is "DECIMAL" or "NUMERIC" or "NUMBER")
            return logical == "decimal" && args.Length is 1 or 2 && Positive(args[0], 38) &&
                (args.Length == 1 || (int.TryParse(args[1], out var scale) && scale >= 0 && scale <= int.Parse(args[0])));
        if (root == "DATETIME2" && args.Length == 1)
            return logical == "datetime" && int.TryParse(args[0], out var precision) && precision is >= 0 and <= 7;
        if (args.Length != 0) return false;
        return logical switch
        {
            "string" => root is "STRING" or "TEXT",
            "integer" => root is "INT" or "INTEGER" or "BIGINT" or "SMALLINT" or "TINYINT" or "LONG",
            "decimal" => root is "DOUBLE" or "FLOAT" or "REAL",
            "date" => root == "DATE",
            "datetime" => root is "DATETIME" or "DATETIME2" or "TIMESTAMP",
            "boolean" => root is "BIT" or "BOOLEAN" or "BOOL",
            _ => false,
        };
    }

    static bool Scalar(JsonElement? value) => value.HasValue && (value.Value.ValueKind switch
    {
        JsonValueKind.String => (value.Value.GetString()?.Length ?? 0) <= 4096,
        JsonValueKind.Number => value.Value.TryGetDecimal(out _),
        JsonValueKind.True or JsonValueKind.False => true,
        _ => false,
    });

    static Document Validate(Guid customerId, Guid batchId, ConfirmedTarget target, Guid decisionId,
        Stage12PhysicalSnapshot snapshot, IReadOnlyList<Stage12SourceColumn> sources,
        IReadOnlySet<(string TableId, string ColumnId)> sourceFreeTargets)
    {
        _ = ObjectKey(customerId, batchId, target, decisionId);
        Require(snapshot.TargetVersion == target.Version && snapshot.TargetFingerprint == target.DocumentFingerprint &&
            snapshot.TargetDecisionId == decisionId, "stage12_physical_stale_review");
        Require(snapshot.Columns is not null && snapshot.TableOrder is not null && snapshot.Constants is not null &&
            snapshot.Columns.Count > 0 && target.Columns.Count == snapshot.Columns.Count,
            "stage12_physical_incomplete_review");
        var logical = target.Columns.ToDictionary(c => (c.TableId, c.ColumnId));
        var keys = new HashSet<(string, string)>();
        var columns = new List<StoredColumn>();
        foreach (var c in snapshot.Columns)
        {
            Require(c is not null && TargetEndpoints.Id(c.TableId) && TargetEndpoints.Id(c.ColumnId), "stage12_physical_invalid_column");
            var key = (c!.TableId, c.ColumnId);
            Require(logical.TryGetValue(key, out var expected) && keys.Add(key), "stage12_physical_unknown_or_duplicate_column");
            // The current confirm body uses the physical table name as tableId, and the physical column name as name.
            Require(c.TableName == c.TableId && c.ColumnName == expected!.Name && NamePattern.IsMatch(c.TableName) &&
                NamePattern.IsMatch(c.ColumnName) && c.DataType is not null && Compatible(expected.DataType, c.DataType) &&
                c.Key is "" or "PK" && c.Nullable is "Y" or "N" && c.Description is not null && c.Description.Length <= 4096 &&
                c.ReferencedTableId is null && c.ReferencedColumnId is null,
                "stage12_physical_invalid_column");
            columns.Add(new(c.TableId, c.ColumnId, c.TableName, c.ColumnName, c.DataType, c.Key, c.Nullable, c.Description));
        }
        var tables = columns.GroupBy(c => c.TableId).ToDictionary(g => g.Key, g => g.ToArray());
        Require(tables.Keys.Distinct(StringComparer.OrdinalIgnoreCase).Count() == tables.Count &&
            snapshot.TableOrder.Count == tables.Count && snapshot.TableOrder.ToHashSet(StringComparer.Ordinal).SetEquals(tables.Keys),
            "stage12_physical_invalid_order");
        foreach (var table in tables.Values)
        {
            var pk = table.Where(c => c.Key == "PK").ToArray();
            Require(pk.Length == 1 && pk[0].Nullable == "N" &&
                table.Select(c => c.ColumnName).Distinct(StringComparer.OrdinalIgnoreCase).Count() == table.Length,
                "stage12_physical_invalid_pk");
        }
        var model = columns.ToDictionary(c => (c.TableId, c.ColumnId));
        // Current logical confirmation permits an empty term only for a new column.
        // Require complete coverage as well as independent trusted source-free evidence.
        Require(sourceFreeTargets.SetEquals(logical.Where(kv => kv.Value.TermId == "").Select(kv => kv.Key)),
            "stage12_physical_invalid_source_free_evidence");
        Require(sources.Count > 0 && sources.All(s => s is not null && Present(s.SystemId) && Present(s.TableId) && Present(s.ColumnId) &&
            Present(s.SourceSystem) && Present(s.SourceTable) && Present(s.SourceColumn) && Present(s.SourceDataType)) &&
            sources.Select(s => (s.SystemId, s.TableId, s.ColumnId)).Distinct().Count() == sources.Count,
            "stage12_physical_source_inventory_required");
        var sourceTables = sources.Select(s => (s.SystemId, s.TableId)).ToHashSet();
        var constantKeys = new HashSet<(string, string, string, string)>();
        var covered = new HashSet<(string, string)>();
        foreach (var c in snapshot.Constants)
        {
            Require(c is not null && sourceTables.Contains((c.SystemId, c.TableId)) && Scalar(c.Value),
                "stage12_physical_constant_invalid");
            var key = (c!.TargetTableId, c.TargetColumnId);
            Require(sourceFreeTargets.Contains(key) && model.TryGetValue(key, out var dest) && dest.Key == "" &&
                constantKeys.Add((c.SystemId, c.TableId, c.TargetTableId, c.TargetColumnId)), "stage12_physical_constant_binding_invalid");
            covered.Add(key);
        }
        Require(sourceFreeTargets.Where(k => model[k].Key == "").All(covered.Contains), "stage12_physical_constant_required");
        var sourceHash = Digest(JsonSerializer.SerializeToUtf8Bytes(sources.OrderBy(s => s.SystemId, StringComparer.Ordinal)
            .ThenBy(s => s.TableId, StringComparer.Ordinal).ThenBy(s => s.ColumnId, StringComparer.Ordinal).ToArray(), Json));
        var freeHash = Digest(JsonSerializer.SerializeToUtf8Bytes(sourceFreeTargets.OrderBy(k => k.TableId, StringComparer.Ordinal)
            .ThenBy(k => k.ColumnId, StringComparer.Ordinal).Select(k => new { k.TableId, k.ColumnId }).ToArray(), Json));
        // Canonical order for rows and constants; explicitly reviewed table order is never changed.
        return new(Schema, customerId, batchId, target.Version, target.StructureFingerprint,
            target.DocumentFingerprint, decisionId, sourceHash, freeHash,
            columns.OrderBy(c => c.TableId, StringComparer.Ordinal).ThenBy(c => c.ColumnId, StringComparer.Ordinal).ToArray(),
            snapshot.TableOrder.ToArray(), snapshot.Constants.OrderBy(c => c.SystemId, StringComparer.Ordinal)
                .ThenBy(c => c.TableId, StringComparer.Ordinal).ThenBy(c => c.TargetTableId, StringComparer.Ordinal)
                .ThenBy(c => c.TargetColumnId, StringComparer.Ordinal).ToArray());
    }

    /// <summary>Conditional creation only. A changed review requires a new approved Target revision.</summary>
    public async Task<Stage12PhysicalReviewReceipt> SaveAsync(Guid customerId, Guid batchId, ConfirmedTarget target,
        Guid decisionId, Stage12PhysicalSnapshot snapshot, IReadOnlyList<Stage12SourceColumn> sources,
        IReadOnlySet<(string TableId, string ColumnId)> sourceFreeTargets, CancellationToken ct)
    {
        Require(allowWrites, "stage12_physical_writes_disabled");
        var key = ObjectKey(customerId, batchId, target, decisionId);
        var document = Validate(customerId, batchId, target, decisionId, snapshot, sources, sourceFreeTargets);
        var bytes = JsonSerializer.SerializeToUtf8Bytes(document, Json);
        Require(bytes.Length <= MaxBytes, "stage12_physical_document_too_large");
        await writer.PutAsync(key, bytes, ct);
        return new(key, Digest(bytes));
    }

    /// <summary>Resolves the scope and confirmed identity from the current server state.
    /// The caller still authenticates the reviewer and supplies verified Source evidence.
    /// The receipt is pinned only after read-back verification. A concurrent revocation may leave
    /// orphan objects; downstream callers must resolve the active confirmation again.</summary>
    public async Task<Stage12PhysicalReviewReceipt> SaveForActiveTargetAsync(Guid batchId, MapsDbContext db,
        ITargetDocumentReader targets, Stage12PhysicalSnapshot snapshot, IReadOnlyList<Stage12SourceColumn> sources,
        IReadOnlySet<(string TableId, string ColumnId)> sourceFreeTargets, CancellationToken ct)
    {
        Require(allowWrites, "stage12_physical_writes_disabled");
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId &&
            b.FinishedAt == null && b.RejectedAt == null, ct);
        Require(batch is not null, "stage12_batch_not_open");
        var active = await db.Decisions.AsNoTracking().Where(d => d.BatchId == batchId &&
            d.Stage == TargetEndpoints.StageTarget && d.Action == TargetEndpoints.Confirm && d.RevertedByDecisionId == null)
            .SingleOrDefaultAsync(ct);
        Require(active is not null, "stage12_target_not_confirmed");
        var target = await ConfirmedTargetReader.ReadAsync(batch!, active!, targets, ct);
        Require(target is not null, "stage12_target_document_unverified");
        var receipt = await SaveAsync(batch!.CompanyId, batchId, target!, active!.Id, snapshot, sources, sourceFreeTargets, ct);
        var current = await db.Decisions.AsNoTracking().Where(d => d.BatchId == batchId &&
            d.Stage == TargetEndpoints.StageTarget && d.Action == TargetEndpoints.Confirm && d.RevertedByDecisionId == null)
            .SingleOrDefaultAsync(ct);
        Require(current is not null && current.Id == active.Id && current.Target == active.Target && current.Note == active.Note &&
            await db.Batches.AsNoTracking().AnyAsync(b => b.Id == batchId && b.CompanyId == batch.CompanyId &&
                b.FinishedAt == null && b.RejectedAt == null, ct), "stage12_physical_confirmation_changed");
        var verified = await ConfirmedTargetReader.ReadAsync(batch, current!, targets, ct);
        Require(verified is not null && verified.DocumentFingerprint == target.DocumentFingerprint,
            "stage12_physical_confirmation_changed");
        _ = await ReadAsync(batch.CompanyId, batchId, target, active.Id, receipt, sources, sourceFreeTargets, ct);
        await PinReceiptAsync(batch.CompanyId, batchId, target, active.Id, receipt, ct);
        // The same active confirmation must still exist after both objects have been written.
        var final = await db.Decisions.AsNoTracking().Where(d => d.BatchId == batchId &&
            d.Stage == TargetEndpoints.StageTarget && d.Action == TargetEndpoints.Confirm && d.RevertedByDecisionId == null)
            .SingleOrDefaultAsync(ct);
        Require(final is not null && final.Id == active.Id && final.Target == active.Target && final.Note == active.Note &&
            await db.Batches.AsNoTracking().AnyAsync(b => b.Id == batchId && b.CompanyId == batch.CompanyId &&
                b.FinishedAt == null && b.RejectedAt == null, ct), "stage12_physical_confirmation_changed");
        return receipt;
    }

    /// <summary>Requires a server-retained receipt, not a digest supplied by the browser.</summary>
    public async Task<Stage12PhysicalSnapshot> ReadAsync(Guid customerId, Guid batchId, ConfirmedTarget target,
        Guid decisionId, Stage12PhysicalReviewReceipt receipt, IReadOnlyList<Stage12SourceColumn> sources,
        IReadOnlySet<(string TableId, string ColumnId)> sourceFreeTargets, CancellationToken ct)
    {
        var key = ObjectKey(customerId, batchId, target, decisionId);
        Require(receipt.ObjectKey == key && Hash(receipt.Sha256), "stage12_physical_receipt_mismatch");
        var bytes = await reader.GetAsync(key, ct);
        Require(bytes is not null && bytes.Length <= MaxBytes && Digest(bytes) == receipt.Sha256, "stage12_physical_document_unverified");
        var doc = JsonSerializer.Deserialize<Document>(bytes!, Json);
        Require(doc is not null && doc.SchemaVersion == Schema && doc.CustomerId == customerId && doc.BatchId == batchId &&
            doc.StructureFingerprint == target.StructureFingerprint && doc.Columns is not null && doc.TableOrder is not null &&
            doc.Constants is not null && doc.Columns.All(c => c is not null), "stage12_physical_document_mismatch");
        var snapshot = new Stage12PhysicalSnapshot(doc!.TargetVersion, doc.TargetFingerprint, doc.TargetDecisionId,
            doc.Columns.Select(c => new Stage12PhysicalColumn(c.TableId, c.ColumnId, c.TableName, c.ColumnName,
                c.DataType, c.Key, c.Nullable, c.Description)).ToArray(), doc.TableOrder, doc.Constants);
        var validated = Validate(customerId, batchId, target, decisionId, snapshot, sources, sourceFreeTargets);
        Require(JsonSerializer.SerializeToUtf8Bytes(validated, Json).AsSpan().SequenceEqual(bytes!), "stage12_physical_noncanonical_document");
        return snapshot;
    }

    /// <summary>Server-side resume path: loads the receipt from trusted storage, then uses the existing approval/DQ gate.
    /// A pinned receipt is not approval and cannot replace result, Source, Silver or DQ validation.</summary>
    public async Task<Dictionary<string, object?>> PreparePinnedMappingInputAsync(Guid batchId, MapsDbContext db,
        IMappingAuthority authority, ITargetDocumentReader targets, IMappingResultReader results,
        ISourceSchemaReader schemaReader, IReadOnlyList<Stage12SourceColumn> sources,
        IReadOnlySet<(string TableId, string ColumnId)> sourceFreeTargets, IReadOnlyDictionary<string, object?> manifest,
        int mappingVersion, string? idGenerationStrategy, CancellationToken ct)
    {
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId &&
            b.FinishedAt == null && b.RejectedAt == null, ct);
        Require(batch is not null, "stage12_batch_not_open");
        var active = await db.Decisions.AsNoTracking().Where(d => d.BatchId == batchId &&
            d.Stage == TargetEndpoints.StageTarget && d.Action == TargetEndpoints.Confirm && d.RevertedByDecisionId == null)
            .SingleOrDefaultAsync(ct);
        Require(active is not null, "stage12_target_not_confirmed");
        var target = await ConfirmedTargetReader.ReadAsync(batch!, active!, targets, ct);
        Require(target is not null, "stage12_target_document_unverified");
        var receipt = await ReadPinnedReceiptAsync(batch!.CompanyId, batchId, target!, active!.Id, ct);
        return await PrepareMappingInputAsync(batchId, db, authority, targets, results, schemaReader, receipt,
            sources, sourceFreeTargets, manifest, mappingVersion, idGenerationStrategy, ct);
    }

    /// <summary>Read the active Target and pinned physical review, then reuse the existing approval/DQ gate.</summary>
    public async Task<Dictionary<string, object?>> PrepareMappingInputAsync(Guid batchId, MapsDbContext db,
        IMappingAuthority authority, ITargetDocumentReader targets, IMappingResultReader results,
        ISourceSchemaReader schemaReader, Stage12PhysicalReviewReceipt receipt, IReadOnlyList<Stage12SourceColumn> sources,
        IReadOnlySet<(string TableId, string ColumnId)> sourceFreeTargets, IReadOnlyDictionary<string, object?> manifest,
        int mappingVersion, string? idGenerationStrategy, CancellationToken ct)
    {
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId && b.FinishedAt == null && b.RejectedAt == null, ct);
        Require(batch is not null, "stage12_batch_not_open");
        var active = await TargetEndpoints.ActiveAsync(db, batchId, ct);
        Require(active is not null, "stage12_target_not_confirmed");
        var target = await ConfirmedTargetReader.ReadAsync(batch!, active!, targets, ct);
        Require(target is not null, "stage12_target_document_unverified");
        var snapshot = await ReadAsync(batch!.CompanyId, batchId, target!, active!.Id, receipt, sources, sourceFreeTargets, ct);
        return await Stage12MappingInputBuilder.ReadAsync(batchId, db, authority, targets, results, schemaReader,
            sources, snapshot, manifest, mappingVersion, idGenerationStrategy, ct);
    }
}
