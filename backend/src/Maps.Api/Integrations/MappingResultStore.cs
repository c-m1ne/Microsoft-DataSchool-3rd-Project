// 2026-11-24(Tue) [the AI result API must verify stored recommendation envelopes against the Python digest contract] added result digest, read-only object reader and not-configured default
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Azure;
using Maps.Api.Endpoints;
using Azure.Storage.Blobs;

namespace Maps.Api.Integrations;

public class ResultStoreException(string message) : Exception(message);

/// <summary>Read-only access to JSON objects written by the AI pipeline. Null means the object does not exist.</summary>
public interface IJsonObjectReader
{
    Task<byte[]?> GetAsync(string key, CancellationToken ct);
}

public interface IMappingResultReader : IJsonObjectReader;
public interface ITargetDocumentReader : IJsonObjectReader;

/// <summary>Default when no storage is configured: every read fails closed instead of pretending there is no result.</summary>
public class NotConfiguredJsonObjectReader : IMappingResultReader, ITargetDocumentReader
{
    public Task<byte[]?> GetAsync(string key, CancellationToken ct) =>
        throw new ResultStoreException("The result store is not configured.");
}

public class BlobJsonObjectReader : IJsonObjectReader
{
    readonly BlobContainerClient container;
    readonly string prefix;

    public BlobJsonObjectReader(BlobContainerClient container, string prefix)
    {
        this.container = container;
        this.prefix = prefix.Trim('/');
    }

    public string BlobNameFor(string key) => prefix.Length == 0 ? key : $"{prefix}/{key}";

    public async Task<byte[]?> GetAsync(string key, CancellationToken ct)
    {
        var name = BlobNameFor(key);
        try
        {
            return (await container.GetBlobClient(name).DownloadContentAsync(ct)).Value.Content.ToArray();
        }
        catch (RequestFailedException e) when (e.Status == 404)
        {
            return null;
        }
        catch (Exception e) when (e is RequestFailedException or Azure.Identity.AuthenticationFailedException)
        {
            throw new ResultStoreException($"The result store could not be read. ({e.GetType().Name})");
        }
    }
}

public sealed class BlobMappingResultReader(BlobContainerClient container, string prefix) : BlobJsonObjectReader(container, prefix), IMappingResultReader;
public sealed class BlobTargetDocumentReader(BlobContainerClient container, string prefix) : BlobJsonObjectReader(container, prefix), ITargetDocumentReader;

/// <summary>Where the result reader looks: a Blob endpoint, a container (an ADLS container or a OneLake workspace GUID) and a name prefix.</summary>
public sealed record MappingResultLocation(Uri ServiceUri, string Container, string Prefix);

/// <summary>
/// 2026-11-24(Tue) [the Python StoredResultStore writes to OneLake META Files, not only to an ADLS container] added MappingResultStore:Backend (adls | onelake) resolution.
/// adls (default, unchanged): Storage:AccountName + MappingResultStore:Container + MappingResultStore:Prefix.
/// onelake: MappingResultStore:OneLake:WorkspaceId + LakehouseId (GUIDs), optional BlobEndpoint and MappingResultStore:Prefix under Files/.
/// Nothing here hard-codes a resource id or a prefix; incomplete or unknown settings resolve to null (reads answer 503).
/// </summary>
public static class MappingResultLocations
{
    public const string DefaultOneLakeHost = "onelake.blob.fabric.microsoft.com";
    const string OneLakeHostSuffix = ".blob.fabric.microsoft.com";

    public static MappingResultLocation? Resolve(IConfiguration settings)
    {
        var backend = settings["MappingResultStore:Backend"]?.Trim();
        var prefix = settings["MappingResultStore:Prefix"] ?? "";
        if (string.IsNullOrEmpty(backend) || backend.Equals("adls", StringComparison.OrdinalIgnoreCase))
        {
            var account = settings["Storage:AccountName"];
            var container = settings["MappingResultStore:Container"];
            // Azure storage account names are 3-24 lowercase letters and digits; anything else could redirect the token to another host.
            return account is null || !System.Text.RegularExpressions.Regex.IsMatch(account, @"\A[a-z0-9]{3,24}\z") || string.IsNullOrWhiteSpace(container)
                ? null : new MappingResultLocation(new Uri($"https://{account}.blob.core.windows.net"), container, prefix);
        }
        if (!backend.Equals("onelake", StringComparison.OrdinalIgnoreCase)) return null;

        if (!Guid.TryParse(settings["MappingResultStore:OneLake:WorkspaceId"], out var workspace) || workspace == Guid.Empty ||
            !Guid.TryParse(settings["MappingResultStore:OneLake:LakehouseId"], out var lakehouse) || lakehouse == Guid.Empty)
            return null;
        // Only a Fabric host over https is accepted, so a bad setting cannot send the managed identity token elsewhere.
        var endpoint = settings["MappingResultStore:OneLake:BlobEndpoint"]?.Trim();
        var service = string.IsNullOrEmpty(endpoint) ? new Uri($"https://{DefaultOneLakeHost}") :
            Uri.TryCreate(endpoint, UriKind.Absolute, out var custom) ? custom : null;
        if (service is null || service.Scheme != Uri.UriSchemeHttps || service.PathAndQuery != "/" || service.UserInfo.Length != 0 ||
            !service.IsDefaultPort || !service.Host.EndsWith(OneLakeHostSuffix, StringComparison.OrdinalIgnoreCase))
            return null;
        var trimmed = prefix.Trim('/');
        if (trimmed.Length > 0 && trimmed.Split('/').Any(segment => segment.Length == 0 || segment is "." or ".." ||
                !segment.All(ch => char.IsAsciiLetterOrDigit(ch) || ch is '_' or '-' or '.')))
            return null;
        // Lakehouse files live under <lakehouse GUID>/Files in the workspace container.
        return new MappingResultLocation(service, workspace.ToString("D"),
            trimmed.Length == 0 ? $"{lakehouse:D}/Files" : $"{lakehouse:D}/Files/{trimmed}");
    }

    /// <summary>Same location as the reader. A writer exists only when the location resolves and the prefix is non-empty (the object store requires one).</summary>
    public static IMappingResultWriter CreateWriter(IConfiguration settings)
    {
        var location = Resolve(settings);
        if (location is null || location.Prefix.Trim('/').Length == 0) return new NotConfiguredMappingResultWriter();
        var container = new Azure.Storage.Blobs.BlobServiceClient(location.ServiceUri, OperationTimeouts.CreateCredential(), OperationTimeouts.CreateBlobOptions())
            .GetBlobContainerClient(location.Container);
        return new MappingResultWriter(new BlobJsonObjectStore(container, location.Prefix), settings.GetValue<bool>("MappingResultStore:AllowWrites"));
    }

    public static IMappingResultReader CreateReader(IConfiguration settings)
    {
        var location = Resolve(settings);
        return location is null ? new NotConfiguredJsonObjectReader()
            : new BlobMappingResultReader(new Azure.Storage.Blobs.BlobServiceClient(location.ServiceUri, OperationTimeouts.CreateCredential(), OperationTimeouts.CreateBlobOptions())
                .GetBlobContainerClient(location.Container), location.Prefix);
    }
}

/// <summary>Same value as Python contracts.digest(): sorted keys, no whitespace, non-ASCII kept, UTF-8 SHA-256.</summary>
public static class ResultDigest
{
    const int MaxDepth = 32;
    static readonly UTF8Encoding Strict = new(false, true);

    /// <summary>Parses strictly like the Python reader: duplicate keys, floats, NaN and invalid UTF-8 are rejected.</summary>
    public static JsonElement Parse(byte[] bytes, out JsonDocument owner)
    {
        owner = JsonDocument.Parse(Strict.GetString(bytes), new JsonDocumentOptions { MaxDepth = MaxDepth });
        return owner.RootElement;
    }

    public static string Compute(JsonElement value) =>
        Convert.ToHexStringLower(SHA256.HashData(CanonicalJson.Bytes(ToTree(value))));

    public static object? ToTree(JsonElement value)
    {
        switch (value.ValueKind)
        {
            case JsonValueKind.Null: return null;
            case JsonValueKind.True: return true;
            case JsonValueKind.False: return false;
            case JsonValueKind.String: return value.GetString();
            case JsonValueKind.Number:
                if (value.TryGetInt64(out var number)) return number;
                throw new ArgumentException("Non-integer numbers are not supported.");
            case JsonValueKind.Array:
                return value.EnumerateArray().Select(ToTree).ToList();
            case JsonValueKind.Object:
                var map = new Dictionary<string, object?>(StringComparer.Ordinal);
                foreach (var property in value.EnumerateObject())
                    if (!map.TryAdd(property.Name, ToTree(property.Value)))
                        throw new ArgumentException("Duplicate JSON key.");
                return map;
            default: throw new ArgumentException("Unsupported JSON value.");
        }
    }
}
