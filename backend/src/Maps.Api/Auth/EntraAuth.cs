// 2026-11-11(수) [개발계에서 Entra ID 로그인 사용]으로 JWT 검증 설정 추가
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;

namespace Maps.Api.Auth;

public static class EntraAuth
{
    public static IServiceCollection AddEntraAuth(this IServiceCollection services, string tenantId, string clientId)
    {
        services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o =>
        {
            o.Authority = $"https://login.microsoftonline.com/{tenantId}/v2.0";
            // 앱 역할은 토큰의 roles 클레임(requester | admin | viewer)으로 오므로 이름을 바꾸지 않고 그대로 쓴다
            o.MapInboundClaims = false;
            o.TokenValidationParameters = new TokenValidationParameters
            {
                // 앱 등록의 accessTokenAcceptedVersion 설정에 따라 v1(api://) · v2(GUID) 토큰이 모두 올 수 있다
                ValidAudiences = [clientId, $"api://{clientId}"],
                ValidIssuers = [$"https://login.microsoftonline.com/{tenantId}/v2.0", $"https://sts.windows.net/{tenantId}/"],
                RoleClaimType = "roles",
                NameClaimType = "name",
            };
        });
        return services;
    }
}
