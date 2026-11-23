// 2026-11-18(수) [요청사 계정은 연결된 회원사의 데이터만 다루도록] 로그인한 요청사의 회원사를 찾고 다른 회원사의 제출 접근을 막는 도우미 추가
using System.Security.Claims;
using Maps.Api.Data;
using Maps.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Auth;

/// <summary>NotApplicable: object id가 없는 개발용 가짜 로그인(회원사를 화면에서 고르는 기존 방식). NoCompany · Inactive: 계정에 연결된 회원사가 없거나 사용할 수 없음.</summary>
public enum CompanyLookup { NotApplicable, Found, NoCompany, Inactive }

public static class CompanyAccess
{
    public const string NoCompanyMessage = "연결된 회원사가 없어요. 관리자에게 문의해 주세요.";
    public const string InactiveMessage = "사용할 수 없는 회원사예요. 관리자에게 문의해 주세요.";

    // Entra 토큰은 MapInboundClaims를 끄고 있어 object id가 짧은 이름(oid)으로 온다
    public static Guid? ObjectId(ClaimsPrincipal u) => Guid.TryParse(u.FindFirst("oid")?.Value, out var g) ? g : null;

    public static async Task<(CompanyLookup Status, Company? Company)> ResolveAsync(ClaimsPrincipal u, MapsDbContext db, CancellationToken ct = default)
    {
        if (!u.IsInRole(Roles.Requester) || ObjectId(u) is not { } oid) return (CompanyLookup.NotApplicable, null);
        var c = await db.Companies.AsNoTracking().FirstOrDefaultAsync(x => x.EntraObjectId == oid, ct);
        if (c is null) return (CompanyLookup.NoCompany, null);
        return c.Status == "활성" && !c.Archived ? (CompanyLookup.Found, c) : (CompanyLookup.Inactive, c);
    }

    public static IResult Denied(CompanyLookup status) => status == CompanyLookup.Inactive
        ? Results.Json(new { code = "COMPANY_INACTIVE", message = InactiveMessage }, statusCode: StatusCodes.Status403Forbidden)
        : Results.Json(new { code = "NO_COMPANY", message = NoCompanyMessage }, statusCode: StatusCodes.Status403Forbidden);
}

/// <summary>요청사(회원사 계정)가 다른 회원사의 제출을 열거나 바꾸지 못하게 한다. 경로의 batchId가 있는 요청에만 적용한다.</summary>
public class RequesterBatchOwnerFilter : IEndpointFilter
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext ctx, EndpointFilterDelegate next)
    {
        var http = ctx.HttpContext;
        // 2026-11-23(월) [관리자 역할도 가진 계정이 자기 회원사가 아닌 제출을 열 때 404가 나서] 관리자는 회원사 확인을 건너뛰도록 수정
        if (http.User.IsInRole(Roles.Admin)) return await next(ctx);
        if (http.Request.RouteValues["batchId"] is string raw && Guid.TryParse(raw, out var batchId))
        {
            var db = http.RequestServices.GetRequiredService<MapsDbContext>();
            var (status, company) = await CompanyAccess.ResolveAsync(http.User, db, http.RequestAborted);
            if (status is CompanyLookup.NoCompany or CompanyLookup.Inactive) return CompanyAccess.Denied(status);
            if (status == CompanyLookup.Found)
            {
                var owner = await db.Batches.AsNoTracking().Where(b => b.Id == batchId).Select(b => (Guid?)b.CompanyId).FirstOrDefaultAsync(http.RequestAborted);
                // 다른 회원사의 제출은 있는지도 알려주지 않는다
                if (owner is { } o && o != company!.Id) return Results.NotFound();
            }
        }
        return await next(ctx);
    }
}
