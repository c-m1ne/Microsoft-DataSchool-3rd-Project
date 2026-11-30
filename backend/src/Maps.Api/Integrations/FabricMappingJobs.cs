// 2026-11-26(목) [AI 매핑 다음 단계인 골드 테이블 적재를 Fabric 파이프라인으로 시작하려고] 골드 적재 시작 · 상태 조회와 Fabric:GoldPipelineId 설정 추가
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Azure.Core;
using Azure.Identity;

namespace Maps.Api.Integrations;

public sealed class FabricMappingJobs(HttpClient http, TokenCredential credential, Guid workspace, Guid notebook, Guid pipeline, Guid goldPipeline = default)
{
    static readonly Lazy<DefaultAzureCredential> SharedCredential = new(() => new DefaultAzureCredential());
    public bool GoldConfigured => goldPipeline != Guid.Empty;

    public static FabricMappingJobs? Create(IHttpClientFactory factory, IConfiguration settings)
    {
        if (!Guid.TryParse(settings["Fabric:MappingWorkspaceId"], out var workspace) || workspace == Guid.Empty ||
            !Guid.TryParse(settings["Fabric:MappingNotebookId"], out var notebook) || notebook == Guid.Empty ||
            !Guid.TryParse(settings["Fabric:MappingPipelineId"], out var pipeline) || pipeline == Guid.Empty ||
            notebook == pipeline) return null;
        // 2026-11-26(목) [골드 적재 연결 전에도 매핑 실행은 그대로 쓰도록] 골드 파이프라인 ID는 없어도 만들어지게 선택 설정으로 둠
        _ = Guid.TryParse(settings["Fabric:GoldPipelineId"], out var gold);
        return new(factory.CreateClient("mapping-fabric"), SharedCredential.Value, workspace, notebook, pipeline, gold == pipeline ? default : gold);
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

    // 2026-11-26(목) [골드 파이프라인이 요청 원문과 매핑 실행 ID를 둘 다 받아서] 두 값을 pipeline 매개변수로 넘기는 골드 적재 시작 추가
    public Task<string> StartGoldLoadAsync(Dictionary<string, string> executionRequest, string mappingRunId, CancellationToken ct) =>
        StartAsync(goldPipeline, $"v1/workspaces/{workspace:D}/items/{goldPipeline:D}/jobs/instances?jobType=Pipeline",
            new { executionData = new { parameters = new Dictionary<string, string>
            {
                ["request_json"] = JsonSerializer.Serialize(executionRequest),
                ["mapping_run_id"] = mappingRunId,
            } } }, ct);

    async Task<string> StartAsync(Guid itemId, string path, object body, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, path);
        var token = await credential.GetTokenAsync(new TokenRequestContext(["https://api.fabric.microsoft.com/.default"]), ct);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
        request.Content = JsonContent.Create(body);
        using var response = await http.SendAsync(request, ct);
        var prefix = $"/v1/workspaces/{workspace:D}/items/{itemId:D}/jobs/instances/";
        if (response.StatusCode != HttpStatusCode.Accepted)
            throw new HttpRequestException("Fabric job request was not accepted.", null, response.StatusCode);
        if (response.Headers.Location is not { IsAbsoluteUri: true } location ||
            location.Scheme != Uri.UriSchemeHttps || location.Host != "api.fabric.microsoft.com" ||
            !location.AbsolutePath.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ||
            !Guid.TryParseExact(location.AbsolutePath[prefix.Length..], "D", out var job))
            throw new HttpRequestException("Fabric did not return a verified job identifier.");
        return job.ToString("D");
    }

    // Only explicit rejection or pre-request authentication failure can release a preparation reservation.
    // Network errors, server errors, and malformed acceptance responses may hide an accepted job.
    public static bool IsDefinitePreparationRejection(Exception error) =>
        error is AuthenticationFailedException || error is HttpRequestException
        {
            StatusCode: HttpStatusCode.BadRequest or HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden
                or HttpStatusCode.NotFound or HttpStatusCode.TooManyRequests
        };

    public Task<string?> ReadStatusAsync(Guid job, CancellationToken ct, bool preparation = false) =>
        ReadJobStatusAsync(preparation ? notebook : pipeline, job, ct);

    public Task<string?> ReadGoldStatusAsync(Guid job, CancellationToken ct) => ReadJobStatusAsync(goldPipeline, job, ct);

    async Task<string?> ReadJobStatusAsync(Guid item, Guid job, CancellationToken ct)
    {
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
