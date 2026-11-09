// 2026-11-04(수) [OpenAPI 회원사 관리(ADM-001)]에 맞춰 회원사 엔드포인트 추가
using System.Text.RegularExpressions;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Security;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public record ContactDto(string Name, string Role, string Email, string Tel);
public record TeamDto(string Name, string Owner, string Description);
public record CompanySave(
    string Name, string? BizNo, string Industry, string Status, string Memo,
    List<ContactDto>? Contacts, List<TeamDto>? Teams,
    DateOnly? ContractStart, DateOnly? ContractEnd, string Retention, bool Consent, string? NewPassword);

public static partial class CompanyEndpoints
{
    [GeneratedRegex(@"^\d{3}-\d{2}-\d{5}$")] private static partial Regex BizNoRx();
    [GeneratedRegex(@"^[^@\s]+@[^@\s]+\.[^@\s]+$")] private static partial Regex EmailRx();

    public static void MapCompanies(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/companies");

        g.MapGet("", async (MapsDbContext db) =>
            (await db.Companies.AsNoTracking().Include(c => c.Contacts).Include(c => c.Teams).Include(c => c.Password)
                .OrderBy(c => c.Name).ToListAsync()).Select(ToView))
            .RequireAuthorization(Policies.AdminOrViewer);

        g.MapGet("{id:guid}", async (Guid id, MapsDbContext db) =>
            await Load(db, id) is { } c ? Results.Ok(ToView(c)) : Results.NotFound())
            .RequireAuthorization(Policies.AdminOrViewer);

        g.MapPost("", async (CompanySave body, MapsDbContext db) =>
        {
            var c = new Company();
            return await Save(db, c, body, isNew: true);
        }).RequireAuthorization(Policies.AdminOnly);

        g.MapPut("{id:guid}", async (Guid id, CompanySave body, MapsDbContext db) =>
            await Load(db, id) is { } c ? await Save(db, c, body, isNew: false) : Results.NotFound())
            .RequireAuthorization(Policies.AdminOnly);

        g.MapDelete("{id:guid}", async (Guid id, MapsDbContext db) =>
        {
            if (await Load(db, id) is not { } c) return Results.NotFound();
            db.Companies.Remove(c);
            await db.SaveChangesAsync();
            return Results.NoContent();
        }).RequireAuthorization(Policies.AdminOnly);

        // 2026-11-04(수) [데이터 · 파일 이력은 Fabric 연동 전]이라 빈 목록을 돌려줌
        g.MapGet("{id:guid}/runs", (Guid id) => Results.Ok(Array.Empty<object>())).RequireAuthorization(Policies.AdminOrViewer);

        g.MapPost("{id:guid}/archive", (Guid id, MapsDbContext db) => SetArchived(db, id, true)).RequireAuthorization(Policies.AdminOnly);
        g.MapPost("{id:guid}/restore", (Guid id, MapsDbContext db) => SetArchived(db, id, false)).RequireAuthorization(Policies.AdminOnly);
    }

    // 2026-11-04(수) [SCR-004 회원사 선택]에 쓸 "활성 · 보관 아님 · 팀 있음" 목록 추가
    public static void MapMembers(this IEndpointRouteBuilder app) =>
        app.MapGet("/api/members/selectable", async (MapsDbContext db) =>
            (await db.Companies.AsNoTracking().Include(c => c.Teams)
                .Where(c => c.Status == "활성" && !c.Archived).OrderBy(c => c.Name).ToListAsync())
            .SelectMany(c => c.Teams.Select(t => new { id = t.Id, company = c.Name, team = t.Name, industry = c.Industry })))
            .RequireAuthorization(Policies.RequesterOnly);

    static Task<Company?> Load(MapsDbContext db, Guid id) =>
        db.Companies.Include(c => c.Contacts).Include(c => c.Teams).Include(c => c.Password).FirstOrDefaultAsync(c => c.Id == id);

    static async Task<IResult> SetArchived(MapsDbContext db, Guid id, bool archived)
    {
        if (await db.Companies.FindAsync(id) is not { } c) return Results.NotFound();
        c.Archived = archived;
        c.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    static async Task<IResult> Save(MapsDbContext db, Company c, CompanySave b, bool isNew)
    {
        var errors = Validate(b);
        if (await db.Companies.AnyAsync(x => x.Name == b.Name.Trim() && x.Id != c.Id))
            errors["name"] = ["이미 등록된 회사명이에요."];
        if (errors.Count > 0) return Results.ValidationProblem(errors);

        c.Name = b.Name.Trim();
        c.BizNo = string.IsNullOrWhiteSpace(b.BizNo) ? null : b.BizNo;
        c.Industry = b.Industry; c.Status = b.Status; c.Memo = b.Memo;
        c.ContractStart = b.ContractStart; c.ContractEnd = b.ContractEnd;
        c.Retention = b.Retention; c.Consent = b.Consent;
        c.UpdatedAt = DateTime.UtcNow;

        // 2026-11-09(월) [수정 저장 시 500(자식 행을 '기존 행'으로 오인해 UPDATE 0건)] 해결을 위해 새 자식 행을 Added로 명시하도록 수정
        c.Contacts.Clear();
        c.Contacts.AddRange((b.Contacts ?? []).Select(x => new CompanyContact { Name = x.Name, Role = x.Role, Email = x.Email, Tel = x.Tel }));
        c.Teams.Clear();
        c.Teams.AddRange((b.Teams ?? []).Select(x => new CompanyTeam { Name = x.Name, Owner = x.Owner, Description = x.Description }));
        if (!isNew)
        {
            foreach (var x in c.Contacts) db.Entry(x).State = EntityState.Added;
            foreach (var x in c.Teams) db.Entry(x).State = EntityState.Added;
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
        await db.SaveChangesAsync();
        return isNew ? Results.Created($"/api/companies/{c.Id}", ToView(c)) : Results.Ok(ToView(c));
    }

    static Dictionary<string, string[]> Validate(CompanySave b)
    {
        var e = new Dictionary<string, string[]>();
        if (string.IsNullOrWhiteSpace(b.Name)) e["name"] = ["회사명을 입력해 주세요."];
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
        teams = c.Teams.Select(x => new { id = x.Id, x.Name, x.Owner, x.Description }),
        contractStart = c.ContractStart, contractEnd = c.ContractEnd, retention = c.Retention, consent = c.Consent,
        updatedAt = c.UpdatedAt, passwordSetAt = c.Password?.SetAt, inProgressCount = 0, lastUpload = (DateTime?)null,
    };
}
