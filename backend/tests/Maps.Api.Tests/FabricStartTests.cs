// 2026-11-16(월) [적재 시작이 Fabric 파이프라인 실행과 상태 조회로 이어지는지 확인]하려고 Fabric 게이트웨이를 흉내 내는 테스트 추가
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

public class FabricStartTests : IClassFixture<FabricStartTests.Factory>
{
    public class FakeFabric : IFabricGateway
    {
        public PipelineStartRequest? Last { get; private set; }
        public bool Fail { get; set; }
        public FabricRunInfo Run { get; set; } = new("running", null, null, null, []);
        public Task<string?> StartPipelineAsync(PipelineStartRequest request, CancellationToken ct)
        {
            if (Fail) throw new HttpRequestException("boom");
            Last = request;
            return Task.FromResult<string?>("11111111-2222-3333-4444-555555555555");
        }
        public Task<FabricRunInfo?> GetRunAsync(string fabricRunId, CancellationToken ct) => Task.FromResult<FabricRunInfo?>(Run);
        // 2026-11-19(목) [적재와 프로파일링 · DQ를 두 파이프라인으로 나눠서] 두 번째 파이프라인 시작 · 상태 흉내 추가
        public PipelineStartRequest? LastProfiling { get; private set; }
        public IReadOnlyList<string>? LastFileIds { get; private set; }
        public bool ProfilingFail { get; set; }
        public int ProfilingStarts { get; private set; }
        public FabricRunInfo ProfilingRun { get; set; } = new("running", null, null, null, []);
        public Task<string?> StartProfilingAsync(PipelineStartRequest request, IReadOnlyList<string> fileIds, CancellationToken ct)
        {
            if (ProfilingFail) throw new HttpRequestException("boom");
            LastProfiling = request; LastFileIds = fileIds; ProfilingStarts++;
            return Task.FromResult<string?>($"aaaaaaaa-bbbb-cccc-dddd-{ProfilingStarts:000000000000}");
        }
        public Task<FabricRunInfo?> GetProfilingRunAsync(string runId, CancellationToken ct) => Task.FromResult<FabricRunInfo?>(ProfilingRun);
        // 2026-11-20(금) [승인한 파일만 Silver에 반영하려고] Silver 적재 파이프라인 시작 · 상태 흉내 추가 (n번째로 시작한 실행의 상태를 SilverStatus[n]으로 정한다. 없으면 running)
        public string? LastSilverBatch { get; private set; }
        public IReadOnlyList<string>? LastSilverFileIds { get; private set; }
        public bool SilverFail { get; set; }
        public bool SilverNotConfigured { get; set; }
        public int SilverStarts { get; private set; }
        public Dictionary<int, string> SilverStatus { get; } = new();
        public Task<string?> StartSilverLoadAsync(string batchId, IReadOnlyList<string> fileIds, CancellationToken ct)
        {
            if (SilverFail) throw new HttpRequestException("boom");
            if (SilverNotConfigured) return Task.FromResult<string?>(null);
            LastSilverBatch = batchId; LastSilverFileIds = fileIds; SilverStarts++;
            return Task.FromResult<string?>($"silver-run-{SilverStarts}");
        }
        public Task<FabricRunInfo?> GetSilverRunAsync(string runId, CancellationToken ct) =>
            Task.FromResult<FabricRunInfo?>(new(SilverStatus.GetValueOrDefault(int.Parse(runId["silver-run-".Length..]), "running"), null, null, null, []));
        // 2026-11-24(화) [시스템 연동 회원사의 가져오기 실행을 확인하려고] 이름으로 실행하는 파이프라인 시작 · 상태 흉내 추가 (LinkedError는 NOT_FOUND · AMBIGUOUS로 정하면 해당 오류를 던진다)
        public string? LastLinkedName { get; private set; }
        public PipelineStartRequest? LastLinkedRequest { get; private set; }
        public int LinkedStarts { get; private set; }
        public string? LinkedError { get; set; }
        public bool LinkedFail { get; set; }
        public bool LinkedNotConfigured { get; set; }
        public FabricRunInfo LinkedStatus { get; set; } = new("running", null, null, null, []);
        public Task<LinkedRun?> StartLinkedAsync(string pipelineName, PipelineStartRequest request, CancellationToken ct)
        {
            if (LinkedNotConfigured) return Task.FromResult<LinkedRun?>(null);
            if (LinkedError is { } code) throw new LinkedPipelineException(code, code);
            if (LinkedFail) throw new HttpRequestException("boom");
            LastLinkedName = pipelineName; LastLinkedRequest = request; LinkedStarts++;
            return Task.FromResult<LinkedRun?>(new LinkedRun("99999999-0000-0000-0000-000000000001", $"aaaaaaaa-0000-0000-0000-{LinkedStarts:000000000000}"));
        }
        public Task<FabricRunInfo?> GetLinkedRunAsync(string pipelineId, string runId, CancellationToken ct) => Task.FromResult<FabricRunInfo?>(LinkedStatus);
        // 2026-11-25(수) [종료 후 데이터 삭제가 파일마다 Bronze 삭제 파이프라인을 부르는지 확인하려고] 삭제 시작 · 상태 흉내 추가 (실행 ID별 상태는 BronzeDeleteRuns로 정하고, 없으면 BronzeDeleteStatus)
        public List<(string FileId, string BatchId, string CustomerId)> BronzeDeletes { get; } = new();
        public bool BronzeDeleteFail { get; set; }
        public bool BronzeDeleteNotConfigured { get; set; }
        public FabricRunInfo BronzeDeleteStatus { get; set; } = new("running", null, null, null, []);
        public Dictionary<string, FabricRunInfo> BronzeDeleteRuns { get; } = new();
        public Task<string?> StartBronzeDeleteAsync(string fileId, string batchId, string customerId, CancellationToken ct)
        {
            if (BronzeDeleteNotConfigured) return Task.FromResult<string?>(null);
            if (BronzeDeleteFail) throw new HttpRequestException("boom");
            BronzeDeletes.Add((fileId, batchId, customerId));
            return Task.FromResult<string?>($"del-run-{BronzeDeletes.Count}");
        }
        public Task<FabricRunInfo?> GetBronzeDeleteRunAsync(string runId, CancellationToken ct) =>
            Task.FromResult<FabricRunInfo?>(BronzeDeleteRuns.TryGetValue(runId, out var r) ? r : BronzeDeleteStatus);
    }

    public class Factory : WebApplicationFactory<Program>
    {
        public FakeFabric Fabric { get; } = new();
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("fabric"));
                s.AddSingleton<IFabricGateway>(Fabric);
            });
    }

    readonly Factory f;
    public FabricStartTests(Factory f) => this.f = f;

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

    async Task<(string Batch, string Company)> MakeBatch(string name)
    {
        await As("admin").PostAsJsonAsync("/api/companies", new { name, industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] });
        var members = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        var companyId = members.EnumerateArray().First(t => t.GetProperty("company").GetString() == name).GetProperty("id").GetString()!;
        var created = await As("requester").PostAsJsonAsync("/api/batches", new { companyId });
        return (JsonDocument.Parse(await created.Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetString()!, companyId);
    }

    [Fact] public async Task 적재_시작은_경로와_같은_값을_넘기고_실행_ID를_저장한다()
    {
        var (batch, company) = await MakeBatch("패브릭사A");
        var res = await Start(batch);
        Assert.Equal(HttpStatusCode.Accepted, res.StatusCode);
        Assert.Equal("11111111-2222-3333-4444-555555555555", JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement.GetProperty("fabricRunId").GetString());

        var sent = f.Fabric.Last!;
        Assert.Equal(batch, sent.BatchId);
        Assert.Equal(company, sent.CustomerId);
        Assert.Equal("패브릭사A", sent.CustomerName);
        Assert.Matches(@"^\d{4}-\d{2}-\d{2}$", sent.IngestDate);

        f.Fabric.Run = new("succeeded", DateTime.UtcNow, DateTime.UtcNow, null, [new("Bronze_Load", "succeeded")]);
        var run = JsonDocument.Parse(await As("requester").GetStringAsync($"/api/batches/{batch}/run")).RootElement;
        Assert.Equal("succeeded", run.GetProperty("status").GetString());
        Assert.Equal("Bronze_Load", run.GetProperty("steps")[0].GetProperty("name").GetString());
    }

    [Fact] public async Task 시작이_실패하면_시작하지_않은_상태로_두고_다시_시작할_수_있다()
    {
        var (batch, _) = await MakeBatch("패브릭사B");
        f.Fabric.Fail = true;
        Assert.Equal(HttpStatusCode.BadGateway, (await Start(batch)).StatusCode);
        var run = JsonDocument.Parse(await As("requester").GetStringAsync($"/api/batches/{batch}/run")).RootElement;
        Assert.Equal("notStarted", run.GetProperty("status").GetString());

        f.Fabric.Fail = false;
        Assert.Equal(HttpStatusCode.Accepted, (await Start(batch)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Start(batch)).StatusCode);
    }

    [Fact] public async Task 실패한_실행은_원문_없이_안내_문구만_준다()
    {
        var (batch, _) = await MakeBatch("패브릭사C");
        await Start(batch);
        f.Fabric.Run = new("failed", DateTime.UtcNow, DateTime.UtcNow, "{\"message\":\"홍길동 행에서 오류\"}", []);
        var text = await As("requester").GetStringAsync($"/api/batches/{batch}/run");
        Assert.DoesNotContain("홍길동", text);
        Assert.Contains("failed", text);
    }
}
