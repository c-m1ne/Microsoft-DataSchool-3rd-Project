using Azure.Identity;
using Azure.Storage.Blobs;
using Microsoft.Extensions.Options;

namespace Maps.Api.Integrations;

public sealed class AiReviewOptions
{
    public bool Enabled { get; set; }
    public string Backend { get; set; } = "none";
    public string? LocalRoot { get; set; }
    public string? BlobContainerUri { get; set; }
    public string Prefix { get; set; } = "";
    public List<AiReviewBinding> Bindings { get; set; } = [];
}

public sealed class AiReviewBinding
{
    public Guid BatchId { get; set; }
    public Guid CompanyId { get; set; }
    public string CustomerId { get; set; } = "";
    public string ProjectId { get; set; } = "";
    public string SourceBatchId { get; set; } = "";
    public string RequestId { get; set; } = "";
    public string Revision { get; set; } = "";
    public string SourceSnapshotFingerprint { get; set; } = "";

    public string ObjectKey => $"ai/recommendation-previews/customers/{CustomerId}/projects/{ProjectId}/batches/{SourceBatchId}/requests/{RequestId}.json";
}

public sealed class AiReviewService(IAiPreviewObjectReader reader, IOptionsSnapshot<AiReviewOptions> options,
    AiRecommendationJobs? jobs = null)
{
    public async Task<AiReviewSnapshot> ReadAsync(Guid batchId, Guid companyId, CancellationToken ct)
    {
        var config = options.Value;
        if (!config.Enabled || !reader.Configured) return AiReviewSnapshot.Unconfigured(batchId);
        if (jobs is not null && await jobs.CompletedBindingAsync(companyId, batchId, ct) is { } completed)
            return await ReadBoundAsync(reader, completed, ct);
        var bindings = config.Bindings.Where(item => item.BatchId == batchId).ToList();
        if (bindings.Count == 0) return AiReviewSnapshot.Unconfigured(batchId);
        AiPreviewValidator.Check(bindings.Count == 1 && bindings[0].CompanyId == companyId,
            "Ambiguous or mismatched preview binding");
        return await ReadBoundAsync(reader, bindings[0], ct);
    }

    internal static async Task<AiReviewSnapshot> ReadBoundAsync(IAiPreviewObjectReader reader,
        AiReviewBinding binding, CancellationToken ct)
    {
        foreach (var id in new[] { binding.CustomerId, binding.ProjectId, binding.SourceBatchId, binding.RequestId })
            AiPreviewValidator.Identifier(id);
        AiPreviewValidator.Fingerprint(binding.Revision);
        AiPreviewValidator.Fingerprint(binding.SourceSnapshotFingerprint);
        var bytes = await reader.ReadAsync(binding.ObjectKey, ct);
        if (bytes is null) throw new AiPreviewMissingException();
        return AiPreviewValidator.Project(bytes, binding);
    }
}

public static class AiReviewRegistration
{
    internal static Azure.Core.TokenCredential AzureCredential(IConfiguration config) =>
        string.IsNullOrEmpty(config["WEBSITE_INSTANCE_ID"])
            ? new DefaultAzureCredential()
            : new ManagedIdentityCredential(ManagedIdentityId.SystemAssigned);

    public static IServiceCollection AddAiReviewResults(this IServiceCollection services, IConfiguration config)
    {
        services.Configure<AiReviewOptions>(config.GetSection("AiReview"));
        services.AddSingleton<IAiPreviewObjectReader>(sp =>
        {
            var options = sp.GetRequiredService<IOptions<AiReviewOptions>>().Value;
            if (!options.Enabled || options.Backend == "none") return new UnconfiguredAiPreviewObjectReader();
            if (options.Backend == "local")
                return new LocalAiPreviewObjectReader(options.LocalRoot ?? "");
            AiPreviewValidator.Check(options.Backend == "azure" &&
                Uri.TryCreate(options.BlobContainerUri, UriKind.Absolute, out _), "Invalid preview backend");
            var uri = new Uri(options.BlobContainerUri!);
            AiPreviewValidator.Check(uri.Scheme == "https" && uri.UserInfo.Length == 0 &&
                uri.Query.Length == 0 && uri.Fragment.Length == 0 &&
                (uri.Host.EndsWith(".blob.core.windows.net", StringComparison.OrdinalIgnoreCase) ||
                 uri.Host.Equals("onelake.blob.fabric.microsoft.com", StringComparison.OrdinalIgnoreCase)),
                "Invalid preview storage endpoint");
            return new AzureAiPreviewObjectReader(new BlobContainerClient(uri, AzureCredential(config)), options.Prefix);
        });
        services.AddScoped<AiReviewService>();
        services.AddHttpClient("ai-recommendation-fabric", client => client.Timeout = TimeSpan.FromSeconds(20))
            .RemoveAllLoggers().ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });
        services.AddSingleton<AiRecommendationJobs>();
        services.AddSingleton<IAiWorkflowStateProvider>(_ =>
            config["AiWorkflow:Provider"] == "pinned-local"
                ? new PinnedLocalAiWorkflowStateProvider(config["AiWorkflow:LocalSnapshotPath"] ?? "",
                    config["AiWorkflow:SnapshotFingerprint"] ?? "")
                : new UnconfiguredAiWorkflowStateProvider());
        services.AddScoped<AiWorkflowReadinessService>();
        services.AddSingleton<IAiTargetDesignStore>(_ =>
            config.GetValue<bool>("AiTargetDesigns:Enabled") && config["AiTargetDesigns:Backend"] == "local"
                ? new LocalAiTargetDesignStore(config["AiTargetDesigns:LocalRoot"] ?? "")
                : new UnconfiguredAiTargetDesignStore());
        services.AddScoped<AiTargetDesignService>();
        return services;
    }
}

public sealed class AiPreviewInvalidException(string message) : Exception(message);
public sealed class AiPreviewMissingException : Exception;
