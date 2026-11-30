// 2026-11-19(목) [파일이 올라가지 않은 채 제출해 Bronze_Load가 실패한 일]을 막으려고 제출 시작 전 업로드 파일 확인 시험 추가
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

public class StartUploadedFilesTests : IClassFixture<StartUploadedFilesTests.Factory>
{
    public class Factory : WebApplicationFactory<Program>
    {
        public FabricStartTests.FakeFabric Fabric { get; } = new();
        public HistoryTests.FakeStorage Storage { get; } = new() { IsConfigured = true };
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("start-uploaded-files"));
                s.AddSingleton<IFabricGateway>(Fabric);
                s.AddSingleton<IUploadUrlIssuer>(Storage);
            });
    }

    readonly Factory f;
    public StartUploadedFilesTests(Factory f) => this.f = f;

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

    async Task<string> NewBatch(string name)
    {
        await As("admin").PostAsJsonAsync("/api/companies", new { name, industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] });
        var members = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        var companyId = members.EnumerateArray().First(t => t.GetProperty("company").GetString() == name).GetProperty("id").GetString()!;
        var created = await As("requester").PostAsJsonAsync("/api/batches", new { companyId });
        return JsonDocument.Parse(await created.Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetString()!;
    }

    async Task<List<string>> IssueSas(string batch, params string[] names)
    {
        var sas = await As("requester").PostAsJsonAsync($"/api/batches/{batch}/files/sas", names.Select(n => new { name = n, size = 1 }));
        return JsonDocument.Parse(await sas.Content.ReadAsStringAsync()).RootElement.EnumerateArray().Select(e => e.GetProperty("blobPath").GetString()!).ToList();
    }

    [Fact] public async Task 파일이_하나도_올라가지_않았으면_업로드를_마칠_수_없다()
    {
        var batch = await NewBatch("파일확인A");
        await IssueSas(batch, "a.csv");

        var res = await As("requester").PostAsync($"/api/batches/{batch}/upload/complete", null);

        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
        var body = JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("NO_UPLOADED_FILES", body.GetProperty("code").GetString());
        Assert.Equal("업로드된 파일이 없어요. 파일을 업로드한 뒤 다시 눌러 주세요.", body.GetProperty("message").GetString());
        Assert.NotEqual(batch, f.Fabric.Last?.BatchId);
    }

    [Fact] public async Task 업로드_주소도_받지_않은_제출은_시작하지_않는다()
    {
        var batch = await NewBatch("파일확인B");
        var res = await As("requester").PostAsync($"/api/batches/{batch}/upload/complete", null);
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
    }

    [Fact] public async Task 한_파일이라도_올라갔으면_제출을_시작한다()
    {
        var batch = await NewBatch("파일확인C");
        var paths = await IssueSas(batch, "a.csv", "b.csv");
        f.Storage.Present.Add(paths[0]);

        Assert.Equal(HttpStatusCode.Accepted, (await Start(batch)).StatusCode);
    }

    // 2026-11-20(금) [Bronze가 웹이 발급한 file_id를 그대로 저장하게 되어] 적재 시작이 저장소에 올라온 파일만 file_id · file_name으로 넘기는지 시험 추가
    [Fact] public async Task 적재_시작은_올라온_파일만_발급한_file_id와_파일명으로_넘긴다()
    {
        var batch = await NewBatch("파일확인F");
        var paths = await IssueSas(batch, "a.csv", "b.csv");
        f.Storage.Present.Add(paths[0]);

        Assert.Equal(HttpStatusCode.Accepted, (await Start(batch)).StatusCode);

        var sent = f.Fabric.Last!.Files!;
        var item = Assert.Single(sent);
        Assert.Equal("a.csv", item.FileName);
        Assert.Matches(@"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", item.FileId);
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<Maps.Api.Data.MapsDbContext>();
        Assert.Equal(item.FileId, db.BatchFiles.Single(x => x.BatchId == Guid.Parse(batch) && x.Name == "a.csv").Id.ToString("D"));
        Assert.Equal("[{\"file_id\":\"" + item.FileId + "\",\"file_name\":\"a.csv\"}]", JsonSerializer.Serialize(sent));
    }

    [Fact] public async Task 저장소를_확인하지_못하면_502로_멈춘다()
    {
        var batch = await NewBatch("파일확인D");
        await IssueSas(batch, "a.csv");
        f.Storage.FailList = true;
        try { Assert.Equal(HttpStatusCode.BadGateway, (await As("requester").PostAsync($"/api/batches/{batch}/upload/complete", null)).StatusCode); }
        finally { f.Storage.FailList = false; }
    }

    // 2026-11-30(월) [목록에는 있는데 gen2에는 없는 건이 있어서] 선택창 목록이 적재 시작 전 건의 저장소 파일 유무를 알려 주는지 시험 추가
    async Task<JsonElement> QueueRow(string batch) =>
        JsonDocument.Parse(await As("admin").GetStringAsync("/api/batches/queue")).RootElement.GetProperty("submitted").EnumerateArray().First(x => x.GetProperty("id").GetString() == batch).Clone();

    [Fact] public async Task 목록은_저장소에_파일이_남아_있으면_없음_표시를_하지_않는다()
    {
        var batch = await NewBatch("파일확인G");
        var paths = await IssueSas(batch, "a.csv");
        f.Storage.Present.Add(paths[0]);
        await As("requester").PostAsync($"/api/batches/{batch}/upload/complete", null);

        var row = await QueueRow(batch);
        Assert.Equal("uploaded", row.GetProperty("stage").GetString());
        Assert.False(row.GetProperty("storageMissing").GetBoolean());
    }

    [Fact] public async Task 목록은_저장소에서_파일이_사라진_건에_없음_표시를_한다()
    {
        var batch = await NewBatch("파일확인H");
        var paths = await IssueSas(batch, "a.csv");
        f.Storage.Present.Add(paths[0]);
        await As("requester").PostAsync($"/api/batches/{batch}/upload/complete", null);
        f.Storage.Present.Remove(paths[0]);

        Assert.True((await QueueRow(batch)).GetProperty("storageMissing").GetBoolean());
    }

    [Fact] public async Task 목록은_저장소를_읽지_못하면_모름으로_둔다()
    {
        var batch = await NewBatch("파일확인I");
        var paths = await IssueSas(batch, "a.csv");
        f.Storage.Present.Add(paths[0]);
        await As("requester").PostAsync($"/api/batches/{batch}/upload/complete", null);
        f.Storage.FailList = true;
        try { Assert.Equal(JsonValueKind.Null, (await QueueRow(batch)).GetProperty("storageMissing").ValueKind); }
        finally { f.Storage.FailList = false; }
    }
}
