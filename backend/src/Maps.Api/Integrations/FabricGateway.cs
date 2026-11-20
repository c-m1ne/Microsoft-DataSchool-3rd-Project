// 2026-11-16(월) [사이트에서 Fabric 파이프라인을 실행하고 상태를 읽어야 해서] Fabric REST 호출 게이트웨이 추가
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Azure.Core;

namespace Maps.Api.Integrations;

// 2026-11-19(목) [적재와 프로파일링 · DQ를 두 파이프라인으로 나눠서] 두 번째 파이프라인 ID(profilingPipelineId)를 받도록 수정 (비어 있으면 두 번째 파이프라인은 시작하지 않는다)
// 2026-11-20(금) [승인한 파일만 Silver에 반영하려고] 세 번째 파이프라인 ID(silverPipelineId)를 받도록 수정 (비어 있으면 Silver 적재는 시작하지 않는다)
public class FabricGateway(HttpClient http, TokenCredential credential, string workspaceId, string pipelineId, string? profilingPipelineId, string? silverPipelineId, ILogger<FabricGateway> log) : IFabricGateway
{
    static readonly string[] Scope = ["https://api.fabric.microsoft.com/.default"];

    public Task<string?> StartPipelineAsync(PipelineStartRequest request, CancellationToken ct) => StartAsync(pipelineId, request, null, ct);

    public Task<string?> StartProfilingAsync(PipelineStartRequest request, IReadOnlyList<string> fileIds, CancellationToken ct) =>
        string.IsNullOrWhiteSpace(profilingPipelineId) ? Task.FromResult<string?>(null) : StartAsync(profilingPipelineId, request, fileIds, ct);

    // 2026-11-20(금) [Silver 적재는 batch_id와 file_ids만 필요해서] 매개 변수 딕셔너리를 받아 실행하는 공통 함수로 분리
    public Task<string?> StartSilverLoadAsync(string batchId, IReadOnlyList<string> fileIds, CancellationToken ct) =>
        string.IsNullOrWhiteSpace(silverPipelineId)
            ? Task.FromResult<string?>(null)
            : RunAsync(silverPipelineId, new Dictionary<string, string> { ["batch_id"] = batchId, ["file_ids"] = JsonSerializer.Serialize(fileIds) }, ct);

    public Task<FabricRunInfo?> GetSilverRunAsync(string runId, CancellationToken ct) =>
        string.IsNullOrWhiteSpace(silverPipelineId) ? Task.FromResult<FabricRunInfo?>(null) : ReadRunAsync(silverPipelineId, runId, ct);

    Task<string?> StartAsync(string targetPipelineId, PipelineStartRequest request, IReadOnlyList<string>? fileIds, CancellationToken ct)
    {
        // 매개 변수 전달 형식(executionData.parameters)은 문서로 확인하지 못해 호출 시험으로 확인한다
        var parameters = new Dictionary<string, string>
        {
            ["ingest_date"] = request.IngestDate,
            ["batch_id"] = request.BatchId,
            ["customer_id"] = request.CustomerId,
            ["customer_name"] = request.CustomerName,
        };
        // 파이프라인의 file_ids는 문자열 매개 변수라 JSON 배열 문자열로 넘긴다 (ForEach가 @json(...)으로 읽는다)
        if (fileIds is not null) parameters["file_ids"] = JsonSerializer.Serialize(fileIds);
        // 2026-11-20(금) [Bronze가 웹이 발급한 file_id를 그대로 저장하게 되어] 적재 파이프라인에는 files(JSON 배열 문자열)를 함께 넘긴다
        if (fileIds is null && request.Files is { Count: > 0 }) parameters["files"] = JsonSerializer.Serialize(request.Files);
        return RunAsync(targetPipelineId, parameters, ct);
    }

    async Task<string?> RunAsync(string targetPipelineId, Dictionary<string, string> parameters, CancellationToken ct)
    {
        var body = new { executionData = new { parameters } };
        using var res = await SendAsync(HttpMethod.Post, $"v1/workspaces/{workspaceId}/items/{targetPipelineId}/jobs/instances?jobType=Pipeline", body, ct);
        if (res.StatusCode != HttpStatusCode.Accepted)
            throw new HttpRequestException($"Fabric 실행 요청이 거부됐어요. {(int)res.StatusCode} {Trim(await res.Content.ReadAsStringAsync(ct))}");

        // 202 응답의 Location 마지막 구간이 실행 ID다
        var id = res.Headers.Location?.AbsolutePath.TrimEnd('/').Split('/').LastOrDefault();
        if (!Guid.TryParse(id, out _)) throw new HttpRequestException("Fabric 응답에서 실행 ID를 찾지 못했어요.");
        return id;
    }

    public Task<FabricRunInfo?> GetRunAsync(string fabricRunId, CancellationToken ct) => ReadRunAsync(pipelineId, fabricRunId, ct);

    public Task<FabricRunInfo?> GetProfilingRunAsync(string runId, CancellationToken ct) =>
        string.IsNullOrWhiteSpace(profilingPipelineId) ? Task.FromResult<FabricRunInfo?>(null) : ReadRunAsync(profilingPipelineId, runId, ct);

    async Task<FabricRunInfo?> ReadRunAsync(string targetPipelineId, string fabricRunId, CancellationToken ct)
    {
        using var res = await SendAsync(HttpMethod.Get, $"v1/workspaces/{workspaceId}/items/{targetPipelineId}/jobs/instances/{fabricRunId}", null, ct);
        if (!res.IsSuccessStatusCode)
            throw new HttpRequestException($"Fabric 상태 조회가 실패했어요. {(int)res.StatusCode} {Trim(await res.Content.ReadAsStringAsync(ct))}");

        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
        var root = doc.RootElement;
        var status = Str(root, "status") switch
        {
            "Completed" => "succeeded",
            "Failed" or "Cancelled" => "failed",
            "NotStarted" or "InProgress" => "running",
            _ => "unknown",
        };
        var reason = root.TryGetProperty("failureReason", out var fr) && fr.ValueKind == JsonValueKind.Object ? fr.GetRawText() : null;
        return new FabricRunInfo(status, Time(root, "startTimeUtc"), Time(root, "endTimeUtc"), reason, await GetStepsAsync(fabricRunId, ct));
    }

    // 단계 조회 응답 형태는 문서로 확인하지 못해, 읽지 못하면 단계 없이 상태만 돌려준다
    async Task<IReadOnlyList<FabricStep>> GetStepsAsync(string fabricRunId, CancellationToken ct)
    {
        try
        {
            var body = new
            {
                filters = Array.Empty<object>(),
                orderBy = new[] { new { orderBy = "ActivityRunStart", order = "ASC" } },
                lastUpdatedAfter = DateTime.UtcNow.AddDays(-2).ToString("O"),
                lastUpdatedBefore = DateTime.UtcNow.AddDays(1).ToString("O"),
            };
            using var res = await SendAsync(HttpMethod.Post, $"v1/workspaces/{workspaceId}/datapipelines/pipelineruns/{fabricRunId}/queryactivityruns", body, ct);
            if (!res.IsSuccessStatusCode) return [];
            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
            if (!doc.RootElement.TryGetProperty("value", out var items) || items.ValueKind != JsonValueKind.Array) return [];
            return items.EnumerateArray()
                .Select(a => new FabricStep(Str(a, "activityName") ?? "", Str(a, "status") switch
                {
                    "Succeeded" => "succeeded",
                    "Failed" or "Cancelled" => "failed",
                    "InProgress" or "Queued" => "running",
                    _ => "unknown",
                }))
                .Where(s => s.Name.Length > 0)
                .ToList();
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning(ex, "Fabric 단계 조회를 읽지 못했어요.");
            return [];
        }
    }

    async Task<HttpResponseMessage> SendAsync(HttpMethod method, string path, object? body, CancellationToken ct)
    {
        var token = await credential.GetTokenAsync(new TokenRequestContext(Scope), ct);
        var req = new HttpRequestMessage(method, path);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
        if (body is not null) req.Content = JsonContent.Create(body);
        return await http.SendAsync(req, ct);
    }

    static string? Str(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    static DateTime? Time(JsonElement e, string name) =>
        Str(e, name) is { } s && DateTime.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var t) ? t : null;

    static string Trim(string s) => s.Length > 300 ? s[..300] : s;
}
