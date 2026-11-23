// 2026-11-19(목) [적재 확인이 두 번째(프로파일링 · DQ) 파이프라인을 파일 ID와 함께 시작하는지 확인]하려고 Fabric과 Bronze 읽기를 흉내 내는 테스트 추가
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

public class ProfilingStartTests : IClassFixture<ProfilingStartTests.Factory>
{
    public class Factory : WebApplicationFactory<Program>
    {
        public FabricStartTests.FakeFabric Fabric { get; } = new();
        public BronzeResultTests.FakeBronze Bronze { get; } = new();
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("profiling-start"));
                s.AddSingleton<IFabricGateway>(Fabric);
                s.AddSingleton<IBronzeReader>(Bronze);
            });
    }

    readonly Factory f;
    public ProfilingStartTests(Factory f) => this.f = f;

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

    // 업로드 완료 → 관리자 적재 시작 → 적재 성공까지 마친 배치 (관리자 적재 확인 직전)
    async Task<string> SubmittedBatch(string name, params BronzeTableInfo[] tables)
    {
        await As("admin").PostAsJsonAsync("/api/companies", new { name, industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] });
        var members = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        var companyId = members.EnumerateArray().First(t => t.GetProperty("company").GetString() == name).GetProperty("id").GetString()!;
        var created = await As("requester").PostAsJsonAsync("/api/batches", new { companyId });
        var batch = JsonDocument.Parse(await created.Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetString()!;
        await Start(batch);
        f.Fabric.Run = new("succeeded", DateTime.UtcNow, DateTime.UtcNow, null, []);
        f.Bronze.Tables = tables;
        return batch;
    }

    static BronzeTableInfo Table(char c, string file) => new("bronze_file_" + new string(c, 32), file, 10, ["x"]);

    [Fact] public void 테이블_이름에서_파일_ID를_하이픈_형식으로_구한다()
    {
        Assert.Equal("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Table('a', "a.csv").FileId);
        Assert.Equal("0123abcd-0123-abcd-0123-abcd0123abcd", new BronzeTableInfo("bronze_file_0123abcd0123abcd0123abcd0123abcd", "a.csv", 1, []).FileId);
        Assert.Null(new BronzeTableInfo("bronze_file_xyz", "a.csv", 1, []).FileId);
        Assert.Null(new BronzeTableInfo("silver_file_" + new string('a', 32), "a.csv", 1, []).FileId);
    }

    // 2026-11-23(월) [프로파일링을 프로파일링 화면의 시작 버튼으로 시작하게 바뀌어서] 적재 확인은 파이프라인을 시작하지 않고, 프로파일링 시작이 파일 ID와 함께 시작하도록 수정
    [Fact] public async Task 프로파일링_시작은_파일_ID와_함께_두_번째_파이프라인을_시작한다()
    {
        var batch = await SubmittedBatch("프로파일사A", Table('a', "상담내역.csv"), Table('b', "고객정보.csv"));
        f.Fabric.ProfilingRun = new("running", DateTime.UtcNow, null, null, []);
        var before = f.Fabric.ProfilingStarts;
        Assert.Equal(HttpStatusCode.OK, (await As("admin").PostAsync($"/api/batches/{batch}/bronze/confirm", null)).StatusCode);
        Assert.Equal(before, f.Fabric.ProfilingStarts);
        var idle = JsonDocument.Parse(await As("admin").GetStringAsync($"/api/batches/{batch}/profiling/run")).RootElement;
        Assert.Equal("notStarted", idle.GetProperty("status").GetString());
        Assert.False(JsonDocument.Parse(await As("admin").GetStringAsync($"/api/batches/{batch}/summary")).RootElement.GetProperty("profilingStarted").GetBoolean());

        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester").PostAsync($"/api/batches/{batch}/profiling/start", null)).StatusCode);
        var res = await As("admin").PostAsync($"/api/batches/{batch}/profiling/start", null);
        Assert.Equal(HttpStatusCode.Accepted, res.StatusCode);
        Assert.Equal(before + 1, f.Fabric.ProfilingStarts);
        Assert.True(JsonDocument.Parse(await As("admin").GetStringAsync($"/api/batches/{batch}/summary")).RootElement.GetProperty("profilingStarted").GetBoolean());
        Assert.Equal(HttpStatusCode.Conflict, (await As("admin").PostAsync($"/api/batches/{batch}/profiling/start", null)).StatusCode);

        Assert.Equal(batch, f.Fabric.LastProfiling!.BatchId);
        Assert.Equal("프로파일사A", f.Fabric.LastProfiling.CustomerName);
        Assert.Equal(["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"], f.Fabric.LastFileIds!.OrderBy(x => x).ToArray());

        var run = JsonDocument.Parse(await As("admin").GetStringAsync($"/api/batches/{batch}/profiling/run")).RootElement;
        Assert.Equal("running", run.GetProperty("status").GetString());
        f.Fabric.ProfilingRun = new("succeeded", DateTime.UtcNow, DateTime.UtcNow, null, [new("Technical_dq", "succeeded")]);
        run = JsonDocument.Parse(await As("admin").GetStringAsync($"/api/batches/{batch}/profiling/run")).RootElement;
        Assert.Equal("succeeded", run.GetProperty("status").GetString());
        Assert.Equal("Technical_dq", run.GetProperty("steps")[0].GetProperty("name").GetString());
    }

    [Fact] public async Task 시작하기_전에는_notStarted()
    {
        var batch = await SubmittedBatch("프로파일사B", Table('c', "a.csv"));
        var run = JsonDocument.Parse(await As("admin").GetStringAsync($"/api/batches/{batch}/profiling/run")).RootElement;
        Assert.Equal("notStarted", run.GetProperty("status").GetString());
    }

    [Fact] public async Task 적재_확인_전에는_프로파일링을_시작할_수_없다()
    {
        var batch = await SubmittedBatch("프로파일사H", Table('c', "a.csv"));
        var before = f.Fabric.ProfilingStarts;
        Assert.Equal(HttpStatusCode.Conflict, (await As("admin").PostAsync($"/api/batches/{batch}/profiling/start", null)).StatusCode);
        Assert.Equal(before, f.Fabric.ProfilingStarts);
    }

    [Fact] public async Task 시작하지_못하면_기록하지_않고_다시_누를_수_있다()
    {
        var batch = await SubmittedBatch("프로파일사C", Table('c', "a.csv"));
        Assert.Equal(HttpStatusCode.OK, (await As("admin").PostAsync($"/api/batches/{batch}/bronze/confirm", null)).StatusCode);
        f.Fabric.ProfilingFail = true;
        try { Assert.Equal(HttpStatusCode.BadGateway, (await As("admin").PostAsync($"/api/batches/{batch}/profiling/start", null)).StatusCode); }
        finally { f.Fabric.ProfilingFail = false; }

        var summary = JsonDocument.Parse(await As("admin").GetStringAsync($"/api/batches/{batch}/summary")).RootElement;
        Assert.False(summary.GetProperty("profilingStarted").GetBoolean());
        Assert.Equal(HttpStatusCode.Accepted, (await As("admin").PostAsync($"/api/batches/{batch}/profiling/start", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await As("admin").PostAsync($"/api/batches/{batch}/profiling/start", null)).StatusCode);
    }

    [Fact] public async Task 적재_결과를_읽을_수_없으면_시작하지_않고_409()
    {
        var batch = await SubmittedBatch("프로파일사D", Table('d', "a.csv"));
        Assert.Equal(HttpStatusCode.OK, (await As("admin").PostAsync($"/api/batches/{batch}/bronze/confirm", null)).StatusCode);
        f.Bronze.Tables = [];
        var before = f.Fabric.ProfilingStarts;
        var res = await As("admin").PostAsync($"/api/batches/{batch}/profiling/start", null);
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
        Assert.Contains("BRONZE_NOT_READY", await res.Content.ReadAsStringAsync());
        Assert.Equal(before, f.Fabric.ProfilingStarts);
    }

    [Fact] public async Task 파일_ID를_구할_수_없으면_시작하지_않고_502()
    {
        var batch = await SubmittedBatch("프로파일사E", new BronzeTableInfo("bronze_dataset_x", "a.csv", 10, ["x"]));
        Assert.Equal(HttpStatusCode.OK, (await As("admin").PostAsync($"/api/batches/{batch}/bronze/confirm", null)).StatusCode);
        var before = f.Fabric.ProfilingStarts;
        var res = await As("admin").PostAsync($"/api/batches/{batch}/profiling/start", null);
        Assert.Equal(HttpStatusCode.BadGateway, res.StatusCode);
        Assert.Contains("FILE_ID", await res.Content.ReadAsStringAsync());
        Assert.Equal(before, f.Fabric.ProfilingStarts);
    }

    [Fact] public async Task 재시도는_실패한_실행만_다시_시작한다()
    {
        var batch = await SubmittedBatch("프로파일사F", Table('f', "a.csv"));
        await As("admin").PostAsync($"/api/batches/{batch}/bronze/confirm", null);
        await As("admin").PostAsync($"/api/batches/{batch}/profiling/start", null);
        var started = f.Fabric.ProfilingStarts;

        f.Fabric.ProfilingRun = new("running", DateTime.UtcNow, null, null, []);
        Assert.Equal(HttpStatusCode.Conflict, (await As("admin").PostAsync($"/api/batches/{batch}/profiling/retry", null)).StatusCode);
        f.Fabric.ProfilingRun = new("succeeded", DateTime.UtcNow, DateTime.UtcNow, null, []);
        Assert.Equal(HttpStatusCode.Conflict, (await As("admin").PostAsync($"/api/batches/{batch}/profiling/retry", null)).StatusCode);
        Assert.Equal(started, f.Fabric.ProfilingStarts);

        f.Fabric.ProfilingRun = new("failed", DateTime.UtcNow, DateTime.UtcNow, "{\"message\":\"홍길동 행\"}", []);
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester").PostAsync($"/api/batches/{batch}/profiling/retry", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Accepted, (await As("admin").PostAsync($"/api/batches/{batch}/profiling/retry", null)).StatusCode);
        Assert.Equal(started + 1, f.Fabric.ProfilingStarts);

        var text = await As("admin").GetStringAsync($"/api/batches/{batch}/profiling/run");
        Assert.DoesNotContain("홍길동", text);
    }

    [Fact] public async Task 요청사는_프로파일링_상태를_읽을_수_없다()
    {
        var batch = await SubmittedBatch("프로파일사G", Table('9', "a.csv"));
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester").GetAsync($"/api/batches/{batch}/profiling/run")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await As("viewer").GetAsync($"/api/batches/{batch}/profiling/run")).StatusCode);
    }
}
