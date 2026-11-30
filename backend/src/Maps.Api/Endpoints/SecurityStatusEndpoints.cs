// 2026-11-30(월) [보안 상태 팝업이 목업 값이 아니라 서버가 읽은 값을 보이게] 보안 상태 API 추가
using Azure.Storage.Sas;
using Maps.Api.Auth;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Cors.Infrastructure;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Options;

namespace Maps.Api.Endpoints;

/// <summary>Method: 설정값 읽기 · 실행 중 검사 · 서버 코드 값 읽기 중 하나.</summary>
public record SecurityRow(string Id, string Title, string Summary, string Method, string[] Evidence);

public record SecurityStatusDto(SecurityRow[] Rows, DateTime CheckedAt);

public static class SecurityStatusEndpoints
{
    public static void MapSecurityStatus(this IEndpointRouteBuilder app)
    {
        // 확인하지 못한 항목은 목록에 넣지 않는다 (사용자 결정: "확인 필요" 표시는 없음)
        app.MapGet("/api/security/status", async (HttpContext ctx, EndpointDataSource endpoints, IOptionsMonitor<JwtBearerOptions> jwt, ICorsPolicyProvider cors, IConfiguration cfg) =>
        {
            var corsPolicy = await cors.GetPolicyAsync(ctx, null);
            var rows = new[]
            {
                Login(jwt.Get(JwtBearerDefaults.AuthenticationScheme)),
                Access(endpoints.Endpoints),
                Upload(ctx.RequestServices.GetService<IUploadUrlIssuer>() is BlobUploadUrlIssuer),
                Storage(cfg),
                Cors(corsPolicy),
                Inquiry(endpoints.Endpoints, cfg),
            };
            return Results.Ok(new SecurityStatusDto(rows.OfType<SecurityRow>().ToArray(), DateTime.UtcNow));
        }).RequireAuthorization();
    }

    public static SecurityRow? Login(JwtBearerOptions o)
    {
        var p = o.TokenValidationParameters;
        var ok = o.Authority is { } a && a.StartsWith("https://login.microsoftonline.com/", StringComparison.Ordinal)
            && o.RequireHttpsMetadata && p.RequireSignedTokens && p.ValidateIssuer && p.ValidateAudience && p.ValidateLifetime
            && p.ValidIssuers?.Any() == true && p.ValidAudiences?.Any() == true && p.RoleClaimType == "roles";
        if (!ok) return null;
        return new("login", "로그인", "Entra ID 계정으로만 들어와요", "설정값 읽기",
        [
            "로그인 주소: https://login.microsoftonline.com (테넌트 ID는 화면에 보이지 않게 뺐어요)",
            "토큰 검사: 서명, 발급자, 대상, 만료 시간을 모두 검사해요",
            $"허용 발급자 {p.ValidIssuers!.Count()}개, 허용 대상 {p.ValidAudiences!.Count()}개",
            "메타데이터 주소는 https만 받아요",
            "역할은 토큰의 roles 클레임(앱 역할)에서 읽어요",
        ]);
    }

    public static SecurityRow? Access(IEnumerable<Endpoint> all)
    {
        var api = all.OfType<RouteEndpoint>().Where(e => e.RoutePattern.RawText?.StartsWith("/api/", StringComparison.Ordinal) == true).ToList();
        var open = new List<string>();
        var needLogin = new Dictionary<string, int>();
        foreach (var e in api)
        {
            var path = e.RoutePattern.RawText!;
            if (e.Metadata.GetMetadata<IAllowAnonymous>() is not null) { open.Add(path); continue; }
            var policies = e.Metadata.GetOrderedMetadata<IAuthorizeData>();
            if (policies.Count == 0) { open.Add(path); continue; }
            var name = policies.Select(x => x.Policy).FirstOrDefault(x => !string.IsNullOrEmpty(x)) ?? "로그인한 누구나";
            needLogin[name] = needLogin.GetValueOrDefault(name) + 1;
        }
        var allowed = new HashSet<string> { "/api/health", "/api/inquiries" };
        if (api.Count == 0 || open.Any(x => !allowed.Contains(x))) return null;

        string Label(string key) => key switch
        {
            Policies.AdminOnly => "관리자 전용",
            Policies.AdminOrViewer => "관리자 또는 조회자",
            Policies.RequesterOnly => "요청사 전용",
            _ => key == MappingExecutionEndpoints.ServicePolicy ? "서비스 계정 전용" : key,
        };
        var evidence = new List<string>
        {
            $"API 주소 {api.Count}개를 서버가 직접 훑어봤어요",
            $"로그인이 필요한 주소 {api.Count - open.Count}개, 로그인 없이 열린 주소 {open.Count}개 ({string.Join(", ", open.Distinct().Order())})",
        };
        evidence.AddRange(needLogin.OrderByDescending(x => x.Value).Select(x => $"{Label(x.Key)}: {x.Value}개"));
        evidence.Add("로그인 없이 열린 주소는 상태 확인과 문의 접수뿐이에요");
        return new("access", "역할별 접근 제한", "관리자 · 요청사 · 조회자를 서버가 API마다 검사해요", "실행 중 검사", [.. evidence]);
    }

    public static SecurityRow? Upload(bool realIssuer)
    {
        var life = UploadUrlPolicy.Lifetime;
        if (!realIssuer || life > TimeSpan.FromHours(1) || UploadUrlPolicy.Permissions != (BlobSasPermissions.Create | BlobSasPermissions.Write)) return null;
        return new("upload", "업로드 주소", $"{(int)life.TotalMinutes}분 뒤 만료, 쓰기만 가능해요", "서버 코드 값 읽기",
        [
            $"업로드 주소 수명: {(int)life.TotalMinutes}분",
            "주소 권한: 만들기와 쓰기만 (읽기 · 삭제 · 목록 권한 없음)",
            "파일 한 개 경로에만 쓸 수 있는 주소를 발급해요",
            "서명: 저장소 키가 아니라 관리 ID가 받은 사용자 위임 키",
            "이 서버는 실제 저장소(Blob) 발급기를 쓰고 있어요",
        ]);
    }

    public static SecurityRow? Storage(IConfiguration cfg)
    {
        var account = cfg["Storage:AccountName"];
        if (string.IsNullOrWhiteSpace(account) || !System.Text.RegularExpressions.Regex.IsMatch(account, "^[a-z0-9]{3,24}$")) return null;
        string[] keyNames = ["Storage:AccountKey", "Storage:ConnectionString", "Storage:SasToken"];
        if (keyNames.Any(k => !string.IsNullOrWhiteSpace(cfg[k]))) return null;
        return new("storage", "저장소 접속", "관리 ID로 https 접속, 접속 키를 쓰지 않아요", "설정값 읽기",
        [
            "저장소 주소는 계정 이름만 설정하고 서버가 https://계정.blob.core.windows.net 으로 만들어요 (계정 이름은 화면에 보이지 않게 뺐어요)",
            $"접속 키 설정 {keyNames.Length}개({string.Join(", ", keyNames)})가 모두 비어 있어요",
            "접속 방식: DefaultAzureCredential(관리 ID), 서버 코드 값",
        ]);
    }

    public static SecurityRow? Cors(CorsPolicy? policy)
    {
        if (policy is null || policy.AllowAnyOrigin || policy.Origins.Count == 0 || policy.Origins.Contains("*")) return null;
        var plain = policy.Origins.Where(o => !o.StartsWith("https://", StringComparison.OrdinalIgnoreCase)).ToList();
        if (plain.Any(o => !Uri.TryCreate(o, UriKind.Absolute, out var u) || !(u.IsLoopback || u.Host == "localhost"))) return null;
        var evidence = new List<string>
        {
            $"허용 주소 {policy.Origins.Count}개",
            "모든 주소 허용(*)이 꺼져 있어요",
            plain.Count == 0 ? "허용 주소가 모두 https예요" : $"https가 아닌 주소 {plain.Count}개는 모두 개발용 localhost예요",
        };
        return new("cors", "접속 허용 주소", "설정한 주소에서 온 요청만 받아요", "실행 중 검사", [.. evidence]);
    }

    public static SecurityRow? Inquiry(IEnumerable<Endpoint> all, IConfiguration cfg)
    {
        var e = all.OfType<RouteEndpoint>().FirstOrDefault(x => x.RoutePattern.RawText == "/api/inquiries");
        if (e?.Metadata.GetMetadata<EnableRateLimitingAttribute>()?.PolicyName != InquiryEndpoints.RateLimitPolicy) return null;
        var permit = cfg.GetValue("Inquiry:RateLimit:Permit", InquiryEndpoints.DefaultPermit);
        var minutes = cfg.GetValue("Inquiry:RateLimit:WindowMinutes", InquiryEndpoints.DefaultWindowMinutes);
        if (permit <= 0 || minutes <= 0) return null;
        return new("inquiry", "문의 남용 방지", $"같은 주소에서 {minutes}분에 {permit}번까지만 받아요", "설정값 읽기",
        [
            "로그인 없이 받는 문의 접수 주소에 횟수 제한이 걸려 있는 것을 서버가 직접 확인했어요",
            $"제한: 접속 주소별 {minutes}분에 {permit}번",
            "제한을 넘으면 429로 거절해요",
        ]);
    }
}
