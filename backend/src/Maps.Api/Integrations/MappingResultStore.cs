// 2026-11-24(Tue) [the AI result API must verify stored recommendation envelopes against the Python digest contract] added result digest, read-only object reader and not-configured default
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Azure;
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

    public async Task<byte[]?> GetAsync(string key, CancellationToken ct)
    {
        var name = prefix.Length == 0 ? key : $"{prefix}/{key}";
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
