using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Azure.Core;
using Azure.Identity;

namespace Maps.Api.Integrations;

public sealed class FabricMappingJobs(HttpClient http, TokenCredential credential, Guid workspace, Guid notebook, Guid pipeline)
{
    public static FabricMappingJobs? Create(IHttpClientFactory factory, IConfiguration settings)
    {
        if (!Guid.TryParse(settings["Fabric:MappingWorkspaceId"], out var workspace) || workspace == Guid.Empty ||
            !Guid.TryParse(settings["Fabric:MappingNotebookId"], out var notebook) || notebook == Guid.Empty ||
            !Guid.TryParse(settings["Fabric:MappingPipelineId"], out var pipeline) || pipeline == Guid.Empty ||
            notebook == pipeline) return null;
        return new(factory.CreateClient("mapping-fabric"), new DefaultAzureCredential(), workspace, notebook, pipeline);
    }

    public Task<string> StartPreparationAsync(Dictionary<string, string> executionRequest, CancellationToken ct)
    {
        // Preparation does not execute the mapping engine. Preserve the published notebook parameter names.
        var parameters = new Dictionary<string, string>
        {
            ["request_json"] = JsonSerializer.Serialize(executionRequest),
            ["authorization_mode"] = "SQL_PREPARE",
        };
        return StartAsync(notebook,
            $"v1/workspaces/{workspace:D}/notebooks/{notebook:D}/jobs/execute/instances?beta=false",
            new
            {
                parameters = parameters.Select(item => new { name = item.Key, value = item.Value, type = "Text" }),
                executionData = new { compute = "Spark" },
            }, ct);
    }

    public Task<string> StartExecutionAsync(Dictionary<string, string> executionRequest, CancellationToken ct) =>
        StartAsync(pipeline, $"v1/workspaces/{workspace:D}/items/{pipeline:D}/jobs/instances?jobType=Pipeline",
            new { executionData = new { parameters = new Dictionary<string, string>
            {
                ["request_json"] = JsonSerializer.Serialize(executionRequest),
            } } }, ct);

    async Task<string> StartAsync(Guid itemId, string path, object body, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, path);
        var token = await credential.GetTokenAsync(new TokenRequestContext(["https://api.fabric.microsoft.com/.default"]), ct);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
        request.Content = JsonContent.Create(body);
        using var response = await http.SendAsync(request, ct);
        var prefix = $"/v1/workspaces/{workspace:D}/items/{itemId:D}/jobs/instances/";
        if (response.StatusCode != HttpStatusCode.Accepted ||
            response.Headers.Location is not { IsAbsoluteUri: true } location ||
            location.Scheme != Uri.UriSchemeHttps || location.Host != "api.fabric.microsoft.com" ||
            !location.AbsolutePath.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ||
            !Guid.TryParseExact(location.AbsolutePath[prefix.Length..], "D", out var job))
            throw new HttpRequestException("Fabric did not return a verified job identifier.");
        return job.ToString("D");
    }

    public async Task<string?> ReadStatusAsync(Guid job, CancellationToken ct, bool preparation = false)
    {
        var item = preparation ? notebook : pipeline;
        using var request = new HttpRequestMessage(HttpMethod.Get,
            $"v1/workspaces/{workspace:D}/items/{item:D}/jobs/instances/{job:D}");
        var token = await credential.GetTokenAsync(new TokenRequestContext(["https://api.fabric.microsoft.com/.default"]), ct);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
        using var response = await http.SendAsync(request, ct);
        if (!response.IsSuccessStatusCode) return null;
        using var doc = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct);
        if (doc is null || !doc.RootElement.TryGetProperty("status", out var status) || status.ValueKind != JsonValueKind.String)
            return null;
        return status.GetString() is { } value && value is "NotStarted" or "InProgress" or "Completed" or "Succeeded" or "Failed" or "Cancelled" or "Deduped"
            ? value : null;
    }
}
