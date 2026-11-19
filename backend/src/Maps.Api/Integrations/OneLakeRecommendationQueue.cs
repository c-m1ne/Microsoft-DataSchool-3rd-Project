using Azure;
using Azure.Storage.Blobs;
using Azure.Storage.Blobs.Models;

namespace Maps.Api.Integrations;

internal sealed class OneLakeRecommendationQueue(BlobContainerClient container, string prefix)
{
    public IAiPreviewObjectReader Reader { get; } = new AzureAiPreviewObjectReader(container, prefix);

    internal static bool IsApprovedPath(Uri container, string prefix)
    {
        var parts = prefix.Split('/');
        return container.Scheme == "https" && container.IsDefaultPort &&
            container.Host == "onelake.blob.fabric.microsoft.com" &&
            container.UserInfo.Length == 0 && container.Query.Length == 0 && container.Fragment.Length == 0 &&
            Guid.TryParseExact(container.AbsolutePath.Trim('/'), "D", out var workspace) && workspace != Guid.Empty &&
            parts.Length >= 3 && Guid.TryParseExact(parts[0], "D", out var item) && item != Guid.Empty &&
            parts[1] == "Files" && parts.All(part => part.Length > 0);
    }

    internal static OneLakeRecommendationQueue? Create(AiReviewOptions review, IConfiguration config)
    {
        if (!Uri.TryCreate(review.BlobContainerUri, UriKind.Absolute, out var uri) ||
            !string.Equals(review.Prefix, config["AiRecommendationJobs:ApprovedOneLakePrefix"], StringComparison.Ordinal) ||
            !IsApprovedPath(uri, review.Prefix))
            return null;
        try { AiPreviewReadLimits.CheckKey(review.Prefix); }
        catch (AiPreviewInvalidException) { return null; }
        return new(new BlobContainerClient(uri, AiReviewRegistration.AzureCredential(config)), review.Prefix);
    }

    internal async Task<bool> CreateRequestAsync(string key, byte[] content, CancellationToken ct)
    {
        AiPreviewReadLimits.CheckKey(key);
        try
        {
            await container.GetBlobClient($"{prefix}/{key}").UploadAsync(BinaryData.FromBytes(content),
                new BlobUploadOptions { Conditions = new BlobRequestConditions { IfNoneMatch = ETag.All },
                    HttpHeaders = new BlobHttpHeaders { ContentType = "application/json" } }, ct);
            return true;
        }
        catch (RequestFailedException error) when (error.Status is 409 or 412)
        {
            var existing = await Reader.ReadAsync(key, ct);
            if (existing is null) throw;
            if (!existing.SequenceEqual(content))
                throw new AiRecommendationJobConflictException();
            return false;
        }
    }

    internal async Task<IReadOnlyList<Guid>> ListRequestsAsync(string batchKey, CancellationToken ct)
    {
        AiPreviewReadLimits.CheckKey(batchKey);
        var root = $"{prefix}/{batchKey}/";
        var jobs = new List<(Guid Id, DateTimeOffset Order)>();
        await foreach (var blob in container.GetBlobsAsync(prefix: root, cancellationToken: ct))
        {
            if (!blob.Name.StartsWith(root, StringComparison.Ordinal)) continue;
            var relative = blob.Name[root.Length..];
            var fields = relative.Split('/');
            if (fields.Length == 2 && fields[1] == "request.json" && Guid.TryParseExact(fields[0], "N", out var id))
                jobs.Add((id, blob.Properties.LastModified ?? DateTimeOffset.MinValue));
        }
        return jobs.OrderByDescending(job => job.Order).ThenByDescending(job => job.Id).Select(job => job.Id).ToArray();
    }
}
