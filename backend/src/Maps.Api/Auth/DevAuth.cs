// 2026-11-04(수) [Entra ID 로그인은 개발 마지막]이라 개발계 가짜 사용자(역할 헤더) 인증 추가
using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;

namespace Maps.Api.Auth;

public static class Roles
{
    public const string Requester = "requester";
    public const string Admin = "admin";
    public const string Viewer = "viewer";
}

public static class Policies
{
    public const string AdminOnly = "AdminOnly";
    public const string AdminOrViewer = "AdminOrViewer";
    public const string RequesterOnly = "RequesterOnly";
    // 2026-11-23(월) [브론즈 적재를 관리자가 시작하게 바뀌어서] 회원사와 관리자가 함께 쓰는 권한 추가
    public const string RequesterOrAdmin = "RequesterOrAdmin";
}

/// <summary>X-Dev-Role 헤더(requester|admin|viewer)로 로그인한 것으로 본다. X-Dev-Oid(GUID)를 더하면 그 계정으로 연결된 회원사가 정해진다. 개발계 전용이며 운영계에서는 등록하지 않는다.</summary>
public class DevAuthHandler(IOptionsMonitor<AuthenticationSchemeOptions> o, ILoggerFactory l, UrlEncoder u)
    : AuthenticationHandler<AuthenticationSchemeOptions>(o, l, u)
{
    public const string SchemeName = "DevRole";

    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var role = Request.Headers["X-Dev-Role"].ToString();
        if (role is not (Roles.Requester or Roles.Admin or Roles.Viewer))
            return Task.FromResult(AuthenticateResult.NoResult());
        var claims = new List<Claim> { new(ClaimTypes.Name, $"dev-{role}"), new(ClaimTypes.Role, role) };
        // 2026-11-18(수) [Entra 로그인처럼 계정에 연결된 회원사로 동작하는 흐름을 개발용 로그인으로도 확인하려고] X-Dev-Oid 헤더(GUID)가 있으면 object id 클레임으로 넣도록 추가
        if (Guid.TryParse(Request.Headers["X-Dev-Oid"].ToString(), out var oid)) claims.Add(new Claim("oid", oid.ToString()));
        var id = new ClaimsIdentity(claims, SchemeName);
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(id), SchemeName)));
    }
}
