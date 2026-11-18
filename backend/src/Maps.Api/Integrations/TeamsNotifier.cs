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
public class TeamsWebhookNotifier(HttpClient http, string? adminUrl, string? requesterUrl, string? siteUrl = null) : ITeamsNotifier
{
    string? UrlOf(string target) => target switch { "admin" => adminUrl, "requester" => requesterUrl, _ => null };

    public bool IsConfigured(string target) => !string.IsNullOrWhiteSpace(UrlOf(target));

    public static object BuildCardMessage(string text, string? buttonTitle = null, string? buttonUrl = null) => new
    {
        type = "message",
        attachments = new[]
        {
            new
            {
                contentType = "application/vnd.microsoft.card.adaptive",
                contentUrl = (string?)null,
                content = new Dictionary<string, object>
                {
                    ["$schema"] = "http://adaptivecards.io/schemas/adaptive-card.json",
                    ["type"] = "AdaptiveCard",
                    ["version"] = "1.4",
                    ["body"] = new object[] { new { type = "TextBlock", text, wrap = true } },
                    ["actions"] = string.IsNullOrWhiteSpace(buttonUrl) || string.IsNullOrWhiteSpace(buttonTitle)
                        ? Array.Empty<object>()
                        : new object[] { new { type = "Action.OpenUrl", title = buttonTitle, url = buttonUrl } },
                },
            },
        },
    };

    public async Task SendAsync(string target, string text, CancellationToken ct)
    {
        var url = UrlOf(target);
        if (string.IsNullOrWhiteSpace(url)) throw new TeamsSendException("Teams 웹후크가 설정되지 않았어요.");
        try
        {
            // 2026-11-16(월) [{"text"} 본문은 접수만 되고 채널에 글이 올라오지 않아서] Workflows 웹후크가 받는 Adaptive Card 메시지 형식으로 수정
            // 2026-11-16(월) [Teams 메시지에서 바로 사이트로 들어가도록] 사이트 주소가 있으면 채널별 문구의 열기 버튼을 카드에 추가
            // 2026-11-18(수) [요청사를 회원사로 통일]하면서 열기 버튼 문구 수정
            var button = target == "admin" ? "관리자 페이지 열기" : "회원사 페이지 열기";
            using var res = await http.PostAsJsonAsync(url, BuildCardMessage(text, button, siteUrl), ct);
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
