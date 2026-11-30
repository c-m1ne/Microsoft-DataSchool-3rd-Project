// 2026-11-30(월) [내보낸 시각을 대상 테이블 컬럼에 넣으려고] StartAsync에 exportedAt(한국 시간) 매개변수 추가
// 2026-11-30(월) [대상 DB에 만들 테이블 구조(CREATE TABLE)를 파이프라인에 넘기려고] StartAsync에 schemaDdl 매개변수 추가
// 2026-11-29(일) [Gold 테이블을 대상 DB로 내보내는 Fabric 파이프라인을 시작하려고] 실행기 인터페이스와 Fabric 구현 추가
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Azure.Core;
using Azure.Identity;

namespace Maps.Api.Integrations;

public interface IExportRunner
{
    bool Configured { get; }
    Task<string> StartAsync(Guid pipelineId, string tableName, string? schemaDdl, string exportedAt, CancellationToken ct);
    Task<string?> ReadStatusAsync(Guid pipelineId, string jobId, CancellationToken ct);
}

public sealed class NotConfiguredExportRunner : IExportRunner
{
    public bool Configured => false;
    public Task<string> StartAsync(Guid pipelineId, string tableName, string? schemaDdl, string exportedAt, CancellationToken ct) => throw new InvalidOperationException("Export runner is not configured.");
    public Task<string?> ReadStatusAsync(Guid pipelineId, string jobId, CancellationToken ct) => Task.FromResult<string?>(null);
}

public sealed class FabricExportRunner(HttpClient http, TokenCredential credential, Guid workspace) : IExportRunner
{
    public bool Configured => true;

    // 내보내기 파이프라인이 있는 작업 영역 ID를 따로 두고, 없으면 Fabric:WorkspaceId를 쓴다 (둘이 같은 작업 영역인지는 확인 안 됨)
    public static IExportRunner Create(IHttpClientFactory factory, IConfiguration settings)
    {
        var raw = settings["Fabric:ExportWorkspaceId"] ?? settings["Fabric:WorkspaceId"];
        return Guid.TryParse(raw, out var workspace) && workspace != Guid.Empty
            ? new FabricExportRunner(factory.CreateClient("mapping-fabric"), new DefaultAzureCredential(), workspace)
            : new NotConfiguredExportRunner();
    }

    public async Task<string> StartAsync(Guid pipelineId, string tableName, string? schemaDdl, string exportedAt, CancellationToken ct)
    {
        // SchemaDdl 매개변수가 없는 기존 파이프라인이 거부하지 않도록 값이 있을 때만 보낸다 (파이프라인에 이 매개변수가 있는지는 확인 안 됨)
        // ExportedAt은 한국 시간 문자열(yyyy-MM-dd HH:mm:ss)이고, 파이프라인이 EXPORTED_AT 컬럼에 그대로 넣는다 (파이프라인에 이 매개변수가 있어야 한다)
        var parameters = new Dictionary<string, string> { ["TableName"] = tableName, ["ExportedAt"] = exportedAt };
        if (!string.IsNullOrWhiteSpace(schemaDdl)) parameters["SchemaDdl"] = schemaDdl;
        using var request = new HttpRequestMessage(HttpMethod.Post, $"v1/workspaces/{workspace:D}/items/{pipelineId:D}/jobs/instances?jobType=Pipeline");
        await Authorize(request, ct);
        request.Content = JsonContent.Create(new { executionData = new { parameters } });
        using var response = await http.SendAsync(request, ct);
        var prefix = $"/v1/workspaces/{workspace:D}/items/{pipelineId:D}/jobs/instances/";
        if (response.StatusCode != HttpStatusCode.Accepted)
            throw new HttpRequestException("Fabric export request was not accepted.", null, response.StatusCode);
        if (response.Headers.Location is not { IsAbsoluteUri: true } location ||
            location.Scheme != Uri.UriSchemeHttps || location.Host != "api.fabric.microsoft.com" ||
            !location.AbsolutePath.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ||
            !Guid.TryParseExact(location.AbsolutePath[prefix.Length..], "D", out var job))
            throw new HttpRequestException("Fabric did not return a verified job identifier.");
        return job.ToString("D");
    }

    public async Task<string?> ReadStatusAsync(Guid pipelineId, string jobId, CancellationToken ct)
    {
        if (!Guid.TryParse(jobId, out var job)) return null;
        using var request = new HttpRequestMessage(HttpMethod.Get, $"v1/workspaces/{workspace:D}/items/{pipelineId:D}/jobs/instances/{job:D}");
        await Authorize(request, ct);
        using var response = await http.SendAsync(request, ct);
        if (!response.IsSuccessStatusCode) return null;
        using var doc = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct);
        return doc is not null && doc.RootElement.TryGetProperty("status", out var status) && status.ValueKind == JsonValueKind.String
            ? status.GetString() : null;
    }

    async Task Authorize(HttpRequestMessage request, CancellationToken ct)
    {
        var token = await credential.GetTokenAsync(new TokenRequestContext(["https://api.fabric.microsoft.com/.default"]), ct);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
    }
}
