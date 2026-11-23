// 2026-11-16(월) [적재 결과 조회가 배치별 Bronze 테이블로 화면 값을 만드는지 확인]하려고 Bronze 읽기를 흉내 내는 테스트 추가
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

public class BronzeResultTests : IClassFixture<BronzeResultTests.Factory>
{
    public class FakeBronze : IBronzeReader
    {
        public IReadOnlyList<BronzeTableInfo>? Tables { get; set; }
        public bool Fail { get; set; }
        public Task<IReadOnlyList<BronzeTableInfo>?> GetTablesAsync(Guid batchId, CancellationToken ct) =>
            Fail ? throw new InvalidOperationException("boom") : Task.FromResult(Tables);
    }

    public class Factory : WebApplicationFactory<Program>
    {
        public FabricStartTests.FakeFabric Fabric { get; } = new();
        public FakeBronze Bronze { get; } = new();
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("bronze-result"));
                s.AddSingleton<IFabricGateway>(Fabric);
                s.AddSingleton<IBronzeReader>(Bronze);
            });
    }

    readonly Factory f;
    public BronzeResultTests(Factory f) => this.f = f;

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
        return batch;
    }

    [Fact] public async Task 적재가_끝나면_파일_테이블_건수를_돌려준다()
    {
        var batch = await StartedBatch("결과사A");
        var start = DateTime.UtcNow.AddSeconds(-72);
        f.Fabric.Run = new("succeeded", start, start.AddSeconds(72), null, []);
        f.Bronze.Tables = [new("bronze_file_" + new string('a', 32), "상담내역.csv", 1000, ["consultation_id", "status"])];

        var res = await As("requester").GetAsync($"/api/batches/{batch}/bronze");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var r = JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("결과사A", r.GetProperty("company").GetString());
        Assert.Equal(1, r.GetProperty("fileCount").GetInt32());
        Assert.Equal(1000, r.GetProperty("originalRows").GetInt64());
        Assert.Equal(1, r.GetProperty("tableCount").GetInt32());
        Assert.Equal(0, r.GetProperty("errorCount").GetInt32());
        Assert.Equal("1분 12초", r.GetProperty("elapsed").GetString());
        var file = r.GetProperty("files")[0];
        Assert.Equal("상담내역.csv", file.GetProperty("fileName").GetString());
        Assert.Equal("CSV", file.GetProperty("format").GetString());
        Assert.Equal("1,000건", file.GetProperty("rowCountText").GetString());
        Assert.Equal(2, file.GetProperty("tables")[0].GetProperty("columns").GetArrayLength());
    }

    [Fact] public async Task 적재가_끝나기_전에는_404()
    {
        var batch = await StartedBatch("결과사B");
        f.Fabric.Run = new("running", DateTime.UtcNow, null, null, []);
        f.Bronze.Tables = [new("bronze_file_" + new string('b', 32), "a.csv", 5, ["x"])];
        Assert.Equal(HttpStatusCode.NotFound, (await As("requester").GetAsync($"/api/batches/{batch}/bronze")).StatusCode);
    }

    [Fact] public async Task 아직_테이블이_안_보이면_404()
    {
        var batch = await StartedBatch("결과사C");
        f.Fabric.Run = new("succeeded", DateTime.UtcNow, DateTime.UtcNow, null, []);
        f.Bronze.Tables = [];
        Assert.Equal(HttpStatusCode.NotFound, (await As("admin").GetAsync($"/api/batches/{batch}/bronze")).StatusCode);
    }

    [Fact] public async Task 읽기에_실패하면_502()
    {
        var batch = await StartedBatch("결과사D");
        f.Fabric.Run = new("succeeded", DateTime.UtcNow, DateTime.UtcNow, null, []);
        f.Bronze.Fail = true;
        try { Assert.Equal(HttpStatusCode.BadGateway, (await As("requester").GetAsync($"/api/batches/{batch}/bronze")).StatusCode); }
        finally { f.Bronze.Fail = false; }
    }
}
