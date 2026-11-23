// 2026-11-23(월) [한 계정이 여러 회원사에 속하고 한 회원사에 계정이 여러 개일 수 있어서] 계정 목록(entraAccounts), 여러 회원사 소속, 선택 쿼리 테스트로 수정
// 2026-11-18(수) [회원사 계정(Entra 로그인)이 연결된 회원사로만 동작하는지 확인하려고] 회원사 등록 시 Graph 조회, 내 회원사 조회, 다른 회원사 제출 접근 차단 테스트 추가
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Maps.Api.Tests;

public class EntraLinkTests : IClassFixture<EntraLinkTests.Factory>
{
    public class FakeEntra : IEntraDirectory
    {
        public Dictionary<string, EntraUser> Users { get; } = new(StringComparer.OrdinalIgnoreCase);
        public EntraDirectoryException? Fail { get; set; }
        public int Calls { get; set; }
        public Guid Add(string upn, bool enabled = true)
        {
            var id = Guid.NewGuid();
            Users[upn] = new EntraUser(id, upn, upn.Split('@')[0], enabled);
            return id;
        }
        public Task<EntraUser?> FindUserAsync(string upn, CancellationToken ct)
        {
            Calls++;
            if (Fail is not null) throw Fail;
            return Task.FromResult(Users.TryGetValue(upn, out var u) ? u : null);
        }
    }

    public class Factory : WebApplicationFactory<Program>
    {
        public FakeEntra Entra { get; } = new();
        public FabricStartTests.FakeFabric Fabric { get; } = new();
        public BronzeResultTests.FakeBronze Bronze { get; } = new();
        public TeamsNoticeTests.FakeTeams Teams { get; } = new();
        public HistoryTests.FakeStorage Storage { get; } = new();
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("entra-link"));
                s.AddSingleton<IEntraDirectory>(Entra);
                s.AddSingleton<IFabricGateway>(Fabric);
                s.AddSingleton<IBronzeReader>(Bronze);
                s.AddSingleton<ITeamsNotifier>(Teams);
                s.AddSingleton<IUploadUrlIssuer>(Storage);
            });
    }

    readonly Factory f;
    public EntraLinkTests(Factory f) => this.f = f;

    HttpClient As(string role, Guid? oid = null)
    {
        var c = f.CreateClient();
        c.DefaultRequestHeaders.Add("X-Dev-Role", role);
        if (oid is { } o) c.DefaultRequestHeaders.Add("X-Dev-Oid", o.ToString());
        return c;
    }

    static string Str(JsonElement e, string name) => e.GetProperty(name).GetString()!;
    static JsonElement Json(string s) => JsonDocument.Parse(s).RootElement;

    // upns가 null이면 계정은 그대로 두고, 빈 배열이면 모두 해제한다
    static object Body(string name, string[]? upns, string status = "활성") =>
        new { name, industry = "금융", status, memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0], entraAccounts = upns };

    // 회원사를 등록하고 (id, 연결된 계정의 object id)를 돌려준다
    async Task<(string Id, Guid Oid)> Register(string name, string? upn = null)
    {
        var oid = upn is null ? Guid.Empty : f.Entra.Add(upn);
        var res = await As("admin").PostAsJsonAsync("/api/companies", Body(name, upn is null ? null : [upn]));
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        return (Str(Json(await res.Content.ReadAsStringAsync()), "id"), oid);
    }

    [Fact] public async Task 회원사를_등록하면_입력한_계정을_Entra에서_찾아_연결한다()
    {
        var oid = f.Entra.Add("a1@contoso.onmicrosoft.com");
        var res = await As("admin").PostAsJsonAsync("/api/companies", Body("연결사A", ["A1@contoso.onmicrosoft.com"]));
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var view = Json(await res.Content.ReadAsStringAsync());
        Assert.True(view.GetProperty("entraLinked").GetBoolean());
        Assert.Equal("a1@contoso.onmicrosoft.com", view.GetProperty("entraAccounts")[0].GetString());
        Assert.False(view.TryGetProperty("entraObjectId", out _));
        Assert.NotEqual(Guid.Empty, oid);
    }

    [Fact] public async Task 계정을_찾지_못하면_회원사를_저장하지_않는다()
    {
        var res = await As("admin").PostAsJsonAsync("/api/companies", Body("없는계정사", ["nobody@contoso.onmicrosoft.com"]));
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        var errors = Json(await res.Content.ReadAsStringAsync()).GetProperty("errors");
        Assert.StartsWith("Entra에서 계정을 찾지 못했어요. 로그인 계정(UPN)을 확인해 주세요.", errors.GetProperty("entraAccounts")[0].GetString());
        var list = Json(await As("admin").GetStringAsync("/api/companies"));
        Assert.DoesNotContain(list.EnumerateArray(), c => Str(c, "name") == "없는계정사");
    }

    [Fact] public async Task 이메일_형식이_아니면_Entra를_조회하지_않는다()
    {
        var before = f.Entra.Calls;
        var res = await As("admin").PostAsJsonAsync("/api/companies", Body("형식오류사", ["not-an-email"]));
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal(before, f.Entra.Calls);
    }

    [Fact] public async Task 사용할_수_없도록_막힌_계정은_연결할_수_없다()
    {
        f.Entra.Add("blocked@contoso.onmicrosoft.com", enabled: false);
        var res = await As("admin").PostAsJsonAsync("/api/companies", Body("막힌계정사", ["blocked@contoso.onmicrosoft.com"]));
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Contains("막힌", (await res.Content.ReadAsStringAsync()));
    }

    [Fact] public async Task 같은_계정을_여러_회원사에_연결할_수_있다()
    {
        var (firstId, oid) = await Register("다중원본사", "multi@contoso.onmicrosoft.com");
        var res = await As("admin").PostAsJsonAsync("/api/companies", Body("다중추가사", ["multi@contoso.onmicrosoft.com"]));
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var secondId = Str(Json(await res.Content.ReadAsStringAsync()), "id");
        Assert.NotEqual(firstId, secondId);
        // 계정은 Entra에 하나이므로 두 번째 연결에서도 같은 object id를 쓴다
        Assert.Equal(2, Json(await As("requester", oid).GetStringAsync("/api/members/selectable")).GetArrayLength());
    }

    [Fact] public async Task 한_회원사에_계정을_여러_개_연결할_수_있고_빼면_해제된다()
    {
        var oid1 = f.Entra.Add("p1@contoso.onmicrosoft.com");
        var oid2 = f.Entra.Add("p2@contoso.onmicrosoft.com");
        var res = await As("admin").PostAsJsonAsync("/api/companies", Body("계정둘사", ["p1@contoso.onmicrosoft.com", "P2@contoso.onmicrosoft.com", "p1@contoso.onmicrosoft.com"]));
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var view = Json(await res.Content.ReadAsStringAsync());
        Assert.Equal(2, view.GetProperty("entraAccounts").GetArrayLength());
        var id = Str(view, "id");
        Assert.Equal("fixed", Str(Json(await As("requester", oid1).GetStringAsync("/api/members/me")), "mode"));
        Assert.Equal("fixed", Str(Json(await As("requester", oid2).GetStringAsync("/api/members/me")), "mode"));

        var one = await As("admin").PutAsJsonAsync($"/api/companies/{id}", Body("계정둘사", ["p2@contoso.onmicrosoft.com"]));
        Assert.Equal(HttpStatusCode.OK, one.StatusCode);
        Assert.Equal(1, Json(await one.Content.ReadAsStringAsync()).GetProperty("entraAccounts").GetArrayLength());
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester", oid1).GetAsync("/api/members/me")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await As("requester", oid2).GetAsync("/api/members/me")).StatusCode);
    }

    [Fact] public async Task 계정이_20개를_넘으면_저장하지_않는다()
    {
        var upns = Enumerable.Range(0, 21).Select(i => $"many{i}@contoso.onmicrosoft.com").ToArray();
        foreach (var u in upns) f.Entra.Add(u);
        var res = await As("admin").PostAsJsonAsync("/api/companies", Body("계정과다사", upns));
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
    }

    [Fact] public async Task 여러_회원사에_속한_계정은_고르고_한_곳만_속하면_바로_고정된다()
    {
        var (aId, oid) = await Register("선택가사", "pick@contoso.onmicrosoft.com");
        var bRes = await As("admin").PostAsJsonAsync("/api/companies", Body("선택나사", ["pick@contoso.onmicrosoft.com"]));
        var bId = Str(Json(await bRes.Content.ReadAsStringAsync()), "id");

        var me = Json(await As("requester", oid).GetStringAsync("/api/members/me"));
        Assert.Equal("choose", Str(me, "mode"));
        var ids = me.GetProperty("companies").EnumerateArray().Select(c => Str(c, "id")).ToHashSet();
        Assert.Equal(new[] { aId, bId }.ToHashSet(), ids);
        Assert.Equal(2, Json(await As("requester", oid).GetStringAsync("/api/members/selectable")).GetArrayLength());

        // 한 곳을 빼면 남은 하나로 바로 고정된다
        await As("admin").PutAsJsonAsync($"/api/companies/{bId}", Body("선택나사", []));
        var one = Json(await As("requester", oid).GetStringAsync("/api/members/me"));
        Assert.Equal("fixed", Str(one, "mode"));
        Assert.Equal(aId, Str(one.GetProperty("company"), "id"));
    }

    [Fact] public async Task 여러_회원사에_속한_계정은_소속_회원사로만_업로드하고_고른_회원사의_제출만_본다()
    {
        var (aId, oid) = await Register("제출가사", "sub@contoso.onmicrosoft.com");
        var bId = Str(Json(await (await As("admin").PostAsJsonAsync("/api/companies", Body("제출나사", ["sub@contoso.onmicrosoft.com"]))).Content.ReadAsStringAsync()), "id");
        var (otherId, _) = await Register("제출남사", "sub-other@contoso.onmicrosoft.com");

        // 소속이 아닌 회원사로는 막히고, 소속인 회원사로는 둘 다 만들 수 있다
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester", oid).PostAsJsonAsync("/api/batches", new { companyId = otherId })).StatusCode);
        var aBatch = Str(Json(await (await As("requester", oid).PostAsJsonAsync("/api/batches", new { companyId = aId })).Content.ReadAsStringAsync()), "id");
        // 회원사당 처리 중인 제출은 1건이라 둘째 회원사의 제출은 따로 만들어진다
        var bBatch = Str(Json(await (await As("requester", oid).PostAsJsonAsync("/api/batches", new { companyId = bId })).Content.ReadAsStringAsync()), "id");

        Assert.Equal(HttpStatusCode.OK, (await As("requester", oid).GetAsync($"/api/batches/{aBatch}/run")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await As("requester", oid).GetAsync($"/api/batches/{bBatch}/run")).StatusCode);

        // companyId를 보내면 그 회원사의 제출만, 소속이 아닌 회원사를 보내면 404
        Assert.Contains(aBatch, await As("requester", oid).GetStringAsync($"/api/batches/active?companyId={aId}"));
        Assert.DoesNotContain(bBatch, await As("requester", oid).GetStringAsync($"/api/batches/active?companyId={aId}"));
        Assert.Equal(HttpStatusCode.NotFound, (await As("requester", oid).GetAsync($"/api/batches/active?companyId={otherId}")).StatusCode);
    }

    [Fact] public async Task 서버에_Graph_권한이_없으면_502로_알리고_저장하지_않는다()
    {
        f.Entra.Fail = new EntraDirectoryException("서버에 Entra 계정을 읽을 권한이 없어요. 개발자에게 알려 주세요.", permission: true);
        try
        {
            var res = await As("admin").PostAsJsonAsync("/api/companies", Body("권한없음사", ["x@contoso.onmicrosoft.com"]));
            Assert.Equal(HttpStatusCode.BadGateway, res.StatusCode);
            Assert.Equal("ENTRA_PERMISSION", Str(Json(await res.Content.ReadAsStringAsync()), "code"));
            var list = Json(await As("admin").GetStringAsync("/api/companies"));
            Assert.DoesNotContain(list.EnumerateArray(), c => Str(c, "name") == "권한없음사");
        }
        finally { f.Entra.Fail = null; }
    }

    [Fact] public async Task 같은_계정으로_다시_저장하면_Entra를_다시_조회하지_않는다()
    {
        var (id, _) = await Register("재저장사", "again@contoso.onmicrosoft.com");
        var before = f.Entra.Calls;
        var res = await As("admin").PutAsJsonAsync($"/api/companies/{id}", Body("재저장사", ["again@contoso.onmicrosoft.com"]));
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(before, f.Entra.Calls);
        // 계정을 보내지 않아도 연결은 그대로다
        var keep = await As("admin").PutAsJsonAsync($"/api/companies/{id}", Body("재저장사", null));
        Assert.True(Json(await keep.Content.ReadAsStringAsync()).GetProperty("entraLinked").GetBoolean());
    }

    [Fact] public async Task 계정을_비우고_저장하면_모든_연결이_해제된다()
    {
        var (id, oid) = await Register("해제사", "unlink@contoso.onmicrosoft.com");
        var res = await As("admin").PutAsJsonAsync($"/api/companies/{id}", Body("해제사", []));
        var view = Json(await res.Content.ReadAsStringAsync());
        Assert.False(view.GetProperty("entraLinked").GetBoolean());
        Assert.Equal(0, view.GetProperty("entraAccounts").GetArrayLength());
        // 해제한 계정으로는 더 이상 회원사를 찾을 수 없다
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester", oid).GetAsync("/api/members/me")).StatusCode);
    }

    [Fact] public async Task 연결된_계정은_내_회원사_하나만_보고_고정된다()
    {
        var (id, oid) = await Register("내회원사", "mine@contoso.onmicrosoft.com");
        await Register("남의회원사", "other@contoso.onmicrosoft.com");

        var me = Json(await As("requester", oid).GetStringAsync("/api/members/me"));
        Assert.Equal("fixed", Str(me, "mode"));
        Assert.Equal(id, Str(me.GetProperty("company"), "id"));

        var list = Json(await As("requester", oid).GetStringAsync("/api/members/selectable"));
        Assert.Single(list.EnumerateArray());
        Assert.Equal("내회원사", Str(list[0], "company"));
    }

    [Fact] public async Task 계정_연결_정보가_없는_개발용_로그인은_회원사를_고른다()
    {
        await Register("선택사", null);
        var me = Json(await As("requester").GetStringAsync("/api/members/me"));
        Assert.Equal("select", Str(me, "mode"));
        var list = Json(await As("requester").GetStringAsync("/api/members/selectable"));
        Assert.Contains(list.EnumerateArray(), c => Str(c, "company") == "선택사");
    }

    [Fact] public async Task 연결된_회원사가_없는_계정은_403이다()
    {
        var res = await As("requester", Guid.NewGuid()).GetAsync("/api/members/me");
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        var body = Json(await res.Content.ReadAsStringAsync());
        Assert.Equal("NO_COMPANY", Str(body, "code"));
        Assert.Equal("연결된 회원사가 없어요. 관리자에게 문의해 주세요.", Str(body, "message"));
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester", Guid.NewGuid()).GetAsync("/api/members/selectable")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester", Guid.NewGuid()).GetAsync("/api/batches/mine/latest")).StatusCode);
    }

    [Fact] public async Task 사용하지_않는_회원사에_연결된_계정은_403이다()
    {
        var oid = f.Entra.Add("off@contoso.onmicrosoft.com");
        var created = await As("admin").PostAsJsonAsync("/api/companies", Body("중지사", ["off@contoso.onmicrosoft.com"], status: "중지"));
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var res = await As("requester", oid).GetAsync("/api/members/me");
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        Assert.Equal("COMPANY_INACTIVE", Str(Json(await res.Content.ReadAsStringAsync()), "code"));
    }

    [Fact] public async Task 연결된_회원사가_아닌_회원사로는_업로드를_시작할_수_없다()
    {
        var (_, oid) = await Register("업로드내사", "up1@contoso.onmicrosoft.com");
        var (otherId, _) = await Register("업로드남사", "up2@contoso.onmicrosoft.com");
        var res = await As("requester", oid).PostAsJsonAsync("/api/batches", new { companyId = otherId });
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        Assert.Equal("OTHER_COMPANY", Str(Json(await res.Content.ReadAsStringAsync()), "code"));
    }

    [Fact] public async Task 다른_회원사의_제출은_열어볼_수_없고_내_제출은_열린다()
    {
        var (mineId, mineOid) = await Register("열람내사", "v1@contoso.onmicrosoft.com");
        var (otherId, otherOid) = await Register("열람남사", "v2@contoso.onmicrosoft.com");
        var myBatch = await As("requester", mineOid).PostAsJsonAsync("/api/batches", new { companyId = mineId });
        Assert.True(myBatch.IsSuccessStatusCode);
        var mineBatchId = Str(Json(await myBatch.Content.ReadAsStringAsync()), "id");

        Assert.Equal(HttpStatusCode.OK, (await As("requester", mineOid).GetAsync($"/api/batches/{mineBatchId}/run")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await As("requester", otherOid).GetAsync($"/api/batches/{mineBatchId}/run")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await As("requester", otherOid).PostAsync($"/api/batches/{mineBatchId}/upload/complete", null)).StatusCode);
        // 관리자는 모든 제출을 볼 수 있다
        Assert.Equal(HttpStatusCode.OK, (await As("admin").GetAsync($"/api/batches/{mineBatchId}/run")).StatusCode);
        Assert.NotEqual(mineId, otherId);
    }

    [Fact] public async Task 내_최근_제출과_진행_중_제출은_내_회원사_것만_나온다()
    {
        var (mineId, mineOid) = await Register("목록내사", "l1@contoso.onmicrosoft.com");
        var (otherId, otherOid) = await Register("목록남사", "l2@contoso.onmicrosoft.com");
        var mine = Str(Json(await (await As("requester", mineOid).PostAsJsonAsync("/api/batches", new { companyId = mineId })).Content.ReadAsStringAsync()), "id");
        var other = Str(Json(await (await As("requester", otherOid).PostAsJsonAsync("/api/batches", new { companyId = otherId })).Content.ReadAsStringAsync()), "id");

        var active = await As("requester", mineOid).GetStringAsync("/api/batches/active");
        Assert.Contains(mine, active);
        Assert.DoesNotContain(other, active);

        // mine/latest는 반려된 최근 제출을 알려주는 조회라서, 두 건을 모두 반려해도 내 회원사 것만 나와야 한다
        foreach (var id in new[] { mine, other })
            Assert.Equal(HttpStatusCode.OK, (await As("admin").PostAsJsonAsync($"/api/batches/{id}/reject", new { reason = "테스트" })).StatusCode);
        var latest = await As("requester", mineOid).GetAsync("/api/batches/mine/latest");
        Assert.Equal(HttpStatusCode.OK, latest.StatusCode);
        Assert.Equal(mine, Str(Json(await latest.Content.ReadAsStringAsync()), "id"));
    }

    [Fact] public async Task 다른_회원사의_제출로는_Teams_알림을_보낼_수_없다()
    {
        var (mineId, mineOid) = await Register("알림내사", "n1@contoso.onmicrosoft.com");
        var (_, otherOid) = await Register("알림남사", "n2@contoso.onmicrosoft.com");
        var batchId = Str(Json(await (await As("requester", mineOid).PostAsJsonAsync("/api/batches", new { companyId = mineId })).Content.ReadAsStringAsync()), "id");
        var res = await As("requester", otherOid).PostAsJsonAsync("/api/notifications/teams", new { target = "requester", batchId });
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
    }
}
