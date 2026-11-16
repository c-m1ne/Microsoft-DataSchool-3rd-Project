// 2026-11-16(월) [제출 완료 화면의 Teams 알림(SCR-012)]을 보내려고 Teams 웹후크(Workflows) 전송기 추가
using System.Net.Http.Json;

namespace Maps.Api.Integrations;

public class TeamsSendException(string message, int? statusCode = null) : Exception(message)
{
    public int? StatusCode { get; } = statusCode;
}

public interface ITeamsNotifier
{
    bool IsConfigured(string target);
    Task SendAsync(string target, string text, CancellationToken ct);
}

public class NotConfiguredTeamsNotifier : ITeamsNotifier
{
    public bool IsConfigured(string target) => false;
    public Task SendAsync(string target, string text, CancellationToken ct) => throw new TeamsSendException("Teams 웹후크가 설정되지 않았어요.");
}

/// <summary>채널마다 Workflows 웹후크 주소가 있다. 주소는 비밀 값이라 로그나 예외 메시지에 넣지 않는다.</summary>
public class TeamsWebhookNotifier(HttpClient http, string? adminUrl, string? requesterUrl) : ITeamsNotifier
{
    string? UrlOf(string target) => target switch { "admin" => adminUrl, "requester" => requesterUrl, _ => null };

    public bool IsConfigured(string target) => !string.IsNullOrWhiteSpace(UrlOf(target));

    public async Task SendAsync(string target, string text, CancellationToken ct)
    {
        var url = UrlOf(target);
        if (string.IsNullOrWhiteSpace(url)) throw new TeamsSendException("Teams 웹후크가 설정되지 않았어요.");
        try
        {
            using var res = await http.PostAsJsonAsync(url, new { text }, ct);
            if (!res.IsSuccessStatusCode) throw new TeamsSendException("Teams가 알림을 받지 않았어요.", (int)res.StatusCode);
        }
        catch (HttpRequestException ex)
        {
            throw new TeamsSendException("Teams에 연결하지 못했어요.", (int?)ex.StatusCode);
        }
        catch (TaskCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new TeamsSendException("Teams 응답이 늦어요.");
        }
    }
}
