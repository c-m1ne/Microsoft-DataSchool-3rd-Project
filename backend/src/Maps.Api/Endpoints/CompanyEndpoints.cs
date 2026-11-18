// 2026-11-04(수) [OpenAPI 회원사 관리(ADM-001)]에 맞춰 회원사 엔드포인트 추가
using System.Security.Claims;
using System.Text.RegularExpressions;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Maps.Api.Security;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public record ContactDto(string Name, string Role, string Email, string Tel);
public record CompanySave(
    string Name, string? BizNo, string Industry, string Status, string Memo,
    List<ContactDto>? Contacts,
    DateOnly? ContractStart, DateOnly? ContractEnd, string Retention, bool Consent, string? NewPassword,
    // 2026-11-18(수) [회원사 계정으로 로그인하면 회원사를 자동으로 정하려고] 연결할 Entra 로그인 계정(UPN). 보내지 않으면 그대로 두고, 빈 문자열이면 연결을 해제한다
    string? EntraUpn = null);

public static partial class CompanyEndpoints
{
    [GeneratedRegex(@"^\d{3}-\d{2}-\d{5}$")] private static partial Regex BizNoRx();
    [GeneratedRegex(@"^[^@\s]+@[^@\s]+\.[^@\s]+$")] private static partial Regex EmailRx();
    // 2026-11-09(월) [회사명이 저장소 폴더 이름으로 쓰여서] 한글 · 영문 · 숫자만 허용하는 규칙 추가 (데이터 팀 논의 후 넓힐 수 있게 한 곳에 둠)
    [GeneratedRegex(@"^[가-힣A-Za-z0-9]+$")] private static partial Regex NameRx();

    // 2026-11-10(화) [업로드 경로에도 같은 이름 규칙이 필요해서] 회사명 규칙 확인 함수 공개
    public static bool IsValidName(string name) => NameRx().IsMatch(name);

    public static void MapCompanies(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/companies");

        g.MapGet("", async (MapsDbContext db) =>
            (await db.Companies.AsNoTracking().Include(c => c.Contacts).Include(c => c.Password)
                .OrderBy(c => c.Name).ToListAsync()).Select(ToView))
            .RequireAuthorization(Policies.AdminOrViewer);

        g.MapGet("{id:guid}", async (Guid id, MapsDbContext db) =>
            await Load(db, id) is { } c ? Results.Ok(ToView(c)) : Results.NotFound())
            .RequireAuthorization(Policies.AdminOrViewer);

        g.MapPost("", async (CompanySave body, MapsDbContext db, IEntraDirectory entra, CancellationToken ct) =>
        {
            var c = new Company();
            return await Save(db, entra, c, body, isNew: true, ct);
        }).RequireAuthorization(Policies.AdminOnly);

        g.MapPut("{id:guid}", async (Guid id, CompanySave body, MapsDbContext db, IEntraDirectory entra, CancellationToken ct) =>
            await Load(db, id) is { } c ? await Save(db, entra, c, body, isNew: false, ct) : Results.NotFound())
            .RequireAuthorization(Policies.AdminOnly);

        g.MapDelete("{id:guid}", async (Guid id, MapsDbContext db) =>
        {
            if (await Load(db, id) is not { } c) return Results.NotFound();
            db.Companies.Remove(c);
            await db.SaveChangesAsync();
            return Results.NoContent();
        }).RequireAuthorization(Policies.AdminOnly);

        // 2026-11-04(수) [데이터 · 파일 이력은 Fabric 연동 전]이라 빈 목록을 돌려줌
        // 2026-11-12(목) [업로드한 파일이 이력에 보이지 않아서] 배치와 저장소에 실제로 올라간 파일로 이력을 채우도록 수정 (건수와 격리 수는 Fabric 연동 전이라 null)
        g.MapGet("{id:guid}/runs", async (Guid id, MapsDbContext db, IUploadUrlIssuer issuer) =>
        {
            var batches = await db.Batches.AsNoTracking().Include(b => b.Files)
                .Where(b => b.CompanyId == id).OrderByDescending(b => b.CreatedAt).Take(30).ToListAsync();
            var runs = await Task.WhenAll(batches.Select(async b =>
            {
                var sample = b.Files.FirstOrDefault()?.BlobPath;
                var cut = sample?.IndexOf("/customer_id=", StringComparison.Ordinal) ?? -1;
                if (sample is null || cut < 0) return null;
                var present = await issuer.ListPathsAsync(sample[..(cut + 1)]);
                var files = b.Files.Where(f => present.Contains(f.BlobPath)).OrderBy(f => f.Name).ToList();
                if (files.Count == 0) return null;
                return new
                {
                    date = b.IngestDate.ToString("yyyy-MM-dd"), runId = b.RunId, fileCount = files.Count,
                    rows = (int?)null, quarantined = (int?)null, status = "등록 중", sourceState = "—",
                    files = files.Select(f => new { name = f.Name, kind = f.Format, rows = (int?)null }).ToList(),
                };
            }));
            return Results.Ok(runs.Where(r => r is not null));
        }).RequireAuthorization(Policies.AdminOrViewer);

        g.MapPost("{id:guid}/archive", (Guid id, MapsDbContext db) => SetArchived(db, id, true)).RequireAuthorization(Policies.AdminOnly);
        g.MapPost("{id:guid}/restore", (Guid id, MapsDbContext db) => SetArchived(db, id, false)).RequireAuthorization(Policies.AdminOnly);
    }

    // 2026-11-04(수) [SCR-004 회원사 선택]에 쓸 "활성 · 보관 아님" 목록 추가
    // 2026-11-09(월) [팀 개념 제거]로 팀별 행이 아니라 회원사별 행을 내려주도록 수정
    // 2026-11-18(수) [회원사 계정에는 연결된 회원사만 보여주려고] Entra로 로그인한 요청사에게는 자기 회원사 하나만 내려주고, 연결이 없으면 403으로 알리도록 수정 (개발용 가짜 로그인은 기존처럼 전체)
    public static void MapMembers(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/members/selectable", async (MapsDbContext db, ClaimsPrincipal u, CancellationToken ct) =>
        {
            var (access, mine) = await CompanyAccess.ResolveAsync(u, db, ct);
            if (access is CompanyLookup.NoCompany or CompanyLookup.Inactive) return CompanyAccess.Denied(access);
            var q = db.Companies.AsNoTracking().Where(c => c.Status == "활성" && !c.Archived);
            if (access == CompanyLookup.Found) q = q.Where(c => c.Id == mine!.Id);
            return Results.Ok((await q.OrderBy(c => c.Name).ToListAsync(ct)).Select(c => new { id = c.Id, company = c.Name, industry = c.Industry }));
        }).RequireAuthorization(Policies.RequesterOnly);

        // 2026-11-18(수) [로그인한 계정의 회원사를 화면이 자동으로 정하려고] 내 회원사 조회 추가: fixed는 연결된 회원사 고정, select는 계정에 연결 개념이 없는 개발용 로그인(화면에서 고름)
        app.MapGet("/api/members/me", async (MapsDbContext db, ClaimsPrincipal u, CancellationToken ct) =>
        {
            var (access, c) = await CompanyAccess.ResolveAsync(u, db, ct);
            return access switch
            {
                CompanyLookup.NotApplicable => Results.Ok(new { mode = "select" }),
                CompanyLookup.Found => Results.Ok(new { mode = "fixed", company = new { id = c!.Id, company = c.Name, industry = c.Industry } }),
                _ => CompanyAccess.Denied(access),
            };
        }).RequireAuthorization(Policies.RequesterOnly);
    }

    static Task<Company?> Load(MapsDbContext db, Guid id) =>
        db.Companies.Include(c => c.Contacts).Include(c => c.Password).FirstOrDefaultAsync(c => c.Id == id);

    static async Task<IResult> SetArchived(MapsDbContext db, Guid id, bool archived)
    {
        if (await db.Companies.FindAsync(id) is not { } c) return Results.NotFound();
        c.Archived = archived;
        c.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    // 2026-11-18(수) [회원사 등록 때 Entra 계정을 확인하려고] 입력한 계정(UPN)을 Graph로 조회해 object id를 저장하는 처리 추가
    static async Task<IResult?> ApplyEntraAsync(MapsDbContext db, IEntraDirectory entra, Company c, string? input, CancellationToken ct)
    {
        if (input is null) return null;
        var upn = input.Trim();
        if (upn.Length == 0) { c.EntraUpn = null; c.EntraObjectId = null; return null; }
        static IResult Invalid(string message) => Results.ValidationProblem(new Dictionary<string, string[]> { ["entraUpn"] = [message] });
        if (upn.Length > 256 || !EmailRx().IsMatch(upn)) return Invalid("로그인 계정은 이메일 형식(UPN)으로 입력해 주세요.");
        // 이미 확인해 둔 같은 계정이면 다시 조회하지 않는다
        if (c.EntraObjectId is not null && string.Equals(c.EntraUpn, upn, StringComparison.OrdinalIgnoreCase)) return null;

        EntraUser? user;
        try { user = await entra.FindUserAsync(upn, ct); }
        catch (EntraDirectoryException ex) { return Results.Json(new { code = ex.Permission ? "ENTRA_PERMISSION" : "ENTRA_UNAVAILABLE", message = ex.Message }, statusCode: StatusCodes.Status502BadGateway); }

        if (user is null) return Invalid("Entra에서 계정을 찾지 못했어요. 로그인 계정(UPN)을 확인해 주세요.");
        if (!user.AccountEnabled) return Invalid("사용할 수 없도록 막힌 계정이에요. Entra에서 계정 상태를 확인해 주세요.");
        var other = await db.Companies.AsNoTracking().Where(x => x.EntraObjectId == user.ObjectId && x.Id != c.Id).Select(x => x.Name).FirstOrDefaultAsync(ct);
        if (other is not null) return Invalid($"이미 {other} 회원사에 연결된 계정이에요.");

        c.EntraUpn = user.UserPrincipalName;
        c.EntraObjectId = user.ObjectId;
        return null;
    }

    static async Task<IResult> Save(MapsDbContext db, IEntraDirectory entra, Company c, CompanySave b, bool isNew, CancellationToken ct)
    {
        var errors = Validate(b);
        if (await db.Companies.AnyAsync(x => x.Name == b.Name.Trim() && x.Id != c.Id, ct))
            errors["name"] = ["이미 등록된 회사명이에요."];
        if (errors.Count > 0) return Results.ValidationProblem(errors);
        // 조회에 실패하면 다른 값도 바꾸지 않도록 값을 채우기 전에 먼저 확인한다
        if (await ApplyEntraAsync(db, entra, c, b.EntraUpn, ct) is { } failed) return failed;

        c.Name = b.Name.Trim();
        c.BizNo = string.IsNullOrWhiteSpace(b.BizNo) ? null : b.BizNo;
        c.Industry = b.Industry; c.Status = b.Status; c.Memo = b.Memo;
        c.ContractStart = b.ContractStart; c.ContractEnd = b.ContractEnd;
        c.Retention = b.Retention; c.Consent = b.Consent;
        c.UpdatedAt = DateTime.UtcNow;

        // 2026-11-09(월) [수정 저장 시 500(자식 행을 '기존 행'으로 오인해 UPDATE 0건)] 해결을 위해 새 자식 행을 Added로 명시하도록 수정
        c.Contacts.Clear();
        c.Contacts.AddRange((b.Contacts ?? []).Select(x => new CompanyContact { Name = x.Name, Role = x.Role, Email = x.Email, Tel = x.Tel }));
        if (!isNew)
        {
            foreach (var x in c.Contacts) db.Entry(x).State = EntityState.Added;
        }

        if (!string.IsNullOrEmpty(b.NewPassword))
        {
            var (hash, salt, iter) = PasswordHasher.Create(b.NewPassword);
            if (c.Password is { } pw) { pw.Hash = hash; pw.Salt = salt; pw.Iterations = iter; pw.SetAt = DateTime.UtcNow; }
            else
            {
                c.Password = new CompanyPassword { CompanyId = c.Id, Hash = hash, Salt = salt, Iterations = iter, SetAt = DateTime.UtcNow };
                if (!isNew) db.Entry(c.Password).State = EntityState.Added;
            }
        }

        if (isNew) db.Companies.Add(c);
        try { await db.SaveChangesAsync(ct); }
        // 두 관리자가 동시에 같은 계정을 연결하면 고유 인덱스가 막는다
        catch (DbUpdateException) when (c.EntraObjectId is not null)
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["entraUpn"] = ["이미 다른 회원사에 연결된 계정이에요."] });
        }
        return isNew ? Results.Created($"/api/companies/{c.Id}", ToView(c)) : Results.Ok(ToView(c));
    }

    static Dictionary<string, string[]> Validate(CompanySave b)
    {
        var e = new Dictionary<string, string[]>();
        if (string.IsNullOrWhiteSpace(b.Name)) e["name"] = ["회사명을 입력해 주세요."];
        else if (!NameRx().IsMatch(b.Name.Trim())) e["name"] = ["한글, 영문, 숫자만 쓸 수 있어요. 공백과 특수문자는 사용할 수 없어요."];
        if (!string.IsNullOrWhiteSpace(b.BizNo) && !BizNoRx().IsMatch(b.BizNo)) e["bizNo"] = ["사업자번호는 000-00-00000 형식으로 입력해 주세요."];
        if (b.ContractStart is { } s && b.ContractEnd is { } en && en < s) e["contractEnd"] = ["종료일은 시작일 이후여야 해요."];
        if (b.Contacts?.Any(x => string.IsNullOrWhiteSpace(x.Name)) == true) e["contacts"] = ["담당자 이름을 입력해 주세요."];
        else if (b.Contacts?.Any(x => x.Email != "" && !EmailRx().IsMatch(x.Email)) == true) e["contacts"] = ["이메일 형식을 확인해 주세요."];
        if (!string.IsNullOrEmpty(b.NewPassword) && !PasswordHasher.IsValid(b.NewPassword)) e["newPassword"] = ["8자 이상, 영문과 숫자를 포함해 주세요."];
        return e;
    }

    // 비밀번호 원문 · 해시는 내려주지 않고 설정일만 내려준다
    static object ToView(Company c) => new
    {
        id = c.Id, name = c.Name, bizNo = c.BizNo, industry = c.Industry, status = c.Status, memo = c.Memo, archived = c.Archived,
        contacts = c.Contacts.Select(x => new { x.Name, x.Role, x.Email, x.Tel }),
        contractStart = c.ContractStart, contractEnd = c.ContractEnd, retention = c.Retention, consent = c.Consent,
        // 2026-11-18(수) [회원사 관리 화면에 Entra 연결 상태를 보여주려고] 연결한 계정(UPN)과 연결 여부를 내려준다 (object id는 내려주지 않는다)
        entraUpn = c.EntraUpn, entraLinked = c.EntraObjectId != null,
        updatedAt = c.UpdatedAt, passwordSetAt = c.Password?.SetAt, inProgressCount = 0, lastUpload = (DateTime?)null,
    };
}
