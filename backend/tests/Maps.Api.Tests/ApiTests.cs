// 2026-11-04(수) [권한 정책 · 회원사 검증이 의도대로 동작하는지 확인]하려고 API 테스트 추가
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Maps.Api.Data;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Maps.Api.Tests;

public class ApiTests : IClassFixture<ApiTests.Factory>
{
    public class Factory : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                var d = s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList();
                foreach (var x in d) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("t"));
            });
    }

    readonly Factory f;
    public ApiTests(Factory f) => this.f = f;

    HttpClient As(string? role)
    {
        var c = f.CreateClient();
        if (role != null) c.DefaultRequestHeaders.Add("X-Dev-Role", role);
        return c;
    }

    static object Body(string name, string? pw = null, string? biz = null) => new
    {
        name, bizNo = biz, industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true,
        contacts = new[] { new { name = "담당", role = "", email = "a@b.co", tel = "" } }, teams = new object[0], newPassword = pw,
    };

    [Fact] public async Task 로그인없이는_401() =>
        Assert.Equal(HttpStatusCode.Unauthorized, (await As(null).GetAsync("/api/companies")).StatusCode);

    [Fact] public async Task 요청사는_회원사_목록_403() =>
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester").GetAsync("/api/companies")).StatusCode);

    [Fact] public async Task 조회자는_보기만_가능()
    {
        Assert.Equal(HttpStatusCode.OK, (await As("viewer").GetAsync("/api/companies")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await As("viewer").PostAsJsonAsync("/api/companies", Body("조회자시도"))).StatusCode);
    }

    [Fact] public async Task 관리자_등록후_비밀번호는_내려가지_않는다()
    {
        var r = await As("admin").PostAsJsonAsync("/api/companies", Body("테스트사A", "abcd1234", "123-45-67890"));
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        var json = await r.Content.ReadAsStringAsync();
        Assert.DoesNotContain("abcd1234", json);
        Assert.DoesNotContain("hash", json, StringComparison.OrdinalIgnoreCase);
        Assert.True(JsonDocument.Parse(json).RootElement.GetProperty("passwordSetAt").ValueKind != JsonValueKind.Null);
    }

    [Fact] public async Task 회사명_중복은_거절()
    {
        await As("admin").PostAsJsonAsync("/api/companies", Body("중복사"));
        Assert.Equal(HttpStatusCode.BadRequest, (await As("admin").PostAsJsonAsync("/api/companies", Body("중복사"))).StatusCode);
    }

    [Theory]
    [InlineData("short1", null)]
    [InlineData("onlyletters", null)]
    [InlineData("abcd1234", "1234567890")]
    public async Task 잘못된_입력은_400(string pw, string? biz) =>
        Assert.Equal(HttpStatusCode.BadRequest, (await As("admin").PostAsJsonAsync("/api/companies", Body("검증사" + pw, pw, biz))).StatusCode);
}
