// 2026-11-24(화) [랜딩의 서비스 문의 · 회원사 가입 신청 접수]를 위해 로그인 없이 받는 접수 엔드포인트 추가
using System.Text.RegularExpressions;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Http.Metadata;

namespace Maps.Api.Endpoints;

public record InquiryBody(string? Kind, string? Company, string? Name, string? Title, string? Tel, string? Email, string? ServiceType, string? Body, string? Website, bool Consent);

public static partial class InquiryEndpoints
{
    public const string RateLimitPolicy = "inquiry";
    // 2026-11-30(월) [보안 상태 팝업이 같은 기본값을 읽게] 문의 횟수 제한 기본값을 상수로 분리
    public const int DefaultPermit = 5;
    public const int DefaultWindowMinutes = 10;
    const int MaxBodyBytes = 32 * 1024;

    [GeneratedRegex(@"^[^\s@]+@[^\s@]+\.[^\s@]+$")] private static partial Regex EmailRx();
    [GeneratedRegex(@"^[0-9 +\-()]+$")] private static partial Regex TelRx();
    [GeneratedRegex(@"[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]")] private static partial Regex ControlRx();

    public static void MapInquiries(this IEndpointRouteBuilder app)
    {
        // 접수 내용은 DB에 남기지 않고 관리자 Teams 채널로만 보낸다 (동의 안내의 보유 기간을 서버가 따로 지킬 필요가 없도록)
        app.MapPost("/api/inquiries", async (InquiryBody b, ITeamsNotifier teams, ILogger<Program> log, CancellationToken ct) =>
        {
            // 사람이 채우지 않는 숨김 칸에 값이 있으면 봇으로 보고, 알리지 않은 채 성공처럼 응답한다
            if (!string.IsNullOrEmpty(b.Website)) return Results.Ok();

            var (v, error) = Validate(b);
            if (error is not null) return Results.BadRequest(new { message = error });
            if (!teams.IsConfigured("admin"))
                return Results.Json(new { message = "지금은 접수할 수 없습니다. 잠시 뒤에 다시 시도해 주세요" }, statusCode: StatusCodes.Status503ServiceUnavailable);

            try
            {
                await teams.SendAsync("admin", BuildText(v!), ct);
                return Results.Ok();
            }
            catch (TeamsSendException ex)
            {
                // 접수 내용(개인정보)은 로그에 남기지 않는다
                log.LogError("문의 Teams 알림을 보내지 못했어요. kind={Kind} status={Status} reason={Reason}", v!.Kind, ex.StatusCode, ex.Message);
                return Results.Json(new { message = "접수하지 못했습니다. 잠시 뒤에 다시 시도해 주세요" }, statusCode: StatusCodes.Status502BadGateway);
            }
        })
        .AllowAnonymous()
        .RequireRateLimiting(RateLimitPolicy)
        .WithMetadata(new RequestSizeLimitMetadata(MaxBodyBytes));
    }

    sealed record RequestSizeLimitMetadata(long? MaxRequestBodySize) : IRequestSizeLimitMetadata;

    public sealed record Clean(string Kind, string Company, string Name, string Title, string Tel, string Email, string? ServiceType, string Body);

    static string Clip(string? s) => ControlRx().Replace((s ?? "").Replace("\r\n", "\n").Replace('\r', '\n'), "").Trim();

    internal static (Clean? Value, string? Error) Validate(InquiryBody b)
    {
        var kind = Clip(b.Kind);
        if (kind is not ("join" or "ask")) return (null, "접수 종류가 올바르지 않습니다");
        if (!b.Consent) return (null, "개인정보 수집 · 이용에 동의해 주세요");

        var company = Clip(b.Company);
        var name = Clip(b.Name);
        var title = Clip(b.Title);
        var tel = Clip(b.Tel);
        var email = Clip(b.Email);
        var body = Clip(b.Body);
        var service = Clip(b.ServiceType);

        if (company.Length == 0) return (null, "회사명을 입력해 주세요");
        if (name.Length == 0) return (null, "이름을 입력해 주세요");
        if (title.Length == 0) return (null, "직급/직책을 입력해 주세요");
        if (company.Length > 100 || name.Length > 50 || title.Length > 50) return (null, "입력한 내용이 너무 깁니다");
        if (tel.Length == 0 || tel.Length > 30 || !TelRx().IsMatch(tel) || tel.Count(char.IsDigit) < 8) return (null, "연락처를 다시 확인해 주세요");
        if (email.Length == 0 || email.Length > 254 || !EmailRx().IsMatch(email)) return (null, "이메일 형식을 다시 확인해 주세요");
        if (body.Length > 2000) return (null, "내용이 너무 깁니다");
        if (kind == "ask" && body.Length == 0) return (null, "문의 내용을 입력해 주세요");
        if (kind == "join")
        {
            if (service is not ("general" or "linked")) return (null, "서비스 유형을 선택해 주세요");
        }
        else service = "";
        return (new Clean(kind, company, name, title, tel, email, service.Length == 0 ? null : service, body), null);
    }

    // Teams 카드 글에서 링크 · 태그로 읽히는 괄호를 전각으로 바꿔, 접수 내용이 링크나 서식으로 보이지 않게 한다
    static string Plain(string s) => s.Replace('[', '［').Replace(']', '］').Replace('<', '＜').Replace('>', '＞');

    internal static string BuildText(Clean c)
    {
        var lines = new List<string>
        {
            c.Kind == "join" ? "회원사 가입 신청이 들어왔어요" : "서비스 문의가 들어왔어요",
            $"회사명: {Plain(c.Company)}",
            $"이름: {Plain(c.Name)} ({Plain(c.Title)})",
            $"연락처: {Plain(c.Tel)}",
            $"이메일: {Plain(c.Email)}",
        };
        if (c.Kind == "join") lines.Add($"서비스 유형: {(c.ServiceType == "linked" ? "서비스 연동 회원사" : "일반회원사")}");
        if (c.Body.Length > 0) lines.Add((c.Kind == "join" ? "요청 사항: " : "문의 내용: ") + Plain(c.Body).Replace("\n", "\n\n"));
        return string.Join("\n\n", lines);
    }
}
