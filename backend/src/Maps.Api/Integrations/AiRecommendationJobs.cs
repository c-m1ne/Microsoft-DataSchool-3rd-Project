using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Maps.Api.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Maps.Api.Integrations;

public record AiRecommendationJobState(string State, string? RequestId = null,
    string? SourceRevision = null, string? Revision = null, string? Code = null);

public sealed class AiRecommendationJobConflictException : Exception;

public sealed class AiRecommendationJobs
{
    readonly string? root;
    readonly IAiPreviewObjectReader? objects;
    readonly OneLakeRecommendationQueue? cloud;
    readonly FabricRecommendationDispatch? fabric;
    readonly IServiceScopeFactory scopes;

    public AiRecommendationJobs(IWebHostEnvironment environment, IConfiguration config, IOptions<AiReviewOptions> review,
        IServiceScopeFactory scopes, IHttpClientFactory clients)
    {
        this.scopes = scopes;
        var settings = review.Value;
        if (!config.GetValue<bool>("AiRecommendationJobs:Enabled") || !settings.Enabled) return;
        if (environment.IsDevelopment() && settings.Backend == "local" && settings.LocalRoot is not null)
        {
            objects = new LocalAiPreviewObjectReader(settings.LocalRoot);
            root = Path.GetFullPath(settings.LocalRoot);
        }
        else if (settings.Backend == "azure" && config.GetValue<bool>("AiRecommendationJobs:CloudWorkerRegistered") &&
            Guid.TryParse(config["Fabric:WorkspaceId"], out var workspace) && workspace != Guid.Empty &&
            Guid.TryParse(config["AiRecommendationJobs:FabricNotebookId"], out var notebook) && notebook != Guid.Empty &&
            Uri.TryCreate(settings.BlobContainerUri, UriKind.Absolute, out var container) &&
            Guid.TryParseExact(container.AbsolutePath.Trim('/'), "D", out var storageWorkspace) && workspace == storageWorkspace)
        {
            cloud = OneLakeRecommendationQueue.Create(settings, config);
            objects = cloud?.Reader;
            if (cloud is not null)
                fabric = new(clients.CreateClient("ai-recommendation-fabric"), AiReviewRegistration.AzureCredential(config), workspace, notebook);
        }
    }

    static string ManifestKey(Guid company, Guid batch) => $"source/manifests/{company:N}/{batch:N}.json";
    static string JobKey(Guid company, Guid batch) => $"jobs/{company:N}/{batch:N}";
    static string Text(JsonElement json, string name) => json.GetProperty(name).GetString()
        ?? throw new AiPreviewInvalidException("Invalid recommendation job data");

    async Task<(string Revision, JsonElement Data)?> SourceAsync(Guid company, Guid batch, CancellationToken ct)
    {
        if (objects is null) return null;
        var bytes = await objects.ReadAsync(ManifestKey(company, batch), ct);
        if (bytes is null) return null;
        using var document = JsonDocument.Parse(bytes);
        var source = document.RootElement;
        AiPreviewValidator.Check(Text(source, "company_id") == company.ToString("N") &&
            Text(source, "web_batch_id") == batch.ToString("N"), "Source manifest scope mismatch");
        if (cloud is not null && !await VerifyCloudLineageAsync(source, company, batch, ct))
            return null;
        return (Convert.ToHexStringLower(SHA256.HashData(bytes)), source.Clone());
    }

    public async Task<AiRecommendationJobState> QueueAsync(Guid company, Guid batch, Guid request,
        string sourceRevision, CancellationToken ct)
    {
        if (objects is null) return new("not_configured");
        AiPreviewValidator.Fingerprint(sourceRevision);
        var source = await SourceAsync(company, batch, ct);
        if (source?.Revision != sourceRevision) throw new AiRecommendationJobConflictException();
        var job = JsonSerializer.SerializeToUtf8Bytes(new {
            company_id = company.ToString("N"), web_batch_id = batch.ToString("N"),
            request_id = request.ToString("N"), source_revision = sourceRevision,
        });
        var key = $"{JobKey(company, batch)}/{request:N}/request.json";
        if (cloud is not null)
        {
            await cloud.CreateRequestAsync(key, job, ct);
            await DispatchAsync(key[..key.LastIndexOf('/')], job, ct);
        }
        else await CreateLocalRequestAsync(key, job, ct);
        return (await ReadJobAsync(company, batch, request, source.Value, ct)).State;
    }

    async Task<bool> VerifyCloudLineageAsync(JsonElement source, Guid company, Guid batch, CancellationToken ct)
    {
        if (!source.TryGetProperty("lineage", out var lineage) ||
            !Guid.TryParseExact(Text(lineage, "web_file_id"), "D", out var webFile) || webFile == Guid.Empty)
            return false;
        var scope = source.GetProperty("scope");
        var reference = source.GetProperty("reference");
        if (Text(scope, "source_batch_id") != batch.ToString("D") ||
            Text(reference, "batch_id") != batch.ToString("D") ||
            Text(reference, "schema_id") != Text(scope, "schema_snapshot_id") ||
            !System.Net.Http.Headers.EntityTagHeaderValue.TryParse(Text(reference, "etag"), out var etag) ||
            etag.IsWeak || etag.Tag == "*")
            return false;
        AiPreviewValidator.Identifier(Text(reference, "schema_id"));
        AiPreviewValidator.Fingerprint(Text(reference, "schema_hash"));
        AiPreviewValidator.Fingerprint(Text(reference, "content_sha256"));
        AiPreviewValidator.Fingerprint(Text(source, "source_snapshot_fingerprint"));

        await using var serviceScope = scopes.CreateAsyncScope();
        var db = serviceScope.ServiceProvider.GetRequiredService<MapsDbContext>();
        var existing = await db.Batches.AsNoTracking().Where(item => item.Id == batch && item.CompanyId == company)
            .Select(item => item.FabricRunId).SingleOrDefaultAsync(ct);
        if (!Guid.TryParse(existing, out var currentRun) || currentRun == Guid.Empty ||
            !Guid.TryParse(Text(lineage, "fabric_run_id"), out var claimedRun) || currentRun != claimedRun)
            return false;
        var name = await db.BatchFiles.AsNoTracking().Where(file => file.Id == webFile && file.BatchId == batch)
            .Select(file => file.OriginalName).SingleOrDefaultAsync(ct);
        if (string.IsNullOrEmpty(name) || !Guid.TryParse(Text(reference, "file_id"), out var fabricFile))
            return false;
        var urlNamespace = new Guid("6ba7b811-9dad-11d1-80b4-00c04fd430c8");
        var hash = SHA1.HashData(urlNamespace.ToByteArray(bigEndian: true)
            .Concat(Encoding.UTF8.GetBytes($"maps-bronze-file:{batch:D}/{name}")).ToArray());
        hash[6] = (byte)((hash[6] & 15) | 80);
        hash[8] = (byte)((hash[8] & 63) | 128);
        return new Guid(hash.AsSpan(0, 16), bigEndian: true) == fabricFile;
    }

    async Task DispatchAsync(string folder, byte[] job, CancellationToken ct)
    {
        var opaque = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(folder)));
        await cloud!.CreateRequestAsync($"dispatch/{opaque}.json", job, ct);
        if (!await cloud.CreateRequestAsync($"{folder}/dispatch-claim.json", "{}"u8.ToArray(), ct)) return;
        byte[] receipt;
        try
        {
            var fabricJob = await fabric!.StartAsync(opaque, ct);
            receipt = JsonSerializer.SerializeToUtf8Bytes(new { job_id = fabricJob.JobId, poll_after_utc = fabricJob.PollAfterUtc });
        }
        catch (Exception ex) when (!ct.IsCancellationRequested &&
            ex is HttpRequestException or InvalidDataException or OperationCanceledException or Azure.Identity.AuthenticationFailedException)
        {
            // An uncertain submission cannot safely be repeated under the same request ID.
            var code = ex is HttpRequestException { StatusCode: System.Net.HttpStatusCode.Unauthorized or System.Net.HttpStatusCode.Forbidden }
                or Azure.Identity.AuthenticationFailedException ? "FABRIC_ACCESS_REQUIRED" : "FABRIC_DISPATCH_UNCONFIRMED";
            receipt = JsonSerializer.SerializeToUtf8Bytes(new { code });
        }
        await cloud.CreateRequestAsync($"{folder}/dispatch.json", receipt, ct);
    }

    async Task CreateLocalRequestAsync(string key, byte[] job, CancellationToken ct)
    {
        var directory = EnsureDirectory(key[..key.LastIndexOf('/')]);
        var path = Path.Combine(directory, "request.json");
        var temporary = Path.Combine(directory, Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            await using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                await stream.WriteAsync(job, ct);
                stream.Flush(flushToDisk: true);
            }
            try { File.Move(temporary, path); }
            catch (IOException) when (File.Exists(path))
            {
                var existing = await objects!.ReadAsync(key, ct);
                if (existing is null || !existing.SequenceEqual(job))
                    throw new AiRecommendationJobConflictException();
            }
        }
        finally { File.Delete(temporary); }
    }

    string EnsureDirectory(string key)
    {
        var directory = root!;
        foreach (var part in key.Split('/'))
        {
            directory = Path.Combine(directory, part);
            Directory.CreateDirectory(directory);
            AiPreviewValidator.Check((File.GetAttributes(directory) & FileAttributes.ReparsePoint) == 0,
                "Unexpected linked recommendation directory");
        }
        return directory;
    }

    async Task<(AiRecommendationJobState State, AiReviewBinding? Binding)> ReadJobAsync(Guid company,
        Guid batch, Guid request, (string Revision, JsonElement Data) source, CancellationToken ct)
    {
        var key = $"{JobKey(company, batch)}/{request:N}";
        var jobBytes = await objects!.ReadAsync($"{key}/request.json", ct);
        if (jobBytes is null) return (new("ready", SourceRevision: source.Revision), null);
        using var job = JsonDocument.Parse(jobBytes);
        if (Text(job.RootElement, "source_revision") != source.Revision)
            return (new("ready", SourceRevision: source.Revision), null);
        AiPreviewValidator.Check(Text(job.RootElement, "company_id") == company.ToString("N") &&
            Text(job.RootElement, "web_batch_id") == batch.ToString("N") &&
            Text(job.RootElement, "request_id") == request.ToString("N"), "Job scope mismatch");
        var outcome = await objects.ReadAsync($"{key}/outcome.json", ct);
        if (outcome is null)
        {
            if (fabric is not null)
                return (await FabricStateAsync(key, request, source.Revision, ct), null);
            return (new(await objects.ReadAsync($"{key}/running.json", ct) is null ? "queued" : "running",
                request.ToString("N"), source.Revision), null);
        }
        using var document = JsonDocument.Parse(outcome);
        var status = document.RootElement;
        if (Text(status, "state") == "failed")
        {
            var code = Text(status, "code");
            return (new("failed", request.ToString("N"), source.Revision, Code:
                code is "SOURCE_METADATA_INVALID" or "RECOMMENDATION_STORAGE_UNAVAILABLE" ? code : "RECOMMENDATION_EXECUTION_FAILED"), null);
        }
        if (fabric is not null)
        {
            var dispatch = await objects.ReadAsync($"{key}/dispatch.json", ct);
            if (dispatch is null)
                return (new("queued", request.ToString("N"), source.Revision, Code: "FABRIC_DISPATCH_PENDING"), null);
            using var dispatchDocument = JsonDocument.Parse(dispatch);
            if (!dispatchDocument.RootElement.TryGetProperty("job_id", out var jobId) || jobId.GetGuid() == Guid.Empty)
                return (new("failed", request.ToString("N"), source.Revision, Code: "FABRIC_DISPATCH_UNCONFIRMED"), null);
        }
        var fingerprint = Text(source.Data, "source_snapshot_fingerprint");
        AiPreviewValidator.Check(Text(status, "state") == "completed" &&
            Text(status, "source_revision") == source.Revision &&
            Text(status, "source_snapshot_fingerprint") == fingerprint, "Invalid job outcome");
        var scope = source.Data.GetProperty("scope");
        var binding = new AiReviewBinding {
            CompanyId = company, BatchId = batch, RequestId = request.ToString("N"),
            CustomerId = Text(scope, "customer_id"), ProjectId = Text(scope, "project_id"),
            SourceBatchId = Text(scope, "source_batch_id"), SourceSnapshotFingerprint = fingerprint,
            Revision = Text(status, "revision"),
        };
        await AiReviewService.ReadBoundAsync(objects, binding, ct);
        return (new("completed", request.ToString("N"), source.Revision, binding.Revision), binding);
    }

    async Task<AiRecommendationJobState> FabricStateAsync(string key, Guid request, string source, CancellationToken ct)
    {
        var receipt = await objects!.ReadAsync($"{key}/dispatch.json", ct);
        if (receipt is null)
            return new("queued", request.ToString("N"), source, Code: "FABRIC_DISPATCH_PENDING");
        using var document = JsonDocument.Parse(receipt);
        if (!document.RootElement.TryGetProperty("job_id", out var job))
            return Text(document.RootElement, "code") == "FABRIC_ACCESS_REQUIRED"
                ? new("not_configured", request.ToString("N"), source, Code: "FABRIC_ACCESS_REQUIRED")
                : new("failed", request.ToString("N"), source, Code: "FABRIC_DISPATCH_UNCONFIRMED");
        if (document.RootElement.GetProperty("poll_after_utc").GetDateTimeOffset() > DateTimeOffset.UtcNow)
            return new("queued", request.ToString("N"), source);
        var fabricJob = job.GetGuid();
        string state;
        try { state = await fabric!.StatusAsync(fabricJob, ct); }
        catch (Exception ex) when (ex is HttpRequestException { StatusCode: System.Net.HttpStatusCode.Unauthorized or System.Net.HttpStatusCode.Forbidden }
            or Azure.Identity.AuthenticationFailedException)
        { return new("not_configured", request.ToString("N"), source, Code: "FABRIC_ACCESS_REQUIRED"); }
        if (state == "finished")
            return new("failed", request.ToString("N"), source, Code: "FABRIC_RESULT_NOT_VERIFIED");
        return new(state, request.ToString("N"), source, Code: state == "failed" ? "FABRIC_EXECUTION_FAILED" : null);
    }

    async Task<(AiRecommendationJobState State, AiReviewBinding? Binding)> LatestAsync(
        Guid company, Guid batch, bool completedOnly, CancellationToken ct, Guid? requested = null)
    {
        if (objects is null) return (new("not_configured"), null);
        var source = await SourceAsync(company, batch, ct);
        if (source is null) return (new("waiting_source", Code: "SOURCE_METADATA_NOT_READY"), null);
        if (requested.HasValue) return await ReadJobAsync(company, batch, requested.Value, source.Value, ct);
        foreach (var request in cloud is not null
            ? await cloud.ListRequestsAsync(JobKey(company, batch), ct)
            : LocalRequests(JobKey(company, batch)))
        {
            var result = await ReadJobAsync(company, batch, request, source.Value, ct);
            if (completedOnly ? result.Binding is not null : result.State.RequestId is not null)
                return result;
        }
        return (new("ready", SourceRevision: source.Value.Revision), null);
    }

    IReadOnlyList<Guid> LocalRequests(string batchKey)
    {
        var parent = Path.Combine(root!, batchKey);
        if (!Directory.Exists(parent)) return [];
        var requests = new List<Guid>();
        foreach (var path in Directory.EnumerateDirectories(parent)
            .OrderByDescending(path => File.GetLastWriteTimeUtc(Path.Combine(path, "request.json"))).ThenByDescending(path => path))
            if (Guid.TryParseExact(Path.GetFileName(path), "N", out var id)) requests.Add(id);
        return requests;
    }

    public async Task<AiRecommendationJobState> StatusAsync(Guid company, Guid batch, CancellationToken ct, Guid? request = null) =>
        (await LatestAsync(company, batch, false, ct, request)).State;

    public async Task<AiReviewBinding?> CompletedBindingAsync(Guid company, Guid batch, CancellationToken ct) =>
        (await LatestAsync(company, batch, true, ct)).Binding;
}
