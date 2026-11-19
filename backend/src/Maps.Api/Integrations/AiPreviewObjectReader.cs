using Azure;
using Azure.Storage.Blobs;

namespace Maps.Api.Integrations;

public interface IAiPreviewObjectReader
{
    bool Configured { get; }
    Task<byte[]?> ReadAsync(string key, CancellationToken ct);
}

public sealed class UnconfiguredAiPreviewObjectReader : IAiPreviewObjectReader
{
    public bool Configured => false;
    public Task<byte[]?> ReadAsync(string key, CancellationToken ct) => Task.FromResult<byte[]?>(null);
}

public static class AiPreviewReadLimits
{
    public const int MaxBytes = 8 * 1024 * 1024;

    public static void CheckKey(string key)
    {
        AiPreviewValidator.Check(key.Length is > 0 and <= 900 &&
            key.Split('/').All(part => System.Text.RegularExpressions.Regex.IsMatch(part,
                "^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$") && !part.EndsWith('.') &&
                !new[] { "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5",
                    "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5",
                    "LPT6", "LPT7", "LPT8", "LPT9" }.Contains(part.Split('.')[0].ToUpperInvariant())),
            "Invalid preview object key");
    }

    public static async Task<byte[]> ReadBoundedAsync(Stream stream, CancellationToken ct)
    {
        using var output = new MemoryStream();
        var buffer = new byte[16384];
        int size;
        while ((size = await stream.ReadAsync(buffer, ct)) > 0)
        {
            AiPreviewValidator.Check(output.Length + size <= MaxBytes, "Oversized preview result");
            output.Write(buffer, 0, size);
        }
        return output.ToArray();
    }
}

public sealed class LocalAiPreviewObjectReader : IAiPreviewObjectReader
{
    readonly string root;
    public bool Configured => true;

    public LocalAiPreviewObjectReader(string root)
    {
        AiPreviewValidator.Check(Path.IsPathFullyQualified(root), "Absolute preview root required");
        this.root = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
    }

    public async Task<byte[]?> ReadAsync(string key, CancellationToken ct)
    {
        AiPreviewReadLimits.CheckKey(key);
        var path = Path.GetFullPath(Path.Combine(root, key.Replace('/', Path.DirectorySeparatorChar)));
        AiPreviewValidator.Check(path.StartsWith(root, StringComparison.Ordinal), "Preview outside configured root");
        try
        {
            var current = root.TrimEnd(Path.DirectorySeparatorChar);
            foreach (var segment in new[] { "" }.Concat(key.Split('/')))
            {
                if (segment.Length > 0) current = Path.Combine(current, segment);
                AiPreviewValidator.Check((File.GetAttributes(current) & FileAttributes.ReparsePoint) == 0,
                    "Preview storage redirection rejected");
            }
            await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read,
                16384, FileOptions.Asynchronous | FileOptions.SequentialScan);
            AiPreviewValidator.Check(stream.Length <= AiPreviewReadLimits.MaxBytes, "Oversized preview result");
            return await AiPreviewReadLimits.ReadBoundedAsync(stream, ct);
        }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }
}

public sealed class AzureAiPreviewObjectReader(BlobContainerClient container, string prefix) : IAiPreviewObjectReader
{
    public bool Configured => true;

    public async Task<byte[]?> ReadAsync(string key, CancellationToken ct)
    {
        AiPreviewReadLimits.CheckKey(key);
        var fullKey = prefix.Length == 0 ? key : prefix.TrimEnd('/') + "/" + key;
        AiPreviewReadLimits.CheckKey(fullKey);
        try
        {
            var blob = container.GetBlobClient(fullKey);
            var properties = (await blob.GetPropertiesAsync(cancellationToken: ct)).Value;
            AiPreviewValidator.Check(properties.ContentLength <= AiPreviewReadLimits.MaxBytes &&
                properties.ETag != Azure.ETag.All && !string.IsNullOrWhiteSpace(properties.ETag.ToString()),
                "Invalid Azure preview properties");
            var response = await blob.DownloadStreamingAsync(new Azure.Storage.Blobs.Models.BlobDownloadOptions
            {
                Conditions = new Azure.Storage.Blobs.Models.BlobRequestConditions { IfMatch = properties.ETag },
            }, ct);
            using var stream = response.Value.Content;
            AiPreviewValidator.Check(response.Value.Details.ETag == properties.ETag &&
                response.Value.Details.ContentLength == properties.ContentLength, "Azure preview changed during read");
            var result = await AiPreviewReadLimits.ReadBoundedAsync(stream, ct);
            AiPreviewValidator.Check(result.Length == properties.ContentLength, "Incomplete Azure preview result");
            return result;
        }
        catch (RequestFailedException ex) when (ex.Status == 404) { return null; }
    }
}
