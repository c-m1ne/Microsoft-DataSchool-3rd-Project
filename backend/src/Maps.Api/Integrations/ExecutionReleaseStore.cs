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

    public Task<int> SetFabricJobAsync(Guid releaseId, Guid dispatchId, string jobId, CancellationToken ct) =>
        db.MappingExecutionReleases.Where(row => row.Id == releaseId && row.DispatchId == dispatchId)
            .ExecuteUpdateAsync(update => update.SetProperty(row => row.FabricJobId, jobId), ct);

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
    static readonly UTF8Encoding Utf8 = new(false, true);
    static readonly Regex Digest = new(@"\A[0-9a-f]{64}\z", RegexOptions.CultureInvariant);

    public static ExecutionPackageStore? Create(IConfiguration settings)
    {
        if (!settings.GetValue<bool>("MappingExecution:AllowPackageWrites")) return null;
        var location = Stage12PhysicalReviewStore.ResolveOneLakeLocation(settings);
        if (location is null || !location.Prefix.EndsWith("/Files/pipeline", StringComparison.Ordinal) ||
            location.Prefix.Split('/').Any(p => p is "." or "..")) return null;
        var container = new BlobServiceClient(location.ServiceUri, new DefaultAzureCredential())
            .GetBlobContainerClient(location.Container);
        var root = $"abfss://{location.Container}@onelake.dfs.fabric.microsoft.com/{location.Prefix}";
        return new(new BlobJsonObjectStore(container, location.Prefix), new BlobJsonObjectReader(container, location.Prefix), root);
    }

    public async Task<string?> WriteAsync(Guid releaseId, MappingExecutionInput input, string? text, string? sha256,
        CancellationToken ct)
    {
        if (text is null || text.Length > MaxBytes || sha256 is null || !Digest.IsMatch(sha256)) return null;
        var bytes = Utf8.GetBytes(text);
        if (bytes.Length > MaxBytes || MappingExecutionInput.Sha256(bytes) != sha256) return null;

        using var doc = JsonDocument.Parse(bytes);
        var package = doc.RootElement;
        var source = package.GetProperty("mapping_plan").GetProperty("source_schema_ref");
        var profile = package.GetProperty("mapping_plan").GetProperty("type_inference_ref");
        var model = package.GetProperty("target_model");
        var delivery = input.Delivery;
        if (package.GetProperty("package_type").GetString() != "mapping_release_package" ||
            package.GetProperty("mapping_release_id").GetString() != releaseId.ToString("D") ||
            package.GetProperty("mapping_revision").GetString() != delivery.MappingRevision ||
            model.GetProperty("target_model_id").GetString() != delivery.TargetDecisionId.ToString("D") ||
            model.GetProperty("revision").GetString() != delivery.TargetFingerprint ||
            source.GetProperty("schema_id").GetString() != delivery.SourceSchemaId ||
            source.GetProperty("sha256").GetString() != delivery.SourceSchemaSha256 ||
            profile.GetProperty("type_profile_sha256").GetString() != delivery.TypeProfileSha256) return null;

        var key = $"customers/{delivery.CustomerId:D}/projects/{delivery.BatchId:D}/mapping_release/{releaseId:D}/{sha256}.json";
        await writer.PutAsync(key, bytes, ct);
        var readback = await reader.GetAsync(key, ct);
        return readback is not null && readback.AsSpan().SequenceEqual(bytes) ? $"{rootUri}/{key}" : null;
    }
}
