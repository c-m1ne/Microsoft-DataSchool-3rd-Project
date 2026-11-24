// 2026-11-24(화) [랜딩의 서비스 문의 · 회원사 가입 신청 접수]가 규칙대로 받아지는지 확인하려고 가짜 Teams 전송기로 테스트 추가
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Maps.Api.Tests;

public abstract class InquiryFactory(string db, string permit) : WebApplicationFactory<Program>
{
    public TeamsNoticeTests.FakeTeams Teams { get; } = new();
    protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b)
    {
        b.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?> { ["Inquiry:RateLimit:Permit"] = permit }));
        b.ConfigureServices(s =>
        {
            foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
            s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase(db));
            s.AddSingleton<ITeamsNotifier>(Teams);
        });
    }
}

// 횟수 제한은 설정으로 바꾼다: 일반 시험은 넉넉하게, 제한 시험은 2번으로
public class InquiryOpenFactory() : InquiryFactory("inquiry", "1000") { }
public class InquiryLimitedFactory() : InquiryFactory("inquiry-rate", "2") { }

public class InquiryTests : IClassFixture<InquiryOpenFactory>
{
    readonly InquiryOpenFactory f;
    public InquiryTests(InquiryOpenFactory f) => this.f = f;

    static object Ask(object? over = null) => Merge(new Dictionary<string, object?>
    {
        ["kind"] = "ask", ["company"] = "테스트회사", ["name"] = "홍길동", ["title"] = "팀장", ["tel"] = "010-1234-5678",
        ["email"] = "hong@example.com", ["body"] = "도입 문의입니다", ["website"] = "", ["consent"] = true,
    }, over);

    static object Join(object? over = null) => Merge(new Dictionary<string, object?>
    {
        ["kind"] = "join", ["company"] = "테스트회사", ["name"] = "홍길동", ["title"] = "팀장", ["tel"] = "010-1234-5678",
        ["email"] = "hong@example.com", ["serviceType"] = "general", ["body"] = "", ["website"] = "", ["consent"] = true,
    }, over);

    static object Merge(Dictionary<string, object?> d, object? over)
    {
        if (over is not null)
            foreach (var p in over.GetType().GetProperties()) d[p.Name] = p.GetValue(over);
        return d;
    }

    // 로그인 헤더 없이(익명) 보낸다
    Task<HttpResponseMessage> Post(object body) => f.CreateClient().PostAsJsonAsync("/api/inquiries", body);

    [Fact] public async Task 로그인_없이_문의하면_관리자_Teams로_보낸다()
    {
        f.Teams.Sent.Clear();
        var res = await Post(Ask());
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var sent = Assert.Single(f.Teams.Sent);
        Assert.Equal("admin", sent.Target);
        Assert.Contains("서비스 문의가 들어왔어요", sent.Text);
        Assert.Contains("테스트회사", sent.Text);
        Assert.Contains("010-1234-5678", sent.Text);
        Assert.Contains("도입 문의입니다", sent.Text);
    }

    [Fact] public async Task 가입_신청은_서비스_유형이_글에_들어간다()
    {
        f.Teams.Sent.Clear();
        Assert.Equal(HttpStatusCode.OK, (await Post(Join(new { serviceType = "linked" }))).StatusCode);
        Assert.Contains("회원사 가입 신청이 들어왔어요", f.Teams.Sent.Single().Text);
        Assert.Contains("서비스 연동 회원사", f.Teams.Sent.Single().Text);
    }

    [Fact] public async Task 동의하지_않으면_400이고_보내지_않는다()
    {
        f.Teams.Sent.Clear();
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(Ask(new { consent = false }))).StatusCode);
        Assert.Empty(f.Teams.Sent);
    }

    [Theory]
    [InlineData("company", "")]
    [InlineData("name", " ")]
    [InlineData("title", "")]
    [InlineData("tel", "abc")]
    [InlineData("tel", "12-34")]
    [InlineData("email", "hong")]
    [InlineData("body", "")]
    [InlineData("kind", "other")]
    public async Task 필수값이나_형식이_틀리면_400(string field, string value)
    {
        f.Teams.Sent.Clear();
        var d = (Dictionary<string, object?>)Ask();
        d[field] = value;
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(d)).StatusCode);
        Assert.Empty(f.Teams.Sent);
    }

    [Fact] public async Task 가입_신청은_서비스_유형이_없으면_400이고_요청_사항은_비워도_된다()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(Join(new { serviceType = "" }))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Post(Join(new { body = "" }))).StatusCode);
    }

    [Fact] public async Task 너무_긴_내용은_400()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(Ask(new { body = new string('가', 2001) }))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(Ask(new { company = new string('가', 101) }))).StatusCode);
    }

    [Fact] public async Task 숨김_칸에_값이_있으면_성공처럼_답하고_보내지_않는다()
    {
        f.Teams.Sent.Clear();
        Assert.Equal(HttpStatusCode.OK, (await Post(Ask(new { website = "http://spam.test" }))).StatusCode);
        Assert.Empty(f.Teams.Sent);
    }

    [Fact] public async Task 링크처럼_읽히는_괄호는_전각으로_바뀐다()
    {
        f.Teams.Sent.Clear();
        await Post(Ask(new { body = "[클릭](http://x.test) <b>" }));
        var text = f.Teams.Sent.Single().Text;
        Assert.DoesNotContain("[", text);
        Assert.DoesNotContain("<", text);
    }

    [Fact] public async Task 설정이_없으면_503()
    {
        f.Teams.Configured = false;
        try { Assert.Equal(HttpStatusCode.ServiceUnavailable, (await Post(Ask())).StatusCode); }
        finally { f.Teams.Configured = true; }
    }

    [Fact] public async Task 전송에_실패하면_502()
    {
        f.Teams.Fail = true;
        try { Assert.Equal(HttpStatusCode.BadGateway, (await Post(Ask())).StatusCode); }
        finally { f.Teams.Fail = false; }
    }
}

public class InquiryRateLimitTests : IClassFixture<InquiryLimitedFactory>
{
    readonly InquiryLimitedFactory f;
    public InquiryRateLimitTests(InquiryLimitedFactory f) => this.f = f;

    [Fact] public async Task 같은_주소에서_횟수를_넘기면_429()
    {
        var c = f.CreateClient();
        var body = new { kind = "ask", company = "a", name = "b", title = "c", tel = "010-1234-5678", email = "a@b.co", body = "x", website = "", consent = true };
        Assert.Equal(HttpStatusCode.OK, (await c.PostAsJsonAsync("/api/inquiries", body)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await c.PostAsJsonAsync("/api/inquiries", body)).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await c.PostAsJsonAsync("/api/inquiries", body)).StatusCode);
    }
}
