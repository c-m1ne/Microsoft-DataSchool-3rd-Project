using System.Security.Cryptography;
using System.Text.Json;
using Azure;
using Azure.Identity;
using Azure.Storage.Blobs;
using Azure.Storage.Blobs.Models;
using Azure.Storage.Blobs.Specialized;
using Azure.Storage.Sas;

namespace Maps.Api.Integrations;

public sealed class AzureAiMaterialStorage(BlobContainerClient container, string prefix) : IAiMaterialStorage
{
    public string FullKey(string key)
    {
        ValidatePrefix(prefix);
        ValidatePrefix(key);
        return prefix + "/" + key;
    }

    public static void ValidatePrefix(string value)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Length > 1024 ||
            value.Any(c => char.IsControl(c) || "\\?#".Contains(c)) ||
            value.Split('/').Any(p => p.Length == 0 || p is "." or ".."))
            throw new ArgumentException("Invalid material storage prefix");
    }

    public async Task<JsonElement?> ReadAsync(string key, CancellationToken ct)
    {
        var blob = container.GetBlobClient(FullKey(key));
        try
        {
            var properties = (await blob.GetPropertiesAsync(cancellationToken: ct)).Value;
            if (properties.ContentLength is <= 0 or > 32768) throw new AiMaterialConflictException();
            var result = await blob.DownloadContentAsync(new BlobDownloadOptions
            { Conditions = new BlobRequestConditions { IfMatch = properties.ETag } }, ct);
            using var document = JsonDocument.Parse(result.Value.Content.ToMemory());
            return document.RootElement.Clone();
        }
        catch (RequestFailedException ex) when (ex.Status == 404) { return null; }
    }

    public async Task PutImmutableAsync(string key, JsonElement value, CancellationToken ct)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(value);
        if (bytes.Length > 32768) throw new ArgumentException("Material metadata exceeds limit");
        try
        {
            await container.GetBlobClient(FullKey(key)).UploadAsync(new BinaryData(bytes), new BlobUploadOptions
            { Conditions = new BlobRequestConditions { IfNoneMatch = ETag.All },
              HttpHeaders = new BlobHttpHeaders { ContentType = "application/json" } }, ct);
        }
        catch (RequestFailedException ex) when (ex.Status is 409 or 412)
        {
            var existing = await ReadAsync(key, ct);
            if (existing is null || AiPreviewValidator.Digest(existing.Value) != AiPreviewValidator.Digest(value))
                throw new AiMaterialConflictException();
        }
    }

    public async Task<(string Url, DateTime ExpiresAt)> IssueAsync(string key, CancellationToken ct)
    {
        var blob = container.GetBlobClient(FullKey(key));
        var now = DateTimeOffset.UtcNow;
        var expires = now.AddMinutes(15);
        var delegation = (await container.GetParentBlobServiceClient()
            .GetUserDelegationKeyAsync(now.AddMinutes(-5), expires.AddMinutes(5), ct)).Value;
        var sas = new BlobSasBuilder(BlobSasPermissions.Create | BlobSasPermissions.Write, expires)
        {
            BlobContainerName = container.Name, BlobName = blob.Name,
            Resource = "b", Protocol = SasProtocol.Https, StartsOn = now.AddMinutes(-5)
        };
        var uri = new BlobUriBuilder(blob.Uri)
        { Sas = sas.ToSasQueryParameters(delegation, container.AccountName) }.ToUri();
        return (uri.ToString(), expires.UtcDateTime);
    }

    public async Task<AiMaterialObject> VerifyAsync(string key, long expectedSize, CancellationToken ct)
    {
        if (expectedSize is <= 0 or > AiMaterialUploadService.MaxBytes) throw new ArgumentException("Invalid material size");
        var blob = container.GetBlobClient(FullKey(key));
        try
        {
            var properties = (await blob.GetPropertiesAsync(cancellationToken: ct)).Value;
            if (properties.ContentLength != expectedSize) throw new AiMaterialConflictException();
            var response = await blob.DownloadStreamingAsync(new BlobDownloadOptions
            { Conditions = new BlobRequestConditions { IfMatch = properties.ETag }, Range = new HttpRange(0, expectedSize) }, ct);
            await using var stream = response.Value.Content;
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            var buffer = new byte[65536];
            long total = 0;
            int count;
            while ((count = await stream.ReadAsync(buffer, ct)) != 0)
            {
                total += count;
                if (total > expectedSize) throw new AiMaterialConflictException();
                hash.AppendData(buffer, 0, count);
            }
            if (total != expectedSize) throw new AiMaterialConflictException();
            return new(properties.ETag.ToString(), Convert.ToHexStringLower(hash.GetHashAndReset()));
        }
        catch (RequestFailedException ex) when (ex.Status is 404 or 412) { throw new AiMaterialConflictException(); }
    }
}

public static class AiMaterialRegistration
{
    public static IServiceCollection AddAiMaterialUploads(this IServiceCollection services, IConfiguration config)
    {
        services.AddSingleton<IAiMaterialStorage>(_ =>
        {
            if (!config.GetValue<bool>("AiMaterials:Enabled")) return new UnconfiguredAiMaterialStorage();
            if (!Uri.TryCreate(config["AiMaterials:ContainerUri"], UriKind.Absolute, out var uri) ||
                uri.Scheme != "https" || uri.UserInfo.Length != 0 || uri.Query.Length != 0 || uri.Fragment.Length != 0 ||
                !uri.Host.EndsWith(".blob.core.windows.net", StringComparison.OrdinalIgnoreCase) ||
                uri.AbsolutePath.Trim('/').Split('/').Length != 1 || uri.AbsolutePath.Trim('/').Length == 0)
                throw new ArgumentException("Invalid material container endpoint");
            var prefix = config["AiMaterials:Prefix"] ?? "";
            AzureAiMaterialStorage.ValidatePrefix(prefix);
            return new AzureAiMaterialStorage(new BlobContainerClient(uri, new DefaultAzureCredential()), prefix);
        });
        services.AddScoped<AiMaterialUploadService>();
        return services;
    }
}
