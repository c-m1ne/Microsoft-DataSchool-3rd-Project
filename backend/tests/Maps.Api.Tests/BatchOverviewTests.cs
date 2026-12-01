// 2026-12-01(화) [관리자가 회원사를 고르기 전에도 모든 건이 어느 단계인지 보려고] 건별 현재 단계 계산과 전체 현황 조회(/api/batches/overview) 시험 추가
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

public class BatchOverviewTests : IClassFixture<BatchOverviewTests.Factory>
{
    [Theory]
    [InlineData("uploading", 0, "run")]
    [InlineData("importing", 0, "run")]
    [InlineData("importFailed", 0, "err")]
    [InlineData("uploaded", 1, "now")]
    [InlineData("loading", 1, "run")]
    [InlineData("failed", 1, "err")]
    [InlineData("review", 1, "now")]
    [InlineData("unknown", 1, "now")]
    [InlineData("working", 2, "now")]
    public void Before_profiling_the_stage_follows_the_queue_stage(string queue, int stage, string state)
        => Assert.Equal(new BatchCurrentStage(stage, state), BatchOverview.Of(queue, false, null, null));

    [Fact]
    public void Unreadable_review_after_profiling_start_means_profiling_is_running()
        => Assert.Equal(new BatchCurrentStage(2, "run"), BatchOverview.Of("working", true, null, null));

    [Fact]
    public void The_first_stage_that_is_not_done_is_the_current_one()
    {
        Assert.Equal(new BatchCurrentStage(3, "now"), BatchOverview.Of("working", true, new("done", "now"), null));
        Assert.Equal(new BatchCurrentStage(4, "now"), BatchOverview.Of("working", true, new("done", "done", "now", "next"), null));
        Assert.Equal(new BatchCurrentStage(5, "run"), BatchOverview.Of("working", true, new("done", "done", "done", "run"), null));
    }

    [Theory]
    [InlineData(null, 5, "now")]
    [InlineData("DISPATCH_RESERVED", 6, "run")]
    [InlineData("RUNNING", 6, "run")]
    [InlineData("GOLD_LOADED", 6, "done")]
    [InlineData("NOTHING_TO_LOAD", 6, "done")]
    [InlineData("FAILED", 6, "err")]
    public void After_mapping_the_gold_record_decides_the_stage(string? gold, int stage, string state)
        => Assert.Equal(new BatchCurrentStage(stage, state), BatchOverview.Of("working", true, new("done", "done", "done", "done"), gold));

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
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("batch-overview"));
                s.AddSingleton<IFabricGateway>(Fabric);
                s.AddSingleton<IBronzeReader>(Bronze);
                s.AddSingleton<ITeamsNotifier>(Teams);
                s.AddSingleton<IUploadUrlIssuer>(Storage);
            });
    }

    readonly Factory f;
    public BatchOverviewTests(Factory f) => this.f = f;

    HttpClient As(string role)
    {
        var c = f.CreateClient();
        c.DefaultRequestHeaders.Add("X-Dev-Role", role);
        return c;
    }

    static string Str(JsonElement e, string name) => e.GetProperty(name).GetString()!;

    [Fact] public async Task 회원사_계정은_전체_현황을_볼_수_없다()
        => Assert.Equal(HttpStatusCode.Forbidden, (await As("requester").GetAsync("/api/batches/overview")).StatusCode);

    [Fact] public async Task 열려_있는_건이_회원사와_파일과_현재_단계와_함께_나온다()
    {
        await As("admin").PostAsJsonAsync("/api/companies", new { name = "전체현황사A", industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] });
        var members = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        var companyId = Str(members.EnumerateArray().First(t => Str(t, "company") == "전체현황사A"), "id");
        var id = Str(JsonDocument.Parse(await (await As("requester").PostAsJsonAsync("/api/batches", new { companyId })).Content.ReadAsStringAsync()).RootElement, "id");

        var uploading = Item(await Overview(), id);
        Assert.Equal("전체현황사A", Str(uploading, "company"));
        Assert.Equal(0, uploading.GetProperty("stage").GetInt32());
        Assert.Equal("run", Str(uploading, "state"));

        await As("requester").PostAsync($"/api/batches/{id}/upload/complete", null);
        f.Services.GetRequiredService<Microsoft.Extensions.Caching.Memory.IMemoryCache>().Remove("batches-overview");
        var waiting = Item(await Overview(), id);
        Assert.Equal(1, waiting.GetProperty("stage").GetInt32());
        Assert.Equal("now", Str(waiting, "state"));
        Assert.Equal(HttpStatusCode.OK, (await As("viewer").GetAsync("/api/batches/overview")).StatusCode);
    }

    async Task<JsonElement[]> Overview() =>
        JsonDocument.Parse(await As("admin").GetStringAsync("/api/batches/overview")).RootElement.GetProperty("items").EnumerateArray().Select(x => x.Clone()).ToArray();

    static JsonElement Item(JsonElement[] items, string id) => items.First(x => Str(x, "id") == id);
}
