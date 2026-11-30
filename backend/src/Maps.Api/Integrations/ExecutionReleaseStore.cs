using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Azure.Identity;
using Azure.Storage.Blobs;
using Maps.Api.Data;
using Maps.Api.Domain;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Integrations;

public sealed class ExecutionReleaseStore(MapsDbContext db, MappingExecutionEvidence evidence)
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    public bool IsSqlBacked => db.Database.IsSqlServer();

    public async Task<MappingExecutionRelease?> CaptureAsync(MappingDeliveryReference delivery, CancellationToken ct)
    {
        var current = await evidence.ReadAsync(delivery, ct);
        if (current is null || !Guid.TryParseExact(delivery.FileId, "D", out var fileId)) return null;
        var input = JsonSerializer.SerializeToUtf8Bytes(new MappingExecutionInput(delivery, current), Json);
        var digest = MappingExecutionInput.Sha256(input);
        Task<MappingExecutionRelease?> Existing() => db.MappingExecutionReleases.AsNoTracking()
            .SingleOrDefaultAsync(row => row.BatchId == delivery.BatchId && row.InputDigest == digest, ct);
        if (await Existing() is { } exists) return exists;

        var release = new MappingExecutionRelease
        {
            Id = Guid.NewGuid(), Version = Guid.NewGuid(), BatchId = delivery.BatchId,
            CustomerId = delivery.CustomerId, FileId = fileId, InputDigest = digest,
            InputJson = Encoding.UTF8.GetString(input), CreatedAt = DateTime.UtcNow,
        };
        db.Add(release);
        return await SaveAsync(release, ct, update: false) ? release : await Existing();
    }

    public Task<MappingExecutionRelease?> FindAsync(Guid batchId, Guid releaseId, CancellationToken ct) =>
        db.MappingExecutionReleases.SingleOrDefaultAsync(row => row.BatchId == batchId && row.Id == releaseId, ct);

    public Task<bool> HasOtherActiveReleaseAsync(Guid batchId, Guid releaseId, CancellationToken ct) =>
        db.MappingExecutionReleases.AsNoTracking().AnyAsync(row =>
            row.BatchId == batchId && row.ActiveBatchId == batchId && row.Id != releaseId, ct);

    public Task<MappingExecutionRelease?> FindOtherActiveReleaseAsync(Guid batchId, Guid releaseId, CancellationToken ct) =>
        db.MappingExecutionReleases.SingleOrDefaultAsync(row =>
            row.BatchId == batchId && row.ActiveBatchId == batchId && row.Id != releaseId, ct);

    public Task<bool> SaveBlockerRetirementAsync(MappingExecutionRelease blocker, MappingExecutionRelease replacement, CancellationToken ct)
    {
        // Include the replacement's original concurrency token in the same atomic SQL save.
        replacement.Version = Guid.NewGuid();
        return SaveAsync(blocker, ct);
    }

    public Task<List<MappingExecutionRelease>> ListAsync(Guid batchId, Guid customerId, CancellationToken ct) =>
        db.MappingExecutionReleases.AsNoTracking().Where(row => row.BatchId == batchId && row.CustomerId == customerId)
            .OrderByDescending(row => row.CreatedAt).ToListAsync(ct);

    public Task<int> SetPreparationJobAsync(Guid releaseId, string pendingCode, string jobId, CancellationToken ct) =>
        db.MappingExecutionReleases.Where(row => row.Id == releaseId && row.DispatchId == null &&
            row.FabricJobId == null && row.PreparationCode == pendingCode)
            .ExecuteUpdateAsync(update => update.SetProperty(row => row.FabricJobId, jobId), ct);

    public Task<int> RecordPreparationFailureAsync(MappingExecutionRelease release, string pendingCode,
        string terminalCode, CancellationToken ct) =>
        db.MappingExecutionReleases.Where(row => row.Id == release.Id && row.Version == release.Version &&
            row.FabricJobId == release.FabricJobId && row.PreparationCode == pendingCode &&
            row.RevokedAt == null && row.PreparedAt == null && row.PackageUri == null && row.PackageSha256 == null &&
            row.ApprovedAt == null && row.ActivatedAt == null && row.DispatchId == null &&
            row.DispatchedAt == null && row.ClaimId == null && row.CompletedAt == null)
            .ExecuteUpdateAsync(update => update.SetProperty(row => row.PreparationCode, terminalCode)
                .SetProperty(row => row.Version, Guid.NewGuid()), ct);

    public Task<int> SetFabricJobAsync(Guid releaseId, Guid dispatchId, string jobId, CancellationToken ct) =>
        db.MappingExecutionReleases.Where(row => row.Id == releaseId && row.DispatchId == dispatchId)
            .ExecuteUpdateAsync(update => update.SetProperty(row => row.FabricJobId, jobId), ct);

    public Task<int> SetGoldJobAsync(Guid releaseId, Guid dispatchId, string jobId, CancellationToken ct) =>
        db.MappingExecutionReleases.Where(row => row.Id == releaseId && row.GoldDispatchId == dispatchId)
            .ExecuteUpdateAsync(update => update.SetProperty(row => row.GoldFabricJobId, jobId), ct);

    public async Task<MappingExecutionInput?> CurrentAsync(MappingExecutionRelease release, CancellationToken ct)
    {
        var input = MappingExecutionEvidence.Deserialize(release.InputJson);
        if (input.Delivery.BatchId != release.BatchId || input.Delivery.CustomerId != release.CustomerId ||
            input.Delivery.FileId != release.FileId.ToString("D") ||
            input.Silver != await evidence.ReadAsync(input.Delivery, ct)) return null;

        return await db.MappingExecutionReleases.AsNoTracking().AnyAsync(row =>
            row.Id == release.Id && row.Version == release.Version, ct) ? input : null;
    }

    public async Task<bool> SaveAsync(MappingExecutionRelease release, CancellationToken ct, bool update = true)
    {
        if (update) release.Version = Guid.NewGuid();
        try
        {
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateException e) when (e is DbUpdateConcurrencyException ||
            e.InnerException is SqlException { Number: 2601 or 2627 })
        {
            db.Entry(release).State = EntityState.Detached;
            return false;
        }
    }
}

public sealed class ExecutionPackageStore(IJsonObjectStore writer, IJsonObjectReader reader, string rootUri)
{
    const int MaxBytes = 4 * 1024 * 1024;
    static readonly Lazy<DefaultAzureCredential> SharedCredential = new(() => new DefaultAzureCredential());
    static readonly UTF8Encoding Utf8 = new(false, true);
    static readonly Regex Digest = new(@"\A[0-9a-f]{64}\z", RegexOptions.CultureInvariant);

    public static ExecutionPackageStore? Create(IConfiguration settings)
    {
        if (!settings.GetValue<bool>("MappingExecution:AllowPackageWrites")) return null;
        var location = Stage12PhysicalReviewStore.ResolveOneLakeLocation(settings);
        if (location is null || !location.Prefix.EndsWith("/Files/pipeline", StringComparison.Ordinal) ||
            location.Prefix.Split('/').Any(p => p is "." or "..")) return null;
        var container = new BlobServiceClient(location.ServiceUri, SharedCredential.Value)
            .GetBlobContainerClient(location.Container);
        var root = $"abfss://{location.Container}@onelake.dfs.fabric.microsoft.com/{location.Prefix}";
        return new(new BlobJsonObjectStore(container, location.Prefix), new BlobJsonObjectReader(container, location.Prefix), root);
    }

    // Read-only verification of the immutable delivery before reserving a Fabric preparation job.
    public async Task<bool> VerifyDeliveryAsync(MappingDeliveryReference delivery, CancellationToken ct)
    {
        var objects = await ReadDeliveryObjectsAsync(delivery, ct);
        return objects.All(bytes => bytes is not null);
    }

    // These independent reads use BlobJsonObjectReader, not the scoped EF Core DbContext.
    Task<byte[]?[]> ReadDeliveryObjectsAsync(MappingDeliveryReference delivery, CancellationToken ct) =>
        Task.WhenAll(
            ReadPinnedAsync(delivery.TargetModelObjectKey, delivery.TargetModelSha256, ct),
            ReadPinnedAsync(delivery.ColumnMappingObjectKey, delivery.ColumnMappingSha256, ct),
            ReadPinnedAsync(delivery.ColumnMappingReceiptObjectKey, delivery.ColumnMappingReceiptSha256, ct));

    public async Task<bool> VerifyPreparedPackageAsync(MappingExecutionRelease release, CancellationToken ct)
    {
        if (release.PackageSha256 is not { } sha || !Digest.IsMatch(sha)) return false;
        var key = $"customers/{release.CustomerId:D}/projects/{release.BatchId:D}/mapping_release/{release.Id:D}/{sha}.json";
        return release.PackageUri == $"{rootUri}/{key}" && await ReadPinnedAsync(key, sha, ct) is not null;
    }

    // A stable, write-once receipt preserves the previous failed dispatch outside the mutable SQL row.
    public async Task<bool> ArchiveUnclaimedDispatchAsync(MappingExecutionRelease release, CancellationToken ct)
    {
        if (release.DispatchId is not { } dispatch || dispatch == Guid.Empty ||
            !Guid.TryParseExact(release.FabricJobId, "D", out var job) || job == Guid.Empty ||
            release.DispatchedAt is null || release.DispatchedBy is null ||
            release.ExecutionStatus != "DISPATCH_RESERVED" || release.ClaimId is not null ||
            release.ClaimedAt is not null || release.CompletedAt is not null)
            return false;

        var key = $"customers/{release.CustomerId:D}/projects/{release.BatchId:D}/mapping_execution_attempts/{release.Id:D}/{dispatch:D}.json";
        var bytes = JsonSerializer.SerializeToUtf8Bytes(new
        {
            schemaVersion = "maps-mapping-execution-attempt-1",
            releaseId = release.Id, release.BatchId, release.CustomerId, release.FileId,
            dispatchId = dispatch, fabricJobId = job, release.DispatchedAt, release.DispatchedBy,
            release.InputDigest, release.PackageSha256, fabricStatus = "Failed",
            executionStatus = "DISPATCH_RESERVED",
        }, ExecutionReleaseStore.Json);
        await writer.PutAsync(key, bytes, ct);
        var readback = await reader.GetAsync(key, ct);
        return readback is not null && readback.AsSpan().SequenceEqual(bytes);
    }

    public async Task<bool> ArchiveFailedPreparationDispatchAsync(MappingExecutionRelease release, CancellationToken ct)
    {
        if (!Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryExecution(release, "Failed") ||
            !Maps.Api.Endpoints.MappingExecutionEndpoints.FailedBeforePackage(release) ||
            release.DispatchId is not { } dispatch || !Guid.TryParseExact(release.FabricJobId, "D", out var job))
            return false;
        var key = $"customers/{release.CustomerId:D}/projects/{release.BatchId:D}/mapping_execution_attempts/{release.Id:D}/{dispatch:D}.json";
        var bytes = JsonSerializer.SerializeToUtf8Bytes(new
        {
            schemaVersion = "maps-mapping-execution-attempt-2",
            releaseId = release.Id, release.BatchId, release.CustomerId, release.FileId,
            dispatchId = dispatch, fabricJobId = job, release.DispatchedAt, release.DispatchedBy,
            release.InputDigest, release.PackageSha256, fabricStatus = "Failed",
            release.ExecutionStatus, release.ExecutionCode, release.PreparationCode,
            release.ClaimId, release.ClaimedAt, release.CompletedAt,
        }, ExecutionReleaseStore.Json);
        await writer.PutAsync(key, bytes, ct);
        var readback = await reader.GetAsync(key, ct);
        return readback is not null && readback.AsSpan().SequenceEqual(bytes);
    }

    public async Task<string?> WriteAsync(Guid releaseId, MappingExecutionInput input, string? text, string? sha256,
        CancellationToken ct)
    {
        if (text is null || text.Length > MaxBytes || sha256 is null || !Digest.IsMatch(sha256)) return null;
        var bytes = Utf8.GetBytes(text);
        if (bytes.Length > MaxBytes || MappingExecutionInput.Sha256(bytes) != sha256) return null;

        using var doc = JsonDocument.Parse(bytes);
        var delivery = input.Delivery;
        var objects = await ReadDeliveryObjectsAsync(delivery, ct);
        var targetBytes = objects[0];
        var mappingBytes = objects[1];
        var receiptBytes = objects[2];
        if (targetBytes is null || mappingBytes is null || receiptBytes is null) return null;
        using var target = JsonDocument.Parse(targetBytes);
        using var mapping = JsonDocument.Parse(mappingBytes);
        using var receipt = JsonDocument.Parse(receiptBytes);
        if (!ExecutionPackageContent.Matches(releaseId, input, doc.RootElement, target.RootElement,
                mapping.RootElement, receipt.RootElement)) return null;

        var key = $"customers/{delivery.CustomerId:D}/projects/{delivery.BatchId:D}/mapping_release/{releaseId:D}/{sha256}.json";
        await writer.PutAsync(key, bytes, ct);
        var readback = await reader.GetAsync(key, ct);
        return readback is not null && readback.AsSpan().SequenceEqual(bytes) ? $"{rootUri}/{key}" : null;
    }

    async Task<byte[]?> ReadPinnedAsync(string key, string sha256, CancellationToken ct)
    {
        var bytes = await reader.GetAsync(key, ct);
        return bytes is { Length: > 0 and <= MaxBytes } && MappingExecutionInput.Sha256(bytes) == sha256 ? bytes : null;
    }
}
