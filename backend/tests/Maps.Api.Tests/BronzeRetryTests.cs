// 2026-11-16(월) [적재 직후 SQL 엔드포인트 동기화 지연]에 새로고침 후 다시 읽는지 확인하려고 테스트 추가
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

public class BronzeRetryTests : IClassFixture<BronzeRetryTests.Factory>
{
    public class LaggingBronze : IBronzeReader
    {
        public bool Synced { get; set; }
        public int Reads { get; set; }
        public Task<IReadOnlyList<BronzeTableInfo>?> GetTablesAsync(Guid batchId, CancellationToken ct)
        {
            Reads++;
            IReadOnlyList<BronzeTableInfo> tables = Synced ? [new("bronze_file_" + new string('d', 32), "a.csv", 10, ["x"])] : [];
            return Task.FromResult<IReadOnlyList<BronzeTableInfo>?>(tables);
        }
    }

    public class FakeRefresher(LaggingBronze bronze) : ISqlEndpointRefresher
    {
        public int Calls { get; set; }
        public bool MakesVisible { get; set; } = true;
        public Task RefreshAsync(CancellationToken ct)
        {
            Calls++;
            if (MakesVisible) bronze.Synced = true;
            return Task.CompletedTask;
        }
    }

    public class Factory : WebApplicationFactory<Program>
    {
        public FabricStartTests.FakeFabric Fabric { get; } = new();
        public LaggingBronze Bronze { get; } = new();
        public FakeRefresher Refresher { get; }
        public Factory() => Refresher = new FakeRefresher(Bronze);
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("bronze-retry"));
                s.AddSingleton<IFabricGateway>(Fabric);
                s.AddSingleton<IBronzeReader>(Bronze);
                s.AddSingleton<ISqlEndpointRefresher>(Refresher);
            });
    }

    readonly Factory f;
    public BronzeRetryTests(Factory f) => this.f = f;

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

    async Task<string> StartedBatch(string name)
    {
        await As("admin").PostAsJsonAsync("/api/companies", new { name, industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] });
        var members = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        var companyId = members.EnumerateArray().First(t => t.GetProperty("company").GetString() == name).GetProperty("id").GetString()!;
        var created = await As("requester").PostAsJsonAsync("/api/batches", new { companyId });
        var batch = JsonDocument.Parse(await created.Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetString()!;
        await Start(batch);
        f.Fabric.Run = new("succeeded", DateTime.UtcNow.AddSeconds(-30), DateTime.UtcNow, null, []);
        return batch;
    }

    [Fact] public async Task 처음에_안_보여도_새로고침_뒤_다시_읽어_200을_돌려준다()
    {
        var batch = await StartedBatch("재시도사A");
        f.Bronze.Synced = false;
        var before = f.Refresher.Calls;
        Assert.Equal(HttpStatusCode.OK, (await As("requester").GetAsync($"/api/batches/{batch}/bronze")).StatusCode);
        Assert.Equal(before + 1, f.Refresher.Calls);
    }

    [Fact] public async Task 새로고침해도_안_보이면_404이고_같은_배치는_30초_안에_다시_새로고침하지_않는다()
    {
        var batch = await StartedBatch("재시도사B");
        f.Bronze.Synced = false;
        f.Refresher.MakesVisible = false;
        try
        {
            var before = f.Refresher.Calls;
            Assert.Equal(HttpStatusCode.NotFound, (await As("requester").GetAsync($"/api/batches/{batch}/bronze")).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await As("requester").GetAsync($"/api/batches/{batch}/bronze")).StatusCode);
            Assert.Equal(before + 1, f.Refresher.Calls);
        }
        finally { f.Refresher.MakesVisible = true; }
    }

    [Fact] public async Task 처음부터_보이면_새로고침을_부르지_않는다()
    {
        var batch = await StartedBatch("재시도사C");
        f.Bronze.Synced = true;
        var before = f.Refresher.Calls;
        Assert.Equal(HttpStatusCode.OK, (await As("requester").GetAsync($"/api/batches/{batch}/bronze")).StatusCode);
        Assert.Equal(before, f.Refresher.Calls);
    }
}
