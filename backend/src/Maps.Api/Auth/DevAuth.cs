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
}

/// <summary>X-Dev-Role 헤더(requester|admin|viewer)로 로그인한 것으로 본다. 개발계 전용이며 운영계에서는 등록하지 않는다.</summary>
public class DevAuthHandler(IOptionsMonitor<AuthenticationSchemeOptions> o, ILoggerFactory l, UrlEncoder u)
    : AuthenticationHandler<AuthenticationSchemeOptions>(o, l, u)
{
    public const string SchemeName = "DevRole";

    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var role = Request.Headers["X-Dev-Role"].ToString();
        if (role is not (Roles.Requester or Roles.Admin or Roles.Viewer))
            return Task.FromResult(AuthenticateResult.NoResult());
        var id = new ClaimsIdentity([new Claim(ClaimTypes.Name, $"dev-{role}"), new Claim(ClaimTypes.Role, role)], SchemeName);
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(id), SchemeName)));
    }
}
