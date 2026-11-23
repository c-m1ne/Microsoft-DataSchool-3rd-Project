// 2026-11-16(월) [제출 완료 화면의 Teams 알림(SCR-012)]이 규칙대로 보내지는지 확인하려고 가짜 전송기로 테스트 추가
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

public class TeamsNoticeTests : IClassFixture<TeamsNoticeTests.Factory>
{
    public class FakeTeams : ITeamsNotifier
    {
        public List<(string Target, string Text)> Sent { get; } = [];
        public bool Configured { get; set; } = true;
        public bool Fail { get; set; }
        public bool IsConfigured(string target) => Configured;
        public Task SendAsync(string target, string text, CancellationToken ct)
        {
            if (Fail) throw new TeamsSendException("fail", 500);
            Sent.Add((target, text));
            return Task.CompletedTask;
        }
    }

    public class Factory : WebApplicationFactory<Program>
    {
        public FabricStartTests.FakeFabric Fabric { get; } = new();
        public BronzeResultTests.FakeBronze Bronze { get; } = new();
        public FakeTeams Teams { get; } = new();
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("teams-notice"));
                s.AddSingleton<IFabricGateway>(Fabric);
                s.AddSingleton<IBronzeReader>(Bronze);
                s.AddSingleton<ITeamsNotifier>(Teams);
            });
    }

    readonly Factory f;
    public TeamsNoticeTests(Factory f) => this.f = f;

    // 2026-11-23(월) [적재를 관리자가 시작하게 바뀌어서] 회원사가 업로드를 마친 뒤 관리자가 시작하는 순서를 한 번에 하는 시험용 함수 추가
    async Task<HttpResponseMessage> Start(string batch)
    {
        await As("requester").PostAsync($"/api/batches/{batch}/upload/complete", null);
        return await As("admin").PostAsync($"/api/batches/{batch}/start", null);
    }

    HttpClient As(string role)
    {
        var c = f.CreateClient();
        c.DefaultRequestHeaders.Add("X-Dev-Role", role);
        return c;
    }

    async Task<string> Batch(string name, bool submit)
    {
        await As("admin").PostAsJsonAsync("/api/companies", new { name, industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] });
        var members = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        var companyId = members.EnumerateArray().First(t => t.GetProperty("company").GetString() == name).GetProperty("id").GetString()!;
        var created = await As("requester").PostAsJsonAsync("/api/batches", new { companyId });
        var batch = JsonDocument.Parse(await created.Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetString()!;
        await As("requester").PostAsJsonAsync($"/api/batches/{batch}/files/sas", new[] { new { name = "a.csv", size = 1 } });
        // 2026-11-23(월) [회원사가 업로드를 마치면 알림을 보내게 바뀌어서] submit이 참이면 업로드를 마친 상태로 만들도록 수정
        if (submit) await Start(batch);
        f.Fabric.Run = new("succeeded", DateTime.UtcNow.AddSeconds(-30), DateTime.UtcNow, null, []);
        f.Bronze.Tables = [new("bronze_file_" + new string('c', 32), "a.csv", 1234, ["x"])];
        return batch;
    }

    Task<HttpResponseMessage> Send(string role, string target, string batch) =>
        As(role).PostAsJsonAsync("/api/notifications/teams", new { target, batchId = batch });

    [Fact] public async Task 업로드를_마친_뒤_관리자에게_보내면_회원사_이름과_건수가_담긴다()
    {
        var batch = await Batch("알림사A", true);
        var res = await Send("requester", "admin", batch);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Matches(@"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$", JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement.GetProperty("sentAt").GetString()!);
        var sent = f.Teams.Sent.Last();
        Assert.Equal("admin", sent.Target);
        Assert.Contains("알림사A 회원사가", sent.Text);
        Assert.Contains("파일 1개", sent.Text);
    }

    [Fact] public async Task 같은_대상에는_한_번만_보낸다()
    {
        var batch = await Batch("알림사B", true);
        Assert.Equal(HttpStatusCode.OK, (await Send("requester", "requester", batch)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Send("requester", "requester", batch)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send("requester", "admin", batch)).StatusCode);
    }

    [Fact] public async Task 업로드를_마치기_전에는_409()
    {
        var batch = await Batch("알림사C", false);
        Assert.Equal(HttpStatusCode.Conflict, (await Send("requester", "admin", batch)).StatusCode);
    }

    [Fact] public async Task 조회자는_보낼_수_없다()
    {
        var batch = await Batch("알림사D", true);
        Assert.Equal(HttpStatusCode.Forbidden, (await Send("viewer", "admin", batch)).StatusCode);
    }

    [Fact] public async Task 대상이_틀리면_400_배치가_없으면_404()
    {
        var batch = await Batch("알림사E", true);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send("requester", "all", batch)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send("requester", "admin", Guid.NewGuid().ToString())).StatusCode);
    }

    [Fact] public async Task 설정이_없으면_503()
    {
        var batch = await Batch("알림사F", true);
        f.Teams.Configured = false;
        try { Assert.Equal(HttpStatusCode.ServiceUnavailable, (await Send("requester", "admin", batch)).StatusCode); }
        finally { f.Teams.Configured = true; }
    }

    [Fact] public async Task 전송에_실패하면_502이고_기록하지_않아_다시_보낼_수_있다()
    {
        var batch = await Batch("알림사G", true);
        f.Teams.Fail = true;
        try { Assert.Equal(HttpStatusCode.BadGateway, (await Send("requester", "admin", batch)).StatusCode); }
        finally { f.Teams.Fail = false; }
        Assert.Equal(HttpStatusCode.OK, (await Send("requester", "admin", batch)).StatusCode);
    }
}

public class TeamsCardTests
{
    class Capture : HttpMessageHandler
    {
        public string? Body { get; private set; }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Body = await request.Content!.ReadAsStringAsync(ct);
            return new HttpResponseMessage(HttpStatusCode.Accepted);
        }
    }

    [Fact] public async Task 웹후크에_Adaptive_Card_메시지로_보낸다()
    {
        var h = new Capture();
        await new TeamsWebhookNotifier(new HttpClient(h), "https://example.test/a", null).SendAsync("admin", "안녕하세요", CancellationToken.None);
        var root = JsonDocument.Parse(h.Body!).RootElement;
        Assert.Equal("message", root.GetProperty("type").GetString());
        var att = root.GetProperty("attachments")[0];
        Assert.Equal("application/vnd.microsoft.card.adaptive", att.GetProperty("contentType").GetString());
        Assert.Equal("안녕하세요", att.GetProperty("content").GetProperty("body")[0].GetProperty("text").GetString());
    }

    [Fact] public async Task 사이트_주소가_있으면_채널별_열기_버튼이_들어간다()
    {
        var h = new Capture();
        await new TeamsWebhookNotifier(new HttpClient(h), "https://example.test/a", "https://example.test/r", "https://site.test").SendAsync("requester", "안녕", CancellationToken.None);
        var action = JsonDocument.Parse(h.Body!).RootElement.GetProperty("attachments")[0].GetProperty("content").GetProperty("actions")[0];
        Assert.Equal("Action.OpenUrl", action.GetProperty("type").GetString());
        Assert.Equal("회원사 페이지 열기", action.GetProperty("title").GetString());
        Assert.Equal("https://site.test", action.GetProperty("url").GetString());
    }

    [Fact] public async Task 사이트_주소가_없으면_버튼이_없다()
    {
        var h = new Capture();
        await new TeamsWebhookNotifier(new HttpClient(h), "https://example.test/a", null).SendAsync("admin", "안녕", CancellationToken.None);
        Assert.Equal(0, JsonDocument.Parse(h.Body!).RootElement.GetProperty("attachments")[0].GetProperty("content").GetProperty("actions").GetArrayLength());
    }
}
