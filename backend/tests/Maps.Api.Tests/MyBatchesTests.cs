// 2026-11-26(목) [회원사가 올린 업로드의 진행 단계를 보게 하려고] 내 제출 목록 조회(/api/batches/mine)가 제출한 건만 단계와 함께 주는지 확인하려고 테스트 추가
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

public class MyBatchesTests : IClassFixture<MyBatchesTests.Factory>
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
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("my-batches"));
                s.AddSingleton<IFabricGateway>(Fabric);
                s.AddSingleton<IBronzeReader>(Bronze);
                s.AddSingleton<ITeamsNotifier>(Teams);
                s.AddSingleton<IUploadUrlIssuer>(Storage);
            });
    }

    readonly Factory f;
    public MyBatchesTests(Factory f) => this.f = f;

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

    async Task<JsonElement[]> Mine() =>
        JsonDocument.Parse(await As("requester").GetStringAsync("/api/batches/mine")).RootElement.EnumerateArray().Select(x => x.Clone()).ToArray();

    [Fact] public async Task 업로드를_마친_건만_목록에_나오고_적재를_시작하면_단계가_바뀐다()
    {
        var id = await NewBatch(await MakeCompany("내목록사A"));
        Assert.DoesNotContain(await Mine(), x => Str(x, "id") == id);

        await As("requester").PostAsync($"/api/batches/{id}/upload/complete", null);
        var waiting = (await Mine()).First(x => Str(x, "id") == id);
        Assert.Equal("waiting", Str(waiting, "phase"));
        Assert.NotNull(Str(waiting, "submittedAt"));

        Assert.Equal(HttpStatusCode.Accepted, (await As("admin").PostAsync($"/api/batches/{id}/start", null)).StatusCode);
        Assert.Equal("bronze", Str((await Mine()).First(x => Str(x, "id") == id), "phase"));
    }

    [Fact] public async Task 관리자와_조회자는_회원사용_목록을_읽을_수_없다()
    {
        Assert.Equal(HttpStatusCode.Forbidden, (await As("admin").GetAsync("/api/batches/mine")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await As("viewer").GetAsync("/api/batches/mine")).StatusCode);
    }
}
