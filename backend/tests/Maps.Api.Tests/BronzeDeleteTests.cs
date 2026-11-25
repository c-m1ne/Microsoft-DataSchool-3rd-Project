// 2026-11-25(수) [적재 후 프로파일링 전 종료 때 Landing과 Bronze 데이터를 함께 지우는 규칙]을 확인하려고 종료 후 데이터 삭제 시험 추가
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

public class BronzeDeleteTests : IClassFixture<BronzeDeleteTests.Factory>
{
    public class Factory : WebApplicationFactory<Program>
    {
        public FabricStartTests.FakeFabric Fabric { get; } = new();
        public HistoryTests.FakeStorage Storage { get; } = new() { IsConfigured = true };
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("bronze-delete"));
                s.AddSingleton<IFabricGateway>(Fabric);
                s.AddSingleton<IUploadUrlIssuer>(Storage);
            });
    }

    readonly Factory f;
    public BronzeDeleteTests(Factory f)
    {
        this.f = f;
        f.Fabric.BronzeDeletes.Clear();
        f.Fabric.BronzeDeleteRuns.Clear();
        f.Fabric.BronzeDeleteFail = false;
        f.Fabric.BronzeDeleteNotConfigured = false;
        f.Fabric.BronzeDeleteStatus = new("running", null, null, null, []);
        f.Storage.FailDelete = false;
    }

    HttpClient As(string role)
    {
        var c = f.CreateClient();
        c.DefaultRequestHeaders.Add("X-Dev-Role", role);
        return c;
    }

    static string Str(JsonElement e, string name) => e.GetProperty(name).GetString()!;
    void Run(string status) => f.Fabric.Run = new(status, DateTime.UtcNow.AddSeconds(-30), status == "running" ? null : DateTime.UtcNow, null, []);

    // 업로드 완료 · 적재 시작까지 한 건을 만든다. names 중 absent로 넘긴 파일은 저장소에 올라오지 않아 Fabric으로 보내지지 않는다
    async Task<(string Batch, string Company, List<string> Sent, List<string> NotSent)> Loaded(string company, string[] names, params string[] absent)
    {
        await As("admin").PostAsJsonAsync("/api/companies", new { name = company, industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] });
        var members = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        var companyId = Str(members.EnumerateArray().First(t => Str(t, "company") == company), "id");
        var batch = Str(JsonDocument.Parse(await (await As("requester").PostAsJsonAsync("/api/batches", new { companyId })).Content.ReadAsStringAsync()).RootElement, "id");
        var sas = await As("requester").PostAsJsonAsync($"/api/batches/{batch}/files/sas", names.Concat(absent).Select(n => new { name = n, size = 1 }));
        var issued = JsonDocument.Parse(await sas.Content.ReadAsStringAsync()).RootElement.EnumerateArray().ToList();
        var sent = new List<string>();
        var notSent = new List<string>();
        for (var i = 0; i < issued.Count; i++)
        {
            if (i < names.Length) { f.Storage.Present.Add(Str(issued[i], "blobPath")); sent.Add(Str(issued[i], "fileId")); }
            else notSent.Add(Str(issued[i], "fileId"));
        }
        await As("requester").PostAsync($"/api/batches/{batch}/upload/complete", null);
        Assert.Equal(HttpStatusCode.Accepted, (await As("admin").PostAsync($"/api/batches/{batch}/start", null)).StatusCode);
        return (batch, companyId, sent, notSent);
    }

    async Task<JsonElement> FinishDelete(string batch, HttpStatusCode expect = HttpStatusCode.OK)
    {
        var res = await As("admin").PostAsync($"/api/batches/{batch}/finish-delete", null);
        Assert.Equal(expect, res.StatusCode);
        return JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement;
    }

    async Task<JsonElement> Status(string batch) => JsonDocument.Parse(await As("admin").GetStringAsync($"/api/batches/{batch}/data-delete")).RootElement;

    async Task Db(Func<MapsDbContext, Task> action)
    {
        using var scope = f.Services.CreateScope();
        await action(scope.ServiceProvider.GetRequiredService<MapsDbContext>());
    }

    [Fact] public async Task 적재가_성공한_건은_Landing을_지운_뒤_Fabric에_보낸_파일마다_Bronze_삭제를_부른다()
    {
        var x = await Loaded("삭제사A", ["a.csv", "b.csv"], "late.csv");
        Run("succeeded");

        var body = await FinishDelete(x.Batch);

        Assert.Equal("bronze", Str(body, "mode"));
        Assert.Equal("running", Str(body, "state"));
        Assert.Equal(2, body.GetProperty("bronze").GetProperty("total").GetInt32());
        Assert.EndsWith($"/batch_id={x.Batch}", f.Storage.Deleted.Last());
        // 값은 적재 때 넘긴 그대로(소문자 하이픈 UUID)이고, 적재 때 보내지 않은 파일은 부르지 않는다
        Assert.Equal(x.Sent.OrderBy(v => v, StringComparer.Ordinal), f.Fabric.BronzeDeletes.Select(d => d.FileId).OrderBy(v => v, StringComparer.Ordinal));
        Assert.DoesNotContain(f.Fabric.BronzeDeletes, d => x.NotSent.Contains(d.FileId));
        Assert.All(f.Fabric.BronzeDeletes, d => { Assert.Equal(x.Batch, d.BatchId); Assert.Equal(x.Company, d.CustomerId); });

        var history = JsonDocument.Parse(await As("admin").GetStringAsync($"/api/batches/{x.Batch}/history")).RootElement.EnumerateArray();
        Assert.Contains(history, h => Str(h, "action") == "종료 후 데이터 삭제");
        var queue = JsonDocument.Parse(await As("admin").GetStringAsync("/api/batches/queue")).RootElement;
        Assert.DoesNotContain(queue.GetProperty("submitted").EnumerateArray(), q => Str(q, "id") == x.Batch);
        Assert.Equal(HttpStatusCode.NotFound, (await As("admin").GetAsync($"/api/batches/{x.Batch}/bronze")).StatusCode);
    }

    [Fact] public async Task 삭제_실행이_모두_Completed면_끝나고_실패한_파일만_다시_부른다()
    {
        var x = await Loaded("삭제사B", ["a.csv", "b.csv"]);
        Run("succeeded");
        await FinishDelete(x.Batch);
        Assert.Equal(2, f.Fabric.BronzeDeletes.Count);

        // 진행 중에 다시 눌러도 같은 파일을 두 번 부르지 않는다
        await FinishDelete(x.Batch);
        Assert.Equal(2, f.Fabric.BronzeDeletes.Count);

        f.Fabric.BronzeDeleteRuns["del-run-1"] = new("succeeded", null, null, null, []);
        f.Fabric.BronzeDeleteRuns["del-run-2"] = new("failed", null, null, "{\"message\":\"권한\"}", []);
        var mid = await Status(x.Batch);
        Assert.Equal("failed", Str(mid, "state"));
        Assert.Equal(1, mid.GetProperty("bronze").GetProperty("succeeded").GetInt32());
        Assert.Equal(1, mid.GetProperty("bronze").GetProperty("failed").GetInt32());
        // Fabric 오류 원문은 화면으로 내보내지 않는다
        Assert.DoesNotContain("권한", mid.GetRawText());

        var failedFile = f.Fabric.BronzeDeletes[1].FileId;
        var retry = await FinishDelete(x.Batch);
        Assert.Equal(3, f.Fabric.BronzeDeletes.Count);
        Assert.Equal(failedFile, f.Fabric.BronzeDeletes[2].FileId);
        Assert.Equal("running", Str(retry, "state"));

        f.Fabric.BronzeDeleteRuns["del-run-3"] = new("succeeded", null, null, null, []);
        Assert.Equal("done", Str(await Status(x.Batch), "state"));
    }

    [Fact] public async Task 실행되지_않은_삭제는_실패로_두어_다시_부를_수_있다()
    {
        var x = await Loaded("삭제사C", ["a.csv"]);
        Run("succeeded");
        await FinishDelete(x.Batch);
        f.Fabric.BronzeDeleteRuns["del-run-1"] = new("unknown", null, null, null, []);
        Assert.Equal("failed", Str(await Status(x.Batch), "state"));
        await FinishDelete(x.Batch);
        Assert.Equal(2, f.Fabric.BronzeDeletes.Count);
    }

    [Fact] public async Task 적재가_실패한_건은_Landing만_지우고_Fabric_삭제는_부르지_않는다()
    {
        var x = await Loaded("삭제사D", ["a.csv"]);
        Run("failed");

        var body = await FinishDelete(x.Batch);

        Assert.Equal("landing_only_load_failed", Str(body, "mode"));
        Assert.Equal("done", Str(body, "state"));
        Assert.Empty(f.Fabric.BronzeDeletes);
        Assert.EndsWith($"/batch_id={x.Batch}", f.Storage.Deleted.Last());
        var history = JsonDocument.Parse(await As("admin").GetStringAsync($"/api/batches/{x.Batch}/history")).RootElement.EnumerateArray();
        Assert.Contains(history, h => Str(h, "action") == "종료 후 데이터 삭제" && h.GetProperty("note").GetString()!.Contains("적재가 실패"));
    }

    [Fact] public async Task Fabric_설정이_없으면_Landing만_지우고_그_사실을_알린다()
    {
        var x = await Loaded("삭제사E", ["a.csv"]);
        await Db(async db => { var b = await db.Batches.FirstAsync(v => v.Id == Guid.Parse(x.Batch)); b.FabricRunId = null; await db.SaveChangesAsync(); });
        var body = await FinishDelete(x.Batch);
        Assert.Equal("landing_only_not_configured", Str(body, "mode"));
        Assert.Empty(f.Fabric.BronzeDeletes);

        // 적재는 성공했는데 삭제 파이프라인 설정만 없는 경우도 지우지 못했다고 알린다
        var y = await Loaded("삭제사F", ["a.csv"]);
        Run("succeeded");
        f.Fabric.BronzeDeleteNotConfigured = true;
        var body2 = await FinishDelete(y.Batch);
        Assert.Equal("landing_only_not_configured", Str(body2, "mode"));
        Assert.Empty(f.Fabric.BronzeDeletes);
    }

    [Fact] public async Task Landing_삭제가_실패하면_Fabric은_부르지_않고_다시_누르면_이어서_한다()
    {
        var x = await Loaded("삭제사G", ["a.csv"]);
        Run("succeeded");
        f.Storage.FailDelete = true;
        var first = await FinishDelete(x.Batch);
        Assert.Equal("failed", Str(first, "state"));
        Assert.Equal("failed", Str(first, "landing"));
        Assert.Empty(f.Fabric.BronzeDeletes);

        f.Storage.FailDelete = false;
        var second = await FinishDelete(x.Batch);
        Assert.Equal("running", Str(second, "state"));
        Assert.Single(f.Fabric.BronzeDeletes);
    }

    [Fact] public async Task 삭제_시작이_실패한_파일은_실패로_두고_다음_파일은_계속한다()
    {
        var x = await Loaded("삭제사H", ["a.csv", "b.csv"]);
        Run("succeeded");
        f.Fabric.BronzeDeleteFail = true;
        var body = await FinishDelete(x.Batch);
        Assert.Equal("failed", Str(body, "state"));
        Assert.Equal(2, body.GetProperty("bronze").GetProperty("failed").GetInt32());
        f.Fabric.BronzeDeleteFail = false;
        Assert.Equal("running", Str(await FinishDelete(x.Batch), "state"));
        Assert.Equal(2, f.Fabric.BronzeDeletes.Count);
    }

    [Fact] public async Task 적재_중_적재_전_프로파일링_뒤에는_종료_후_데이터_삭제를_할_수_없다()
    {
        var running = await Loaded("삭제사I", ["a.csv"]);
        Run("running");
        Assert.Equal("LOADING", Str(await FinishDelete(running.Batch, HttpStatusCode.Conflict), "code"));
        Assert.Empty(f.Fabric.BronzeDeletes);
        Assert.DoesNotContain(f.Storage.Deleted, d => d.EndsWith($"/batch_id={running.Batch}"));

        await As("admin").PostAsJsonAsync("/api/companies", new { name = "삭제사J", industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] });
        var members = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        var companyId = Str(members.EnumerateArray().First(t => Str(t, "company") == "삭제사J"), "id");
        var notLoaded = Str(JsonDocument.Parse(await (await As("requester").PostAsJsonAsync("/api/batches", new { companyId })).Content.ReadAsStringAsync()).RootElement, "id");
        Assert.Equal("NOT_LOADED", Str(await FinishDelete(notLoaded, HttpStatusCode.Conflict), "code"));

        var profiled = await Loaded("삭제사K", ["a.csv"]);
        Run("succeeded");
        await Db(async db => { var b = await db.Batches.FirstAsync(v => v.Id == Guid.Parse(profiled.Batch)); b.ProfilingRunId = "p-run"; await db.SaveChangesAsync(); });
        Assert.Equal("PROFILING_STARTED", Str(await FinishDelete(profiled.Batch, HttpStatusCode.Conflict), "code"));
        Assert.Empty(f.Fabric.BronzeDeletes);
    }

    [Fact] public async Task 이미_종료한_건과_권한_없는_역할은_거부한다()
    {
        var x = await Loaded("삭제사L", ["a.csv"]);
        Run("succeeded");
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester").PostAsync($"/api/batches/{x.Batch}/finish-delete", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await As("viewer").PostAsync($"/api/batches/{x.Batch}/finish-delete", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await As("admin").GetAsync($"/api/batches/{x.Batch}/data-delete")).StatusCode);

        await FinishDelete(x.Batch);
        Assert.Equal(HttpStatusCode.OK, (await As("viewer").GetAsync($"/api/batches/{x.Batch}/data-delete")).StatusCode);

        // 일반 종료나 반려로 끝낸 건은 데이터 삭제를 새로 시작하지 않는다
        var y = await Loaded("삭제사M", ["a.csv"]);
        Run("succeeded");
        await As("admin").PostAsync($"/api/batches/{y.Batch}/bronze/confirm", null);
        await As("admin").PostAsync($"/api/batches/{y.Batch}/finish", null);
        Assert.Equal(HttpStatusCode.Conflict, (await As("admin").PostAsync($"/api/batches/{y.Batch}/finish-delete", null)).StatusCode);
    }

    // 2026-11-25(수) [삭제 결과 창을 닫아도 진행 현황 목록에서 다시 볼 수 있게] 삭제가 끝나지 않은 건을 목록(deleting)에 주는지 확인하는 시험 추가
    [Fact] public async Task 삭제가_끝나지_않은_건은_목록의_deleting에_나오고_끝나면_빠진다()
    {
        var x = await Loaded("삭제사N", ["a.csv", "b.csv"], "late.csv");
        Run("succeeded");
        await FinishDelete(x.Batch);

        async Task<JsonElement?> Row(string role = "admin")
        {
            var q = JsonDocument.Parse(await As(role).GetStringAsync("/api/batches/queue")).RootElement.GetProperty("deleting").EnumerateArray().ToList();
            return q.Count(r => Str(r, "id") == x.Batch) == 0 ? null : q.First(r => Str(r, "id") == x.Batch);
        }

        var running = await Row();
        Assert.NotNull(running);
        Assert.Equal("running", Str(running!.Value, "deleteState"));
        Assert.Equal("삭제사N", Str(running.Value, "company"));
        // 적재 때 보내지 않은 파일은 지울 대상이 아니라서 세지 않는다
        Assert.Equal(2, running.Value.GetProperty("fileCount").GetInt32());
        Assert.DoesNotContain("late.csv", running.Value.GetRawText());
        Assert.NotNull(await Row("viewer"));

        f.Fabric.BronzeDeleteRuns["del-run-1"] = new("succeeded", null, null, null, []);
        f.Fabric.BronzeDeleteRuns["del-run-2"] = new("failed", null, null, "{\"message\":\"권한\"}", []);
        var failed = await Row();
        Assert.Equal("failed", Str(failed!.Value, "deleteState"));
        Assert.DoesNotContain("권한", failed.Value.GetRawText());

        await FinishDelete(x.Batch);
        f.Fabric.BronzeDeleteRuns["del-run-3"] = new("succeeded", null, null, null, []);
        Assert.Null(await Row());
    }

    [Fact] public async Task 일반_종료나_Landing만_지운_건은_deleting에_나오지_않는다()
    {
        var x = await Loaded("삭제사O", ["a.csv"]);
        Run("failed");
        await FinishDelete(x.Batch);
        var q = JsonDocument.Parse(await As("admin").GetStringAsync("/api/batches/queue")).RootElement.GetProperty("deleting").EnumerateArray();
        Assert.DoesNotContain(q, r => Str(r, "id") == x.Batch);
    }
}
