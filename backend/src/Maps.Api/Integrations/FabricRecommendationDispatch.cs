using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Azure.Core;

namespace Maps.Api.Integrations;

public record FabricRecommendationReceipt(Guid JobId, DateTimeOffset PollAfterUtc);

public sealed class FabricRecommendationDispatch(HttpClient http, TokenCredential credential,
    Guid workspace, Guid notebook)
{
    const string Host = "api.fabric.microsoft.com";
    static readonly TokenRequestContext Scope = new(["https://api.fabric.microsoft.com/.default"]);
    readonly string path = $"/v1/workspaces/{workspace:D}/items/{notebook:D}/jobs/instances";
    readonly string executionPath = $"/v1/workspaces/{workspace:D}/notebooks/{notebook:D}/jobs/execute/instances?beta=false";

    async Task<HttpResponseMessage> SendAsync(HttpMethod method, string relativePath, object? body, CancellationToken ct)
    {
        var token = await credential.GetTokenAsync(Scope, ct);
        using var request = new HttpRequestMessage(method, $"https://{Host}{relativePath}");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
        if (body is not null) request.Content = JsonContent.Create(body);
        return await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
    }

    public async Task<FabricRecommendationReceipt> StartAsync(string key, CancellationToken ct)
    {
        AiPreviewValidator.Fingerprint(key);
        using var response = await SendAsync(HttpMethod.Post, executionPath, new {
            parameters = new[]
            {
                new { name = "recommendation_job_id", value = (object)key, type = "Text" },
                new { name = "_inlineInstallationEnabled", value = (object)true, type = "Boolean" },
            },
        }, ct);
        if (response.StatusCode != HttpStatusCode.Accepted)
            throw new HttpRequestException("Fabric did not accept the execution request", null, response.StatusCode);
        var location = response.Headers.Location;
        if (location is not { IsAbsoluteUri: true, Scheme: "https", Host: Host, IsDefaultPort: true } ||
            location.UserInfo.Length != 0 || location.Query.Length != 0 || location.Fragment.Length != 0 ||
            !location.AbsolutePath.StartsWith(path + "/", StringComparison.OrdinalIgnoreCase) ||
            !Guid.TryParseExact(location.AbsolutePath[(path.Length + 1)..], "D", out var job) || job == Guid.Empty)
            throw new InvalidDataException("Unverified Fabric job location");
        var retry = response.Headers.RetryAfter;
        return new(job, retry?.Date ?? DateTimeOffset.UtcNow + (retry?.Delta ?? TimeSpan.Zero));
    }

    public async Task<string> StatusAsync(Guid job, CancellationToken ct)
    {
        using var response = await SendAsync(HttpMethod.Get, $"{path}/{job:D}", null, ct);
        response.EnsureSuccessStatusCode();
        using var details = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct)
            ?? throw new InvalidDataException("Missing Fabric job status");
        if (!Guid.TryParse(details.RootElement.GetProperty("id").GetString(), out var returned) || returned != job)
            throw new InvalidDataException("Mismatched Fabric job status");
        return details.RootElement.GetProperty("status").GetString() switch {
            "NotStarted" => "queued",
            "InProgress" => "running",
            "Completed" => "finished",
            "Failed" or "Cancelled" or "Deduped" => "failed",
            _ => throw new InvalidDataException("Unknown Fabric job status"),
        };
    }
}
