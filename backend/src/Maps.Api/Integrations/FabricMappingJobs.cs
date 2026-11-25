using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Azure.Core;
using Azure.Identity;

namespace Maps.Api.Integrations;

public sealed class FabricMappingJobs(HttpClient http, TokenCredential credential, Guid workspace, Guid notebook)
{
    public static FabricMappingJobs? Create(IHttpClientFactory factory, IConfiguration settings)
    {
        if (!Guid.TryParse(settings["Fabric:MappingWorkspaceId"], out var workspace) || workspace == Guid.Empty ||
            !Guid.TryParse(settings["Fabric:MappingNotebookId"], out var notebook) || notebook == Guid.Empty) return null;
        return new(factory.CreateClient("mapping-fabric"), new DefaultAzureCredential(), workspace, notebook);
    }

    public async Task<string> StartAsync(string phase, Guid batch, Guid release, Guid? dispatch, CancellationToken ct)
    {
        var parameters = new Dictionary<string, string>
        {
            ["phase"] = phase, ["batch_id"] = batch.ToString("D"), ["release_id"] = release.ToString("D"),
            ["authorization_mode"] = "SQL",
        };
        if (dispatch.HasValue) parameters["dispatch_id"] = dispatch.Value.ToString("D");

        using var request = new HttpRequestMessage(HttpMethod.Post,
            $"v1/workspaces/{workspace:D}/notebooks/{notebook:D}/jobs/execute/instances?beta=false");
        var token = await credential.GetTokenAsync(new TokenRequestContext(["https://api.fabric.microsoft.com/.default"]), ct);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
        request.Content = JsonContent.Create(new
        {
            parameters = parameters.Select(item => new { name = item.Key, value = item.Value, type = "Text" }),
            executionData = new { compute = "Spark" },
        });
        using var response = await http.SendAsync(request, ct);
        var prefix = $"/v1/workspaces/{workspace:D}/items/{notebook:D}/jobs/instances/";
        if (response.StatusCode != HttpStatusCode.Accepted ||
            response.Headers.Location is not { IsAbsoluteUri: true } location ||
            location.Scheme != Uri.UriSchemeHttps || location.Host != "api.fabric.microsoft.com" ||
            !location.AbsolutePath.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ||
            !Guid.TryParseExact(location.AbsolutePath[prefix.Length..], "D", out var job))
            throw new HttpRequestException("Fabric did not return a verified notebook job identifier.");
        return job.ToString("D");
    }

    public async Task<string?> ReadStatusAsync(Guid job, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get,
            $"v1/workspaces/{workspace:D}/items/{notebook:D}/jobs/instances/{job:D}");
        var token = await credential.GetTokenAsync(new TokenRequestContext(["https://api.fabric.microsoft.com/.default"]), ct);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
        using var response = await http.SendAsync(request, ct);
        if (!response.IsSuccessStatusCode) return null;
        using var doc = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct);
        if (doc is null || !doc.RootElement.TryGetProperty("status", out var status) || status.ValueKind != JsonValueKind.String)
            return null;
        return status.GetString() is { } value && value is "NotStarted" or "InProgress" or "Completed" or "Failed" or "Cancelled" or "Deduped"
            ? value : null;
    }
}
