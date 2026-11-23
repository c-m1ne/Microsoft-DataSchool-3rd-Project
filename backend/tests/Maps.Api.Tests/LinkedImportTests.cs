// 2026-11-24(화) [팀장님 지시: 시스템 연동 회원사는 파이프라인으로 데이터를 가져오게 해서] 회원사 유형 저장과 연동 데이터 가져오기 흐름 시험 추가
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

public class LinkedImportTests : IClassFixture<LinkedImportTests.Factory>
{
    public class Factory : WebApplicationFactory<Program>
    {
        public FabricStartTests.FakeFabric Fabric { get; } = new();
        public HistoryTests.FakeStorage Storage { get; } = new() { IsConfigured = true };
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("linked-import"));
                s.AddSingleton<IFabricGateway>(Fabric);
                s.AddSingleton<IUploadUrlIssuer>(Storage);
            });
    }

    readonly Factory f;
    public LinkedImportTests(Factory f)
    {
        this.f = f;
        f.Fabric.LinkedError = null;
        f.Fabric.LinkedFail = false;
        f.Fabric.LinkedNotConfigured = false;
        f.Fabric.LinkedStatus = new("running", null, null, null, []);
    }

    HttpClient As(string role)
    {
        var c = f.CreateClient();
        c.DefaultRequestHeaders.Add("X-Dev-Role", role);
        return c;
    }

    async Task<(HttpStatusCode Status, JsonElement Body)> Save(string name, bool? linked, string? pipeline)
    {
        var res = await As("admin").PostAsJsonAsync("/api/companies", new
        {
            name, industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0],
            systemLinked = linked, pipelineName = pipeline,
        });
        return (res.StatusCode, JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement.Clone());
    }

    async Task<string> LinkedCompany(string name, string pipeline = "PL_SF_COMMON_INGEST")
    {
        var (status, body) = await Save(name, true, pipeline);
        Assert.Equal(HttpStatusCode.Created, status);
        return body.GetProperty("id").GetString()!;
    }

    async Task<(HttpStatusCode Status, JsonElement Body)> Import(string companyId)
    {
        var res = await As("admin").PostAsJsonAsync("/api/batches/import", new { companyId });
        var text = await res.Content.ReadAsStringAsync();
        return (res.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone());
    }

    async Task<JsonElement> RunStatus(string batchId) =>
        JsonDocument.Parse(await As("admin").GetStringAsync($"/api/batches/{batchId}/import/run")).RootElement.Clone();

    [Fact]
    public async Task 시스템_연동은_파이프라인_이름이_있어야_저장돼요()
    {
        var (status, body) = await Save("연동필수", true, "  ");
        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.True(body.GetProperty("errors").TryGetProperty("pipelineName", out _));
    }

    [Fact]
    public async Task 일반_회원사로_바꾸면_파이프라인_이름이_지워져요()
    {
        var id = await LinkedCompany("유형전환");
        var view = JsonDocument.Parse(await As("admin").GetStringAsync($"/api/companies/{id}")).RootElement;
        Assert.True(view.GetProperty("systemLinked").GetBoolean());
        Assert.Equal("PL_SF_COMMON_INGEST", view.GetProperty("pipelineName").GetString());

        var res = await As("admin").PutAsJsonAsync($"/api/companies/{id}", new
        {
            name = "유형전환", industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0],
            systemLinked = false, pipelineName = "남으면안돼요",
        });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var after = JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement;
        Assert.False(after.GetProperty("systemLinked").GetBoolean());
        Assert.Equal(JsonValueKind.Null, after.GetProperty("pipelineName").ValueKind);
    }

    [Fact]
    public async Task 연동_회원사가_아니면_가져오기를_시작할_수_없어요()
    {
        var (_, body) = await Save("일반회원사", false, null);
        var (status, res) = await Import(body.GetProperty("id").GetString()!);
        Assert.Equal(HttpStatusCode.Conflict, status);
        Assert.Equal("NOT_SYSTEM_LINKED", res.GetProperty("code").GetString());
    }

    [Fact]
    public async Task 요청사는_가져오기를_시작할_수_없어요()
    {
        var id = await LinkedCompany("요청사차단");
        var res = await As("requester").PostAsJsonAsync("/api/batches/import", new { companyId = id });
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
    }

    [Fact]
    public async Task 가져오기를_시작하면_이름으로_실행하고_가져오는_중으로_보여요()
    {
        var id = await LinkedCompany("가져오기시작", "PL_SF_COMMON_INGEST");
        var (status, body) = await Import(id);
        Assert.Equal(HttpStatusCode.Accepted, status);
        Assert.Equal("PL_SF_COMMON_INGEST", f.Fabric.LastLinkedName);
        var batchId = body.GetProperty("id").GetString()!;
        var sent = f.Fabric.LastLinkedRequest!;
        Assert.Equal(batchId, sent.BatchId);
        Assert.Equal(id, sent.CustomerId);
        Assert.Equal("가져오기시작", sent.CustomerName);
        Assert.Matches(@"^\d{4}-\d{2}-\d{2}$", sent.IngestDate);

        var queue = JsonDocument.Parse(await As("admin").GetStringAsync("/api/batches/queue")).RootElement;
        var row = queue.GetProperty("notSubmitted").EnumerateArray().First(x => x.GetProperty("id").GetString() == batchId);
        Assert.Equal("importing", row.GetProperty("stage").GetString());
        Assert.False(row.GetProperty("canReject").GetBoolean());
        Assert.Contains(queue.GetProperty("linked").EnumerateArray(), x => x.GetProperty("companyId").GetString() == id);
    }

    [Fact]
    public async Task 실행_중에_다시_누르면_이미_가져오는_중이라고_알려요()
    {
        var id = await LinkedCompany("중복실행");
        await Import(id);
        var starts = f.Fabric.LinkedStarts;
        var (status, body) = await Import(id);
        Assert.Equal(HttpStatusCode.Conflict, status);
        Assert.Equal("IMPORT_RUNNING", body.GetProperty("code").GetString());
        Assert.Equal(starts, f.Fabric.LinkedStarts);
    }

    // 2026-11-24(화) [실패 상태에서 다시 눌러야 하는데 실행 중으로 바꿔 놓아 409가 났던 시험을 바로잡으려고] 다시 시작할 때까지 상태를 실패로 둔다
    [Fact]
    public async Task 실패한_뒤에는_같은_제출로_다시_시작해요()
    {
        var id = await LinkedCompany("실패재시작");
        var (_, first) = await Import(id);
        var batchId = first.GetProperty("id").GetString()!;
        f.Fabric.LinkedStatus = new("failed", null, null, "reason", []);
        Assert.Equal("failed", (await RunStatus(batchId)).GetProperty("status").GetString());

        var starts = f.Fabric.LinkedStarts;
        var (status, again) = await Import(id);
        Assert.Equal(HttpStatusCode.Accepted, status);
        Assert.Equal(batchId, again.GetProperty("id").GetString());
        Assert.Equal(starts + 1, f.Fabric.LinkedStarts);
    }

    [Fact]
    public async Task 성공하면_배치_폴더의_CSV를_등록하고_업로드_완료로_표시해요()
    {
        var id = await LinkedCompany("가져오기성공");
        var (_, started) = await Import(id);
        var batchId = started.GetProperty("id").GetString()!;
        Assert.Equal("running", (await RunStatus(batchId)).GetProperty("status").GetString());

        f.Fabric.LinkedStatus = new("succeeded", null, null, null, []);
        var none = await RunStatus(batchId);
        Assert.Equal("failed", none.GetProperty("status").GetString());
        Assert.Equal("NO_LANDED_FILES", none.GetProperty("code").GetString());

        var date = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(9)).ToString("yyyy-MM-dd");
        var dir = $"_landing/ingest_date={date}/batch_id={batchId}/customer_id={id}/customer_name=가져오기성공";
        f.Storage.Present.Add($"{dir}/Account.csv");
        f.Storage.Present.Add($"{dir}/Contact.csv");
        f.Storage.Present.Add($"{dir}/readme.txt");

        var done = await RunStatus(batchId);
        Assert.Equal("succeeded", done.GetProperty("status").GetString());
        Assert.True(done.GetProperty("registered").GetBoolean());
        Assert.Equal(2, done.GetProperty("fileCount").GetInt32());

        var again = await RunStatus(batchId);
        Assert.True(again.GetProperty("registered").GetBoolean());
        Assert.Equal(2, again.GetProperty("fileCount").GetInt32());

        var start = await As("admin").PostAsync($"/api/batches/{batchId}/start", null);
        Assert.Equal(HttpStatusCode.Accepted, start.StatusCode);
        Assert.Contains(f.Fabric.Last!.Files!, x => x.FileName == "Account.csv");
    }

    [Fact]
    public async Task 파이프라인을_찾지_못하면_알려요()
    {
        var id = await LinkedCompany("이름없음");
        f.Fabric.LinkedError = "NOT_FOUND";
        var (status, body) = await Import(id);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, status);
        Assert.Equal("PIPELINE_NOT_FOUND", body.GetProperty("code").GetString());

        f.Fabric.LinkedError = "AMBIGUOUS";
        var (status2, body2) = await Import(id);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, status2);
        Assert.Equal("PIPELINE_AMBIGUOUS", body2.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Fabric_설정이_없거나_호출이_실패하면_제출을_만들지_않아요()
    {
        var id = await LinkedCompany("호출실패");
        f.Fabric.LinkedNotConfigured = true;
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await Import(id)).Status);

        f.Fabric.LinkedNotConfigured = false;
        f.Fabric.LinkedFail = true;
        Assert.Equal(HttpStatusCode.BadGateway, (await Import(id)).Status);

        var queue = JsonDocument.Parse(await As("admin").GetStringAsync("/api/batches/queue")).RootElement;
        Assert.DoesNotContain(queue.GetProperty("notSubmitted").EnumerateArray(), x => x.GetProperty("company").GetString() == "호출실패");
    }

    [Fact]
    public async Task 가져오는_중에는_반려할_수_없어요()
    {
        var id = await LinkedCompany("반려차단");
        var (_, started) = await Import(id);
        var batchId = started.GetProperty("id").GetString()!;
        var res = await As("admin").PostAsJsonAsync($"/api/batches/{batchId}/reject", new { reason = "시험" });
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
    }
}
