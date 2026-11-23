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
    // 2026-11-23(월) [한 회원사에 계정이 여러 개일 수 있어서] 연결할 Entra 로그인 계정(UPN) 목록으로 수정. 보내지 않으면 그대로 두고, 빈 목록이면 모두 해제한다 (보낸 목록이 전체 소속이 된다)
    List<string>? EntraAccounts = null,
    // 2026-11-24(화) [팀장님 지시: 시스템 연동 회원사는 파이프라인으로 데이터를 가져오게 해서] 회원사 유형(true=시스템 연동)과 실행할 파이프라인 이름 추가. SystemLinked를 보내지 않으면 그대로 둔다
    bool? SystemLinked = null, string? PipelineName = null);

public static partial class CompanyEndpoints
{
    const int MaxAccounts = 20;
    const int MaxPipelineName = 200;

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
            (await db.Companies.AsNoTracking().Include(c => c.Contacts).Include(c => c.Password).Include(c => c.Members)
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
    // 2026-11-23(월) [한 계정이 여러 회원사에 속할 수 있어서] 하나만이 아니라 소속 회원사 전체를 내려주도록 수정
    public static void MapMembers(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/members/selectable", async (MapsDbContext db, ClaimsPrincipal u, CancellationToken ct) =>
        {
            var (access, mine) = await CompanyAccess.ResolveAsync(u, db, ct);
            if (access is CompanyLookup.NoCompany or CompanyLookup.Inactive) return CompanyAccess.Denied(access);
            var q = db.Companies.AsNoTracking().Where(c => c.Status == "활성" && !c.Archived);
            if (access == CompanyLookup.Found) { var ids = mine.Select(m => m.Id).ToList(); q = q.Where(c => ids.Contains(c.Id)); }
            return Results.Ok((await q.OrderBy(c => c.Name).ToListAsync(ct)).Select(c => new { id = c.Id, company = c.Name, industry = c.Industry }));
        }).RequireAuthorization(Policies.RequesterOnly);

        // 2026-11-18(수) [로그인한 계정의 회원사를 화면이 자동으로 정하려고] 내 회원사 조회 추가: fixed는 연결된 회원사 고정, select는 계정에 연결 개념이 없는 개발용 로그인(화면에서 고름)
        // 2026-11-23(월) [한 계정이 여러 회원사에 속할 수 있어서] 소속이 둘 이상이면 choose와 회원사 목록을 내려 화면이 먼저 고르게 하도록 수정
        app.MapGet("/api/members/me", async (MapsDbContext db, ClaimsPrincipal u, CancellationToken ct) =>
        {
            var (access, mine) = await CompanyAccess.ResolveAsync(u, db, ct);
            static object View(Company c) => new { id = c.Id, company = c.Name, industry = c.Industry };
            return access switch
            {
                CompanyLookup.NotApplicable => Results.Ok(new { mode = "select" }),
                CompanyLookup.Found when mine.Count == 1 => Results.Ok(new { mode = "fixed", company = View(mine[0]) }),
                CompanyLookup.Found => Results.Ok(new { mode = "choose", companies = mine.Select(View) }),
                _ => CompanyAccess.Denied(access),
            };
        }).RequireAuthorization(Policies.RequesterOnly);
    }

    static Task<Company?> Load(MapsDbContext db, Guid id) =>
        db.Companies.Include(c => c.Contacts).Include(c => c.Password).Include(c => c.Members).FirstOrDefaultAsync(c => c.Id == id);

    static async Task<IResult> SetArchived(MapsDbContext db, Guid id, bool archived)
    {
        if (await db.Companies.FindAsync(id) is not { } c) return Results.NotFound();
        c.Archived = archived;
        c.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    // 2026-11-18(수) [회원사 등록 때 Entra 계정을 확인하려고] 입력한 계정(UPN)을 Graph로 조회해 object id를 저장하는 처리 추가
    // 2026-11-23(월) [한 회원사에 계정이 여러 개, 한 계정이 여러 회원사에 속할 수 있어서] 계정 목록을 받아 소속을 맞추도록 수정 (이미 연결된 계정은 다시 조회하지 않고, 다른 회원사에 있어도 연결할 수 있다)
    static async Task<IResult?> ApplyEntraAsync(MapsDbContext db, Company c, bool isNew, IEntraDirectory entra, List<string>? input, CancellationToken ct)
    {
        if (input is null) return null;
        static IResult Invalid(string message) => Results.ValidationProblem(new Dictionary<string, string[]> { ["entraAccounts"] = [message] });
        var wanted = input.Select(x => (x ?? "").Trim()).Where(x => x.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if (wanted.Count > MaxAccounts) return Invalid($"로그인 계정은 회원사당 {MaxAccounts}개까지 연결할 수 있어요.");
        if (wanted.Any(x => x.Length > 256 || !EmailRx().IsMatch(x))) return Invalid("로그인 계정은 이메일 형식(UPN)으로 입력해 주세요.");

        var keep = new List<CompanyMember>();
        foreach (var upn in wanted)
        {
            if (c.Members.FirstOrDefault(m => string.Equals(m.Upn, upn, StringComparison.OrdinalIgnoreCase)) is { } existing) { keep.Add(existing); continue; }
            EntraUser? user;
            try { user = await entra.FindUserAsync(upn, ct); }
            catch (EntraDirectoryException ex) { return Results.Json(new { code = ex.Permission ? "ENTRA_PERMISSION" : "ENTRA_UNAVAILABLE", message = ex.Message }, statusCode: StatusCodes.Status502BadGateway); }
            if (user is null) return Invalid($"Entra에서 계정을 찾지 못했어요. 로그인 계정(UPN)을 확인해 주세요. ({upn})");
            if (!user.AccountEnabled) return Invalid($"사용할 수 없도록 막힌 계정이에요. Entra에서 계정 상태를 확인해 주세요. ({upn})");
            // 같은 계정을 다른 이름(별칭)으로 입력해도 한 번만 연결한다
            if (keep.Any(m => m.EntraObjectId == user.ObjectId)) continue;
            keep.Add(c.Members.FirstOrDefault(m => m.EntraObjectId == user.ObjectId) ?? new CompanyMember { CompanyId = c.Id, EntraObjectId = user.ObjectId, Upn = user.UserPrincipalName });
        }

        // 전부 확인한 뒤에 바꾼다: 조회가 하나라도 실패하면 위에서 돌아가 소속을 그대로 둔다
        foreach (var gone in c.Members.Where(m => keep.All(k => k.EntraObjectId != m.EntraObjectId)).ToList())
        {
            c.Members.Remove(gone);
            if (!isNew) db.CompanyMembers.Remove(gone);
        }
        // 복합 키를 직접 채운 새 행은 EF가 '기존 행'으로 오인해 UPDATE 0건이 나므로(회원사 담당자와 같은 문제) 저장된 회원사에는 Added로 명시한다
        foreach (var added in keep.Where(k => c.Members.All(m => m.EntraObjectId != k.EntraObjectId)))
        {
            if (isNew) c.Members.Add(added); else db.CompanyMembers.Add(added);
        }
        return null;
    }

    static async Task<IResult> Save(MapsDbContext db, IEntraDirectory entra, Company c, CompanySave b, bool isNew, CancellationToken ct)
    {
        var errors = Validate(b);
        if (await db.Companies.AnyAsync(x => x.Name == b.Name.Trim() && x.Id != c.Id, ct))
            errors["name"] = ["이미 등록된 회사명이에요."];
        if (errors.Count > 0) return Results.ValidationProblem(errors);
        // 조회에 실패하면 다른 값도 바꾸지 않도록 값을 채우기 전에 먼저 확인한다
        if (await ApplyEntraAsync(db, c, isNew, entra, b.EntraAccounts, ct) is { } failed) return failed;

        c.Name = b.Name.Trim();
        c.BizNo = string.IsNullOrWhiteSpace(b.BizNo) ? null : b.BizNo;
        c.Industry = b.Industry; c.Status = b.Status; c.Memo = b.Memo;
        c.ContractStart = b.ContractStart; c.ContractEnd = b.ContractEnd;
        c.Retention = b.Retention; c.Consent = b.Consent;
        // 2026-11-24(화) [일반 회원사로 바꾸면 파이프라인 이름이 남지 않도록] 시스템 연동이 아니면 파이프라인 이름을 비우도록 추가
        if (b.SystemLinked is { } linked)
        {
            c.SystemLinked = linked;
            c.PipelineName = linked ? b.PipelineName?.Trim() : null;
        }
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
        await db.SaveChangesAsync(ct);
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
        // 2026-11-24(화) [시스템 연동 회원사는 실행할 파이프라인이 있어야 해서] 시스템 연동이면 파이프라인 이름을 필수로 확인하도록 추가
        if (b.SystemLinked == true)
        {
            var pn = b.PipelineName?.Trim() ?? "";
            if (pn.Length == 0) e["pipelineName"] = ["파이프라인 이름을 입력해 주세요."];
            else if (pn.Length > MaxPipelineName) e["pipelineName"] = [$"파이프라인 이름은 {MaxPipelineName}자까지 쓸 수 있어요."];
            else if (pn.Any(char.IsControl)) e["pipelineName"] = ["파이프라인 이름에 쓸 수 없는 문자가 있어요."];
        }
        if (!string.IsNullOrEmpty(b.NewPassword) && !PasswordHasher.IsValid(b.NewPassword)) e["newPassword"] = ["8자 이상, 영문과 숫자를 포함해 주세요."];
        return e;
    }

    // 비밀번호 원문 · 해시는 내려주지 않고 설정일만 내려준다
    static object ToView(Company c) => new
    {
        id = c.Id, name = c.Name, bizNo = c.BizNo, industry = c.Industry, status = c.Status, memo = c.Memo, archived = c.Archived,
        contacts = c.Contacts.Select(x => new { x.Name, x.Role, x.Email, x.Tel }),
        contractStart = c.ContractStart, contractEnd = c.ContractEnd, retention = c.Retention, consent = c.Consent,
        // 2026-11-24(화) [회원사 관리 화면과 진행 현황이 연동 회원사를 구분하려고] 시스템 연동 여부와 파이프라인 이름을 내려준다
        systemLinked = c.SystemLinked, pipelineName = c.PipelineName,
        // 2026-11-18(수) [회원사 관리 화면에 Entra 연결 상태를 보여주려고] 연결한 계정(UPN)과 연결 여부를 내려준다 (object id는 내려주지 않는다)
        // 2026-11-23(월) [한 회원사에 계정이 여러 개일 수 있어서] 계정 목록(entraAccounts)으로 수정
        entraAccounts = c.Members.OrderBy(m => m.Upn).Select(m => m.Upn), entraLinked = c.Members.Count > 0,
        updatedAt = c.UpdatedAt, passwordSetAt = c.Password?.SetAt, inProgressCount = 0, lastUpload = (DateTime?)null,
    };
}
