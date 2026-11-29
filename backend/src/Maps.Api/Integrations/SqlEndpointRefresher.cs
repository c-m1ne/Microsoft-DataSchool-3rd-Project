// 2026-11-16(월) [적재 직후 SQL 분석 엔드포인트에 새 테이블이 늦게 보이는 문제]를 줄이려고 메타데이터 새로고침 호출 추가
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Azure.Core;

namespace Maps.Api.Integrations;

public interface ISqlEndpointRefresher
{
    /// <summary>엔드포인트 메타데이터를 지금 동기화하도록 요청한다. 실패해도 예외를 내지 않는다(읽기는 계속 재시도하므로).</summary>
    Task RefreshAsync(CancellationToken ct);
}

public class NotConfiguredSqlEndpointRefresher : ISqlEndpointRefresher
{
    public Task RefreshAsync(CancellationToken ct) => Task.CompletedTask;
}

public class FabricSqlEndpointRefresher(HttpClient http, TokenCredential credential, string workspaceId, string sqlEndpointId, ILogger<FabricSqlEndpointRefresher> log) : ISqlEndpointRefresher
{
    static readonly string[] Scope = ["https://api.fabric.microsoft.com/.default"];
    static readonly TimeSpan MaxWait = TimeSpan.FromSeconds(20);

    public async Task RefreshAsync(CancellationToken ct)
    {
        try
        {
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
            limit.CancelAfter(MaxWait);
            var token = await credential.GetTokenAsync(new TokenRequestContext(Scope), limit.Token);

            using var req = new HttpRequestMessage(HttpMethod.Post, $"v1/workspaces/{workspaceId}/sqlEndpoints/{sqlEndpointId}/refreshMetadata") { Content = JsonContent.Create(new { }) };
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
            using var res = await http.SendAsync(req, limit.Token);

            // 202면 오래 걸리는 작업이라 Location을 따라 끝날 때까지 기다린다
            if (res.StatusCode == HttpStatusCode.Accepted && res.Headers.Location is { } location)
            {
                var wait = res.Headers.RetryAfter?.Delta ?? TimeSpan.FromSeconds(2);
                while (true)
                {
                    await Task.Delay(wait < TimeSpan.FromSeconds(1) ? TimeSpan.FromSeconds(1) : wait, limit.Token);
                    using var poll = new HttpRequestMessage(HttpMethod.Get, location);
                    poll.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
                    using var pr = await http.SendAsync(poll, limit.Token);
                    if (pr.StatusCode != HttpStatusCode.Accepted && !pr.IsSuccessStatusCode) { log.LogWarning("SQL 엔드포인트 새로고침 상태 조회가 실패했어요. status={Status}", (int)pr.StatusCode); return; }
                    if (pr.IsSuccessStatusCode && pr.Headers.Location is null) return;
                    wait = pr.Headers.RetryAfter?.Delta ?? TimeSpan.FromSeconds(2);
                }
            }
            if (!res.IsSuccessStatusCode)
                log.LogWarning("SQL 엔드포인트 새로고침 요청이 거부됐어요. status={Status}", (int)res.StatusCode);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            log.LogWarning("SQL 엔드포인트 새로고침을 끝내지 못했어요. reason={Reason}", ex.GetType().Name);
        }
    }
}
