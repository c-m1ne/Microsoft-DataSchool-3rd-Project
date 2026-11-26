// 2026-11-18(수) [관리자 반려 · 종료 · 회원사당 1건 제한 · 제출 전 Fabric 확인 · 제출 대기 목록]이 규칙대로 동작하는지 확인하려고 테스트 추가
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

public class RejectTests : IClassFixture<RejectTests.Factory>
{
    public class Factory : WebApplicationFactory<Program>
    {
        public FabricStartTests.FakeFabric Fabric { get; } = new();
        public BronzeResultTests.FakeBronze Bronze { get; } = new();
        public TeamsNoticeTests.FakeTeams Teams { get; } = new();
        public HistoryTests.FakeStorage Storage { get; } = new();
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("reject"));
                s.AddSingleton<IFabricGateway>(Fabric);
                s.AddSingleton<IBronzeReader>(Bronze);
                s.AddSingleton<ITeamsNotifier>(Teams);
                s.AddSingleton<IUploadUrlIssuer>(Storage);
            });
    }

    readonly Factory f;
    public RejectTests(Factory f) => this.f = f;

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

    static string Str(JsonElement e, string name) => e.GetProperty(name).GetString()!;

    async Task<string> MakeCompany(string name)
    {
        await As("admin").PostAsJsonAsync("/api/companies", new { name, industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] });
        var members = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        return Str(members.EnumerateArray().First(t => Str(t, "company") == name), "id");
    }

    async Task<string> NewBatch(string companyId) =>
        Str(JsonDocument.Parse(await (await As("requester").PostAsJsonAsync("/api/batches", new { companyId })).Content.ReadAsStringAsync()).RootElement, "id");

    async Task<string> Started(string companyId)
    {
        var id = await NewBatch(companyId);
        Assert.Equal(HttpStatusCode.Accepted, (await Start(id)).StatusCode);
        return id;
    }

    // 2026-11-25(수) [반려는 적재 시작 전 건에만 쓰게 바뀌어서] 업로드를 마쳤지만 적재는 시작하지 않은 건을 만드는 시험용 함수 추가
    async Task<string> Uploaded(string companyId)
    {
        var id = await NewBatch(companyId);
        await As("requester").PostAsync($"/api/batches/{id}/upload/complete", null);
        return id;
    }

    void Run(string status) => f.Fabric.Run = new(status, DateTime.UtcNow.AddSeconds(-30), status == "running" ? null : DateTime.UtcNow, null, []);

    [Fact] public async Task 제출을_시작한_건이_있으면_같은_회원사는_새로_시작할_수_없다()
    {
        var co = await MakeCompany("제한사A");
        var first = await Started(co);
        // 업로드만 한 건은 막지 않지만, 제출을 시작한 건이 있으면 새 배치 생성이 막힌다
        var blocked = await As("requester").PostAsJsonAsync("/api/batches", new { companyId = co });
        Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
        var body = JsonDocument.Parse(await blocked.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("BATCH_IN_PROGRESS", Str(body, "code"));
        Assert.Equal("이미 처리 중인 제출이 있어요.", Str(body, "message"));
        Assert.Equal(first, Str(body.GetProperty("batch"), "id"));
    }

    [Fact] public async Task 업로드만_한_두_건이_있어도_먼저_시작한_쪽만_진행된다()
    {
        var co = await MakeCompany("제한사B");
        var a = await NewBatch(co);
        var b = await NewBatch(co);
        Assert.Equal(HttpStatusCode.Accepted, (await Start(a)).StatusCode);
        var second = await Start(b);
        Assert.Equal(HttpStatusCode.Conflict, second.StatusCode);
        Assert.Equal("BATCH_IN_PROGRESS", Str(JsonDocument.Parse(await second.Content.ReadAsStringAsync()).RootElement, "code"));
    }

    [Fact] public async Task 다른_회원사는_서로_막지_않는다()
    {
        await Started(await MakeCompany("제한사C"));
        Assert.Equal(HttpStatusCode.Created, (await As("requester").PostAsJsonAsync("/api/batches", new { companyId = await MakeCompany("제한사D") })).StatusCode);
    }

    [Fact] public async Task Fabric_적재가_끝나기_전에는_적재_확인을_받지_않는다()
    {
        var id = await Started(await MakeCompany("확인검사A"));
        async Task<(HttpStatusCode, string)> Confirm()
        {
            var res = await As("admin").PostAsync($"/api/batches/{id}/bronze/confirm", null);
            return (res.StatusCode, await res.Content.ReadAsStringAsync());
        }
        Run("running");
        var early = await Confirm();
        Assert.Equal(HttpStatusCode.Conflict, early.Item1);
        Assert.Contains("끝나지 않았어요", early.Item2);
        Run("failed");
        Assert.Equal(HttpStatusCode.Conflict, (await Confirm()).Item1);
        Run("succeeded");
        Assert.DoesNotContain("끝나지 않았어요", (await Confirm()).Item2);
    }

    [Fact] public async Task 반려는_사유가_필수이고_관리자만_할_수_있다()
    {
        var id = await Started(await MakeCompany("반려사A"));
        Run("succeeded");
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester").PostAsJsonAsync($"/api/batches/{id}/reject", new { reason = "x" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await As("viewer").PostAsJsonAsync($"/api/batches/{id}/reject", new { reason = "x" })).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await As("admin").PostAsJsonAsync($"/api/batches/{id}/reject", new { reason = "  " })).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await As("admin").PostAsJsonAsync($"/api/batches/{id}/reject", new { reason = new string('가', 501) })).StatusCode);
    }

    [Fact] public async Task 반려하면_이력과_저장소_폴더_삭제와_새_업로드_허용까지_이어진다()
    {
        var co = await MakeCompany("반려사B");
        var id = await Uploaded(co);

        var res = await As("admin").PostAsJsonAsync($"/api/batches/{id}/reject", new { reason = "파일이 잘못 올라왔어요" });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        // 지운 폴더는 이 배치 폴더 하나뿐이다 (다른 배치를 건드리지 않는다)
        Assert.EndsWith($"/batch_id={id}", f.Storage.Deleted.Last());
        Assert.StartsWith("_landing/", f.Storage.Deleted.Last());

        var history = JsonDocument.Parse(await As("admin").GetStringAsync($"/api/batches/{id}/history")).RootElement.EnumerateArray().ToList();
        var rejected = history.First(h => Str(h, "action") == "반려");
        Assert.Equal("파일이 잘못 올라왔어요", Str(rejected, "note"));

        var queue = JsonDocument.Parse(await As("admin").GetStringAsync("/api/batches/queue")).RootElement;
        Assert.DoesNotContain(queue.GetProperty("submitted").EnumerateArray(), x => Str(x, "id") == id);
        Assert.Equal(HttpStatusCode.Created, (await As("requester").PostAsJsonAsync("/api/batches", new { companyId = co })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await As("admin").PostAsJsonAsync($"/api/batches/{id}/reject", new { reason = "또" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await As("admin").PostAsync($"/api/batches/{id}/bronze/confirm", null)).StatusCode);
    }

    // 2026-11-25(수) [적재를 시작한 건은 Bronze 데이터까지 지워야 해서] 적재를 시작한 건은 상태와 상관없이 반려하지 못하고 종료 후 데이터 삭제를 쓰도록 시험 수정
    [Fact] public async Task 적재를_시작한_건은_반려할_수_없다()
    {
        var id = await Started(await MakeCompany("반려사C"));
        foreach (var status in new[] { "running", "failed", "succeeded" })
        {
            Run(status);
            var res = await As("admin").PostAsJsonAsync($"/api/batches/{id}/reject", new { reason = "급해요" });
            Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
            Assert.Equal("LOADED", Str(JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement, "code"));
        }
    }

    [Fact] public async Task 저장소_삭제가_실패해도_반려는_유지하고_결과로_알린다()
    {
        var id = await Uploaded(await MakeCompany("반려사D"));
        f.Storage.FailDelete = true;
        try
        {
            var res = await As("admin").PostAsJsonAsync($"/api/batches/{id}/reject", new { reason = "정리" });
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            Assert.Equal("failed", Str(JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement, "files"));
            var summary = JsonDocument.Parse(await As("admin").GetStringAsync($"/api/batches/{id}/summary")).RootElement;
            Assert.NotEqual(JsonValueKind.Null, summary.GetProperty("rejectedAt").ValueKind);
        }
        finally { f.Storage.FailDelete = false; }
    }

    [Fact] public async Task 반려_Teams_알림은_반려한_뒤_한_번만_회원사_채널로_간다()
    {
        var id = await Uploaded(await MakeCompany("반려사E"));
        Task<HttpResponseMessage> Notify() => As("admin").PostAsJsonAsync("/api/notifications/teams/rejection", new { batchId = id });
        Assert.Equal(HttpStatusCode.Conflict, (await Notify()).StatusCode);

        await As("admin").PostAsJsonAsync($"/api/batches/{id}/reject", new { reason = "형식이 달라요" });
        Assert.Equal(HttpStatusCode.OK, (await Notify()).StatusCode);
        var sent = f.Teams.Sent.Last();
        Assert.Equal("requester", sent.Target);
        Assert.Equal("관리자가 반려사E 회원사의 데이터를 반려하였어요\n\n형식이 달라요", sent.Text);
        Assert.Equal(HttpStatusCode.Conflict, (await Notify()).StatusCode);
    }

    // 2026-11-26(목) [데이터는 남기고 종료만 하는 버튼이 프로파일링 전에도 필요해서] 종료 조건을 Bronze 확인 이후에서 적재를 시작한 건이면 되도록 시험 수정
    [Fact] public async Task 종료는_적재를_시작한_뒤에만_되고_목록에서_빠진다()
    {
        var waitingCo = await MakeCompany("종료대기사");
        var waiting = await Uploaded(waitingCo);
        Assert.Equal(HttpStatusCode.Conflict, (await As("admin").PostAsync($"/api/batches/{waiting}/finish", null)).StatusCode);

        var co = await MakeCompany("종료사A");
        var id = await Started(co);
        Run("succeeded");
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester").PostAsync($"/api/batches/{id}/finish", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await As("admin").PostAsync($"/api/batches/{id}/finish", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await As("admin").PostAsync($"/api/batches/{id}/finish", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await As("requester").PostAsJsonAsync("/api/batches", new { companyId = co })).StatusCode);
    }

    [Fact] public async Task 선택_목록은_업로드_완료와_업로드_중을_나누고_진행_단계를_보여준다()
    {
        var waiting = await Started(await MakeCompany("목록사A"));
        var working = await Started(await MakeCompany("목록사B"));
        var ready = await NewBatch(await MakeCompany("목록사C"));
        await As("requester").PostAsync($"/api/batches/{ready}/upload/complete", null);
        var uploading = await NewBatch(await MakeCompany("목록사D"));

        Run("succeeded");
        await As("admin").PostAsync($"/api/batches/{working}/bronze/confirm", null);

        var q = JsonDocument.Parse(await As("admin").GetStringAsync("/api/batches/queue")).RootElement;
        JsonElement Find(string list, string id) => q.GetProperty(list).EnumerateArray().First(x => Str(x, "id") == id);
        Assert.Equal("review", Str(Find("submitted", waiting), "stage"));
        Assert.Equal("working", Str(Find("submitted", working), "stage"));
        Assert.Equal("목록사A", Str(Find("submitted", waiting), "company"));
        Assert.Equal("uploaded", Str(Find("submitted", ready), "stage"));
        Assert.True(Find("submitted", ready).GetProperty("canReject").GetBoolean());
        Assert.Equal("uploading", Str(Find("notSubmitted", uploading), "stage"));
        Assert.True(Find("notSubmitted", uploading).GetProperty("canReject").GetBoolean());

        Run("running");
        var running = JsonDocument.Parse(await As("admin").GetStringAsync("/api/batches/queue")).RootElement.GetProperty("submitted").EnumerateArray().First(x => Str(x, "id") == waiting);
        Assert.Equal("loading", Str(running, "stage"));
        Assert.False(running.GetProperty("canReject").GetBoolean());
        // 2026-11-25(수) [적재를 시작한 건은 반려하지 못해서] 확인 대기 · 진행 중 건도 반려할 수 없음을 확인
        Assert.False(Find("submitted", waiting).GetProperty("canReject").GetBoolean());
        Assert.False(Find("submitted", working).GetProperty("canReject").GetBoolean());

        Assert.Equal(HttpStatusCode.OK, (await As("viewer").GetAsync("/api/batches/queue")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester").GetAsync("/api/batches/queue")).StatusCode);
    }

    // 2026-11-18(수) [같은 이름의 테스트 파일을 저장소와 대조하도록] 목록에 파일 이름과 폴더 경로가 함께 오는지 확인
    [Fact] public async Task 선택_목록은_파일_이름과_저장소_폴더_경로를_함께_준다()
    {
        var co = await MakeCompany("경로목록사");
        var id = await NewBatch(co);
        Assert.Equal(HttpStatusCode.OK, (await As("requester").PostAsJsonAsync($"/api/batches/{id}/files/sas", new[] { new { name = "b.csv", size = 1 }, new { name = "A.csv", size = 1 } })).StatusCode);

        var q = JsonDocument.Parse(await As("admin").GetStringAsync("/api/batches/queue")).RootElement;
        var item = q.GetProperty("notSubmitted").EnumerateArray().First(x => Str(x, "id") == id);
        Assert.Equal(new[] { "A.csv", "b.csv" }, item.GetProperty("files").EnumerateArray().Select(x => x.GetString()).ToArray());
        Assert.Matches($@"^_landing/(.+/)?ingest_date=\d{{4}}-\d{{2}}-\d{{2}}/batch_id={id}$", Str(item, "folder"));
    }

    [Fact] public async Task 회원사_화면에는_제출_용어_관리자_화면에는_적재_용어로_알려준다()
    {
        var id = await Started(await MakeCompany("용어사A"));
        Run("failed");
        string Msg(string json) => Str(JsonDocument.Parse(json).RootElement, "message");
        Assert.Equal("제출하지 못했어요. 관리자에게 문의해 주세요.", Msg(await As("requester").GetStringAsync($"/api/batches/{id}/run")));
        Assert.Equal("적재하지 못했어요. 관리자에게 문의해 주세요.", Msg(await As("admin").GetStringAsync($"/api/batches/{id}/run")));
    }

    [Fact] public async Task 업로드만_하고_반려된_제출에는_업로드_주소도_제출_시작도_허용하지_않는다()
    {
        var co = await MakeCompany("취소후업로드사");
        var id = await NewBatch(co);
        var r = As("requester");
        Assert.Equal(HttpStatusCode.OK, (await r.PostAsJsonAsync($"/api/batches/{id}/files/sas", new[] { new { name = "a.csv", size = 1 } })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await As("admin").PostAsJsonAsync($"/api/batches/{id}/reject", new { reason = "다시 올려 주세요" })).StatusCode);

        var sas = await r.PostAsJsonAsync($"/api/batches/{id}/files/sas", new[] { new { name = "b.csv", size = 1 } });
        Assert.Equal(HttpStatusCode.Conflict, sas.StatusCode);
        var body = JsonDocument.Parse(await sas.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("BATCH_FINISHED", Str(body, "code"));
        Assert.Equal("취소된 제출이에요.", Str(body, "message"));

        var start = await Start(id);
        Assert.Equal(HttpStatusCode.Conflict, start.StatusCode);
        Assert.Equal("BATCH_FINISHED", Str(JsonDocument.Parse(await start.Content.ReadAsStringAsync()).RootElement, "code"));
    }

    [Fact] public async Task 반려한_제출은_Bronze_적재_결과를_직접_호출해도_보여주지_않는다()
    {
        var co = await MakeCompany("브론즈차단사");
        var id = await Uploaded(co);

        await As("admin").PostAsJsonAsync($"/api/batches/{id}/reject", new { reason = "정리" });
        var admin = await As("admin").GetAsync($"/api/batches/{id}/bronze");
        Assert.Equal(HttpStatusCode.NotFound, admin.StatusCode);
        Assert.Equal("반려한 제출이에요.", Str(JsonDocument.Parse(await admin.Content.ReadAsStringAsync()).RootElement, "message"));
        var member = await As("requester").GetAsync($"/api/batches/{id}/bronze");
        Assert.Equal(HttpStatusCode.NotFound, member.StatusCode);
        Assert.Equal("취소된 제출이에요.", Str(JsonDocument.Parse(await member.Content.ReadAsStringAsync()).RootElement, "message"));
    }

    [Fact] public async Task 회원사는_자기_최근_제출이_반려된_때만_취소_안내를_받는다()
    {
        var co = await MakeCompany("안내사A");
        var id = await NewBatch(co);
        Assert.Equal(HttpStatusCode.NotFound, (await As("requester").GetAsync("/api/batches/mine/latest")).StatusCode);
        await As("admin").PostAsJsonAsync($"/api/batches/{id}/reject", new { reason = "형식이 달라요" });
        var res = await As("requester").GetAsync("/api/batches/mine/latest");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal(id, Str(JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement, "id"));
        Assert.False(JsonDocument.Parse(await As("requester").GetStringAsync("/api/batches/mine/latest")).RootElement.GetProperty("noticeSent").GetBoolean());
        await As("admin").PostAsJsonAsync("/api/notifications/teams/rejection", new { batchId = id });
        Assert.True(JsonDocument.Parse(await As("requester").GetStringAsync("/api/batches/mine/latest")).RootElement.GetProperty("noticeSent").GetBoolean());
        Assert.Equal(HttpStatusCode.Forbidden, (await As("admin").GetAsync("/api/batches/mine/latest")).StatusCode);
        await NewBatch(co);
        Assert.Equal(HttpStatusCode.NotFound, (await As("requester").GetAsync("/api/batches/mine/latest")).StatusCode);
    }
}
