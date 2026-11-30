// 2026-11-19(목) [프로파일링 · DQ 검사 · DQ 리뷰 결과가 Fabric META 값 그대로 화면 모양이 되는지 확인]하려고 META 읽기를 흉내 내는 테스트 추가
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

public class ResultsTests : IClassFixture<ResultsTests.Factory>
{
    public class FakeMeta : IMetaReader
    {
        public MetaResults? Results { get; set; } = MetaResults.Empty;
        public bool FailAggregateRead { get; set; }
        public int HistoryReads { get; private set; }
        public Task<MetaResults?> GetAsync(Guid batchId, CancellationToken ct) =>
            FailAggregateRead ? throw new InvalidOperationException("Synthetic aggregate unavailable") : Task.FromResult(Results);
        public Task<IReadOnlyList<DqRunRow>?> GetRunsAsync(Guid batchId, CancellationToken ct)
        {
            HistoryReads++;
            return Task.FromResult(Results?.Runs);
        }
    }

    // 2026-11-23(월) [Silver 반영 근거를 데이터 팀 이력으로 확인하려고] silver_load_history 읽기를 흉내 내는 클래스 추가
    public class FakeSilver : ISilverLoadReader
    {
        public IReadOnlyList<SilverLoadRow>? Rows { get; set; }
        public Task<IReadOnlyList<SilverLoadRow>?> GetAsync(Guid batchId, CancellationToken ct) => Task.FromResult(Rows);
    }

    // 2026-11-29(일) [DQ 결과 화면 3단계: 격리 상세] Silver 격리 행 · Bronze 원본 값 읽기를 흉내 내는 클래스 추가
    public class FakeQuarantine : IQuarantineReader
    {
        public IReadOnlyList<QuarantineRecord>? Rows { get; set; } = [];
        public List<(IReadOnlyList<QuarantineRun> Runs, int Offset, int Size)> Calls { get; } = [];
        public Task<IReadOnlyList<QuarantineRecord>?> GetPageAsync(Guid batchId, IReadOnlyList<QuarantineRun> runs, int offset, int pageSize, CancellationToken ct)
        {
            Calls.Add((runs, offset, pageSize));
            return Task.FromResult(Rows?.Skip(offset).Take(pageSize).ToList() as IReadOnlyList<QuarantineRecord>);
        }
    }

    sealed class MemoryTargetObjects(Dictionary<string, byte[]> objects) : IJsonObjectStore
    {
        public Task<bool> PutAsync(string key, byte[] content, CancellationToken ct)
        {
            if (objects.TryGetValue(key, out var existing))
                return existing.AsSpan().SequenceEqual(content) ? Task.FromResult(false) : throw new TargetStoreException("Different immutable content");
            objects[key] = content.ToArray();
            return Task.FromResult(true);
        }
    }

    public class Factory : WebApplicationFactory<Program>
    {
        public FabricStartTests.FakeFabric Fabric { get; } = new();
        public BronzeResultTests.FakeBronze Bronze { get; } = new();
        public FakeMeta Meta { get; } = new();
        public FakeSilver Silver { get; } = new();
        public FakeQuarantine Quarantine { get; } = new();
        internal MappingResultTests.FakeReader Targets { get; } = new();
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("results"));
                s.AddSingleton<IFabricGateway>(Fabric);
                s.AddSingleton<IBronzeReader>(Bronze);
                s.AddSingleton<IMetaReader>(Meta);
                s.AddSingleton<ISilverLoadReader>(Silver);
                s.AddSingleton<IQuarantineReader>(Quarantine);
                s.AddSingleton<ITargetDocumentReader>(Targets);
            });
    }

    const string A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    const string B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    static readonly DateTime T0 = new(2026, 11, 19, 1, 0, 0, DateTimeKind.Utc);

    readonly Factory f;
    public ResultsTests(Factory f) => this.f = f;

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

    static BronzeTableInfo Table(char c, string file, long rows = 100) => new("bronze_file_" + new string(c, 32), file, rows, ["x"]);
    static ProfileColumnRow Col(string file, int pos, string name, string type, long total, long distinct, string? min, string? max, int? lo = 1, int? hi = 9) =>
        new(file, pos, name, type, total, 0, 0, distinct, lo, hi, min, max);
    static DqRunRow Run(string file, string id, int attempt, DateTime? done, string status = "succeeded", string? failedStage = null, DateTime? start = null) =>
        new(id, attempt, file, "technical", status, start ?? T0, done, failedStage, null, null);
    static DqRuleRow Rule(string file, string run, string rule, long affected, long evaluated = 100, int attempt = 1) =>
        new(run, attempt, file, "v1", rule, affected, evaluated, null);

    // 두 파일을 적재 · 제출 · 확인까지 마쳐서 프로파일링 파이프라인이 시작된 배치
    async Task<string> Confirmed(string name, string runStatus, MetaResults meta)
    {
        await As("admin").PostAsJsonAsync("/api/companies", new { name, industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] });
        var members = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        var companyId = members.EnumerateArray().First(t => t.GetProperty("company").GetString() == name).GetProperty("id").GetString()!;
        var created = await As("requester").PostAsJsonAsync("/api/batches", new { companyId });
        var batch = JsonDocument.Parse(await created.Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetString()!;
        await Start(batch);
        f.Fabric.Run = new("succeeded", T0, T0, null, []);
        f.Bronze.Tables = [Table('a', "상담내역.csv", 100), Table('b', "고객정보.csv", 50)];
        f.Fabric.ProfilingRun = new(runStatus, T0, null, null, []);
        // 2026-11-23(월) [프로파일링을 따로 시작하게 바뀌어서] 적재 확인 뒤 프로파일링 시작을 이어서 하도록 수정
        Assert.Equal(HttpStatusCode.OK, (await As("admin").PostAsync($"/api/batches/{batch}/bronze/confirm", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Accepted, (await As("admin").PostAsync($"/api/batches/{batch}/profiling/start", null)).StatusCode);
        f.Meta.Results = meta;
        return batch;
    }

    async Task<JsonElement> Get(string role, string url)
    {
        var res = await As(role).GetAsync(url);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement;
    }

    [Theory]
    [InlineData("running", "incomplete", "dq_not_completed")]
    [InlineData("failed", "incomplete", "dq_not_completed")]
    [InlineData("succeeded", "unknown", "dq_run_revision_unverified")]
    public async Task Mapping_readiness_requires_revision_bound_evidence(string runStatus, string dqState, string reason)
    {
        var batch = await Confirmed("매핑준비" + runStatus, runStatus, Done());
        f.Fabric.ProfilingRun = new(runStatus, T0.AddMinutes(1), T0.AddMinutes(10), null, []);
        var path = $"/api/batches/{batch}/ai-mapping-readiness";

        using var response = await As("viewer").GetAsync(path);
        response.EnsureSuccessStatusCode();
        Assert.True(response.Headers.CacheControl?.NoStore ?? false);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(batch, result.GetProperty("batchId").GetString());
        // 2026-11-23(월) [타겟 확정 기록으로 표준화를 판단해서] 확정 전에는 미완료로 나오도록 기대값 수정
        Assert.Equal("incomplete", result.GetProperty("standardization").GetProperty("state").GetString());
        Assert.Equal(dqState, result.GetProperty("dq").GetProperty("state").GetString());
        Assert.Equal(reason, result.GetProperty("dq").GetProperty("reason").GetString());
        Assert.False(result.GetProperty("canEnter").GetBoolean());
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester").GetAsync(path)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound,
            (await As("viewer").GetAsync($"/api/batches/{Guid.NewGuid()}/ai-mapping-readiness")).StatusCode);
    }

    // 2026-11-23(월) [Silver 반영 근거를 데이터 팀 이력으로 확인하려고] 이력이 모두 갖춰졌을 때만 DQ가 완료로 나오는지 확인하는 시험 추가
    static SilverLoadRow SilverRow(string batch, string file, string dq) =>
        new(file, batch, 1, dq, "LH_MAPS_SILVER.dbo.silver_file_" + file.Replace("-", ""), "SUCCEEDED",
            T0.AddMinutes(11), T0.AddMinutes(12), null, null, 100, 100, 3, "snap-" + file[..4], "COMPLETED");

    static IReadOnlyList<SilverLoadRow> SilverRows(string batch, string kind)
    {
        var a = SilverRow(batch, A, "dqa");
        a = kind switch
        {
            "noDelta" => a with { DeltaVersion = null },
            "notRequired" => a with { CopyStatus = "NOT_REQUIRED" },
            "failed" => a with { RunStatus = "FAILED", ErrorCode = "X" },
            "otherDq" => a with { DqRunId = "other" },
            "otherBatch" => a with { SourceBatchId = Guid.NewGuid().ToString() },
            _ => a,
        };
        return kind == "none" ? new List<SilverLoadRow>() : new List<SilverLoadRow> { a, SilverRow(batch, B, "dqb") };
    }

    async Task<JsonElement> ReadinessAfterApproval(string name, string kind)
    {
        var batch = await Confirmed(name, "succeeded", Done());
        f.Fabric.ProfilingRun = new("succeeded", T0.AddMinutes(-1), T0.AddMinutes(10), null, []);
        Assert.Equal(HttpStatusCode.NoContent, (await As("admin").PostAsJsonAsync($"/api/batches/{batch}/dq-review/decisions", new { fileIds = new[] { A, B }, decision = "silver" })).StatusCode);
        f.Silver.Rows = SilverRows(batch, kind);
        return await Get("viewer", $"/api/batches/{batch}/ai-mapping-readiness");
    }

    [Fact]
    public async Task Mapping_readiness_uses_history_when_rule_aggregates_are_unavailable()
    {
        var batch = await Confirmed("SyntheticReadinessHistory", "succeeded", Done());
        f.Fabric.ProfilingRun = new("succeeded", T0.AddMinutes(-1), T0.AddMinutes(10), null, []);
        Assert.Equal(HttpStatusCode.NoContent, (await As("admin").PostAsJsonAsync(
            $"/api/batches/{batch}/dq-review/decisions", new { fileIds = new[] { A, B }, decision = "silver" })).StatusCode);
        f.Silver.Rows = SilverRows(batch, "ok");
        var saved = f.Meta.Results;
        var reads = f.Meta.HistoryReads;
        f.Meta.FailAggregateRead = true;
        try
        {
            var path = $"/api/batches/{batch}/ai-mapping-readiness";
            var result = await Get("viewer", path);
            Assert.Equal("complete", result.GetProperty("dq").GetProperty("state").GetString());
            Assert.Equal("silver_evidence_verified", result.GetProperty("dq").GetProperty("reason").GetString());
            Assert.False(result.GetProperty("canEnter").GetBoolean());
            Assert.True(f.Meta.HistoryReads > reads);

            f.Meta.Results = null;
            var unavailable = await Get("viewer", path);
            Assert.Equal("unknown", unavailable.GetProperty("dq").GetProperty("state").GetString());
            Assert.False(unavailable.GetProperty("canEnter").GetBoolean());
        }
        finally
        {
            f.Meta.Results = saved;
            f.Meta.FailAggregateRead = false;
        }
    }

    [Fact] public async Task Silver_이력이_모두_갖춰져도_타겟을_확정하기_전에는_진입을_막는다()
    {
        var result = await ReadinessAfterApproval("근거완료", "ok");
        Assert.Equal("complete", result.GetProperty("dq").GetProperty("state").GetString());
        Assert.Equal("silver_evidence_verified", result.GetProperty("dq").GetProperty("reason").GetString());
        Assert.Equal("incomplete", result.GetProperty("standardization").GetProperty("state").GetString());
        Assert.Equal("target_not_confirmed", result.GetProperty("standardization").GetProperty("reason").GetString());
        Assert.False(result.GetProperty("canEnter").GetBoolean());
    }

    // 2026-11-23(월) [타겟 확정이 표준화 완료를 뜻해서] 확정하면 진입 가능, 확정을 되돌리면 다시 막히는지 확인하는 테스트 추가
    [Fact] public async Task 타겟을_확정하면_표준화가_완료로_나오고_되돌리면_다시_막는다()
    {
        var batch = await Confirmed("확정진입", "succeeded", Done());
        f.Fabric.ProfilingRun = new("succeeded", T0.AddMinutes(-1), T0.AddMinutes(10), null, []);
        await As("admin").PostAsJsonAsync($"/api/batches/{batch}/dq-review/decisions", new { fileIds = new[] { A, B }, decision = "silver" });
        f.Silver.Rows = SilverRows(batch, "ok");
        var id = Guid.NewGuid();
        var structure = new TargetStructure("t-1", [new("ENTITY", "Entity", [new("target-1", "ENTITY_ID", "string", "")])]);
        var fingerprint = TargetFingerprint.Compute(structure);
        Guid company;
        using (var scope = f.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            company = (await db.Batches.SingleAsync(b => b.Id == Guid.Parse(batch))).CompanyId;
            db.Decisions.Add(new() { Id = id, BatchId = Guid.Parse(batch), Stage = "타겟 설계", Action = "확정", Target = "t-1", Actor = "admin", Note = fingerprint });
            await db.SaveChangesAsync();
        }
        var path = $"/api/batches/{batch}/ai-mapping-readiness";
        var missing = await Get("viewer", path);
        Assert.Equal("unknown", missing.GetProperty("standardization").GetProperty("state").GetString());
        Assert.Equal("target_document_unverified", missing.GetProperty("standardization").GetProperty("reason").GetString());
        Assert.False(missing.GetProperty("canEnter").GetBoolean());
        var store = new AdlsTargetStore(new MemoryTargetObjects(f.Targets.Objects), true);
        Assert.True(await store.SaveConfirmedAsync(new(new TargetScope(company.ToString("D"), batch), "t-1",
            false, structure, fingerprint, id), default));
        var ready = await Get("viewer", path);
        Assert.Equal("complete", ready.GetProperty("standardization").GetProperty("state").GetString());
        Assert.Equal("target_confirmed", ready.GetProperty("standardization").GetProperty("reason").GetString());
        Assert.True(ready.GetProperty("canEnter").GetBoolean());

        using (var scope = f.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            (await db.Decisions.FindAsync(id))!.RevertedByDecisionId = Guid.NewGuid();
            await db.SaveChangesAsync();
        }
        var revoked = await Get("viewer", path);
        Assert.Equal("incomplete", revoked.GetProperty("standardization").GetProperty("state").GetString());
        Assert.False(revoked.GetProperty("canEnter").GetBoolean());
    }

    [Theory]
    [InlineData("none", "unknown", "silver_history_unavailable")]
    [InlineData("noDelta", "unknown", "silver_snapshot_unavailable")]
    [InlineData("notRequired", "incomplete", "silver_copy_not_completed")]
    [InlineData("failed", "incomplete", "silver_not_completed")]
    [InlineData("otherDq", "unknown", "silver_dq_run_mismatch")]
    [InlineData("otherBatch", "unknown", "silver_history_batch_mismatch")]
    public async Task Silver_이력이_하나라도_비거나_다르면_DQ_완료로_보지_않는다(string kind, string state, string reason)
    {
        var result = await ReadinessAfterApproval("근거부족" + kind, kind);
        Assert.Equal(state, result.GetProperty("dq").GetProperty("state").GetString());
        Assert.Equal(reason, result.GetProperty("dq").GetProperty("reason").GetString());
        Assert.False(result.GetProperty("canEnter").GetBoolean());
    }

    [Fact] public async Task Silver_이력을_읽지_못하면_이전처럼_판본_미확인으로_남는다()
    {
        var batch = await Confirmed("근거미연결", "succeeded", Done());
        f.Fabric.ProfilingRun = new("succeeded", T0.AddMinutes(-1), T0.AddMinutes(10), null, []);
        await As("admin").PostAsJsonAsync($"/api/batches/{batch}/dq-review/decisions", new { fileIds = new[] { A, B }, decision = "silver" });
        f.Silver.Rows = null;
        var dq = (await Get("viewer", $"/api/batches/{batch}/ai-mapping-readiness")).GetProperty("dq");
        Assert.Equal("dq_source_revision_unverified", dq.GetProperty("reason").GetString());
    }

    [Theory]
    [InlineData("succeeded", "none", true, "complete", "silver_progress_completed")]
    [InlineData("failed", "none", true, "unknown", "silver_history_unavailable")]
    [InlineData("running", "none", true, "unknown", "silver_history_unavailable")]
    [InlineData("succeeded", "none", false, "unknown", "silver_history_unavailable")]
    [InlineData("succeeded", "otherDq", true, "unknown", "silver_dq_run_mismatch")]
    public async Task Mapping_entry_can_use_current_silver_job_but_strict_evidence_is_unchanged(
        string status, string history, bool bothFiles, string expectedState, string expectedReason)
    {
        var batch = await Confirmed("SyntheticSilverEntry" + status + history + bothFiles, "succeeded", Done());
        f.Fabric.ProfilingRun = new("succeeded", T0.AddMinutes(-1), T0.AddMinutes(10), null, []);
        var admin = As("admin");
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsJsonAsync($"/api/batches/{batch}/dq-review/decisions",
            new { fileIds = new[] { A, B }, decision = "silver" })).StatusCode);
        var originalRows = f.Silver.Rows;
        try
        {
            f.Silver.Rows = SilverRows(batch, history);
            f.Fabric.SilverStatus[f.Fabric.SilverStarts + 1] = status;
            Assert.Equal(HttpStatusCode.Accepted, (await admin.PostAsJsonAsync($"/api/batches/{batch}/dq-review/silver-load",
                new { fileIds = bothFiles ? new[] { A, B } : new[] { A } })).StatusCode);
            var result = await Get("viewer", $"/api/batches/{batch}/ai-mapping-readiness");
            Assert.Equal(expectedState, result.GetProperty("dq").GetProperty("state").GetString());
            Assert.Equal(expectedReason, result.GetProperty("dq").GetProperty("reason").GetString());
            Assert.False(result.GetProperty("canEnter").GetBoolean()); // No confirmed target in this test.
            using var scope = f.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            var current = await db.Batches.SingleAsync(row => row.Id == Guid.Parse(batch));
            var strict = await Maps.Api.Endpoints.MappingReadinessEndpoints.CheckDqAsync(current, db, f.Fabric,
                f.Bronze, f.Meta, f.Silver, default);
            Assert.Equal("unknown", strict.State);
            Assert.Equal(history == "none" ? "silver_history_unavailable" : "silver_dq_run_mismatch", strict.Reason);
        }
        finally { f.Silver.Rows = originalRows; }
    }

    static MetaResults Done() => new(
        [Col(A, 1, "고객ID", "bigint", 100, 100, "1", "100"), Col(A, 2, "고객명", "string", 100, 90, "가나다", "힣힣힣", 2, 4), Col(B, 1, "상담ID", "string", 50, 50, "A1", "Z9", 2, 2)],
        [Run(A, "dqa", 1, T0.AddMinutes(5)), Run(B, "dqb", 1, T0.AddMinutes(9))],
        [Rule(A, "dqa", "REQUIRED", 7), Rule(A, "dqa", "FORMAT", 30), Rule(B, "dqb", "FORMAT", 5, 50)]);

    [Fact] public async Task 시작하기_전에는_모두_404()
    {
        await As("admin").PostAsJsonAsync("/api/companies", new { name = "결과사0", industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] });
        var members = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        var companyId = members.EnumerateArray().First(t => t.GetProperty("company").GetString() == "결과사0").GetProperty("id").GetString()!;
        var created = await As("requester").PostAsJsonAsync("/api/batches", new { companyId });
        var batch = JsonDocument.Parse(await created.Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetString()!;
        foreach (var path in new[] { "profiling", "dq", "dq-review" })
            Assert.Equal(HttpStatusCode.NotFound, (await As("admin").GetAsync($"/api/batches/{batch}/{path}")).StatusCode);
    }

    [Fact] public async Task 프로파일링이_진행_중이면_끝난_파일부터_보이고_처리_중_정보가_붙는다()
    {
        var batch = await Confirmed("결과사A", "running", new([Col(A, 1, "고객ID", "bigint", 100, 100, "1", "100")], [], []));
        var r = await Get("admin", $"/api/batches/{batch}/profiling");
        var proc = r.GetProperty("processing");
        var files = proc.GetProperty("files").EnumerateArray().ToList();
        Assert.Equal("DQ 검사 중", files.First(x => x.GetProperty("id").GetString() == A).GetProperty("status").GetString());
        Assert.Equal("프로파일링 중", files.First(x => x.GetProperty("id").GetString() == B).GetProperty("status").GetString());
        Assert.Equal(25, proc.GetProperty("percent").GetInt32());
        Assert.Equal(JsonValueKind.Null, proc.GetProperty("failedText").ValueKind);
        Assert.Single(r.GetProperty("files").EnumerateArray());
    }

    // 2026-11-19(목) [파일이 하나일 때 끝나기 전까지 게이지가 0%라 진행을 알 수 없어서] 처리 중 정보에 실행 시작 시각과 지금 하는 일이 붙는지 확인하는 시험 추가
    [Fact] public async Task 실행_중이면_시작_시각과_지금_하는_일을_알려주고_모르는_활동_이름은_숨긴다()
    {
        var batch = await Confirmed("결과사실행중", "running", new([], [], []));
        f.Fabric.ProfilingRun = new("running", T0, null, null,
            [new FabricStep("ForEach1", "running"), new FabricStep("Schema_Management", "succeeded"), new FabricStep("Data_Type_inference", "running")]);
        var proc = (await Get("admin", $"/api/batches/{batch}/profiling")).GetProperty("processing");
        Assert.Equal(T0, proc.GetProperty("startedAt").GetDateTime().ToUniversalTime());
        // 2026-11-28(토) [실행 중인 활동 문구 협의안]으로 기대 문구를 협의한 문구로 수정
        Assert.Equal("원본 데이터를 분석해 컬럼별 데이터 타입을 추정하고 있어요.", proc.GetProperty("stepText").GetString());
    }

    [Fact] public async Task 실행_중이_아니면_시작_시각과_지금_하는_일은_없다()
    {
        var batch = await Confirmed("결과사실패확인", "failed", new([], [], []));
        var proc = (await Get("admin", $"/api/batches/{batch}/profiling")).GetProperty("processing");
        Assert.Equal(JsonValueKind.Null, proc.GetProperty("startedAt").ValueKind);
        Assert.Equal(JsonValueKind.Null, proc.GetProperty("stepText").ValueKind);
    }

    [Fact] public async Task 프로파일링_컬럼은_META_값_그대로_옮기고_없는_값은_만들지_않는다()
    {
        var batch = await Confirmed("결과사B", "succeeded", Done());
        var r = await Get("viewer", $"/api/batches/{batch}/profiling");
        Assert.Equal(JsonValueKind.Null, r.GetProperty("processing").ValueKind);
        var file = r.GetProperty("files").EnumerateArray().First(x => x.GetProperty("id").GetString() == A);
        Assert.Equal("상담내역", file.GetProperty("label").GetString());
        Assert.Equal("CSV · 100건", file.GetProperty("kindText").GetString());
        Assert.Equal(JsonValueKind.Null, file.GetProperty("categoricalCount").ValueKind);
        var cols = file.GetProperty("columns").EnumerateArray().ToList();
        Assert.Equal("1 ~ 100", cols[0].GetProperty("range").GetString());
        Assert.Equal("2~4자", cols[1].GetProperty("range").GetString());
        Assert.Equal(90, cols[1].GetProperty("unique").GetInt64());
        Assert.Equal(JsonValueKind.Null, cols[1].GetProperty("matchRate").ValueKind);
        Assert.False(cols[1].GetProperty("pii").GetBoolean());
        Assert.Empty(cols[1].GetProperty("samples").EnumerateArray());
        Assert.Empty(r.GetProperty("piiByFile").EnumerateArray());
    }

    [Fact] public async Task 실행이_실패하면_처리_중_정보에_실패_문구가_붙는다()
    {
        var batch = await Confirmed("결과사C", "failed", new([Col(A, 1, "고객ID", "bigint", 100, 100, "1", "100")], [], []));
        var proc = (await Get("admin", $"/api/batches/{batch}/profiling")).GetProperty("processing");
        Assert.Contains("마치지 못했어요", proc.GetProperty("failedText").GetString());
    }

    // 2026-11-25(수) [다시 시작했는데 화면이 계속 실패로 보여서] 재시도 직후 결과가 이전 실행의 실패 기록을 쓰지 않는지 확인하는 시험 추가
    [Fact] public async Task 다시_시작한_직후에는_이전_실행의_실패_결과를_쓰지_않는다()
    {
        var batch = await Confirmed("결과사재시도", "failed", new([Col(A, 1, "고객ID", "bigint", 100, 100, "1", "100")], [], []));
        var before = (await Get("admin", $"/api/batches/{batch}/profiling")).GetProperty("processing");
        Assert.Contains("마치지 못했어요", before.GetProperty("failedText").GetString());

        Assert.Equal(HttpStatusCode.Accepted, (await As("admin").PostAsync($"/api/batches/{batch}/profiling/retry", null)).StatusCode);
        f.Fabric.ProfilingRun = new("running", T0, null, null, []);

        var after = (await Get("admin", $"/api/batches/{batch}/profiling")).GetProperty("processing");
        Assert.Equal(JsonValueKind.Null, after.GetProperty("failedText").ValueKind);
    }

    [Fact] public async Task DQ_검사는_규칙별_해당_건수를_많은_순으로_주고_정상_격리는_비운다()
    {
        var batch = await Confirmed("결과사D", "succeeded", Done());
        var r = await Get("admin", $"/api/batches/{batch}/dq");
        // 2026-11-29(일) [행 수를 저장하지 않은 실행은 0이 아니라 조회 불가라서] 행 수가 없으면 전체 · 파일별 숫자가 null이고 행 수 없는 파일 수를 알리도록 시험 수정
        Assert.Equal(JsonValueKind.Null, r.GetProperty("total").ValueKind);
        Assert.Equal(JsonValueKind.Null, r.GetProperty("ok").ValueKind);
        Assert.Equal(JsonValueKind.Null, r.GetProperty("quarantined").ValueKind);
        Assert.Equal(2, r.GetProperty("countsMissingFiles").GetInt32());
        Assert.All(r.GetProperty("files").EnumerateArray(), x => Assert.Equal("counts_not_recorded", x.GetProperty("state").GetString()));
        var reasons = r.GetProperty("reasons").EnumerateArray().ToList();
        Assert.Equal(["FORMAT", "REQUIRED"], reasons.Select(x => x.GetProperty("id").GetString()).ToArray());
        Assert.Equal(35, reasons[0].GetProperty("count").GetInt64());
        Assert.Equal("v1", reasons[0].GetProperty("code").GetString());
        var a = r.GetProperty("matrix").EnumerateArray().First(x => x.GetProperty("fileId").GetString() == A);
        Assert.Equal([30, 7], a.GetProperty("counts").EnumerateArray().Select(x => x.GetInt64()).ToArray());
    }

    // 2026-11-29(일) [DQ 결과 화면 요약 카드에 실제 행 수를 보여주려고] dq_run_history 행 수로 파일별 · 전체 카드와 후보 비율을 채우는 시험 추가
    static DqRunRow Counted(string file, string id, long input, long candidate, long quarantine, long blank, DateTime? done = null, string publish = "CANDIDATE_PUBLISHED") =>
        new(id, 1, file, "technical", "SUCCEEDED", T0, done ?? T0.AddMinutes(5), null, null, publish, InputRowCount: input, CandidateRowCount: candidate, QuarantineRowCount: quarantine, ExcludedBlankRowCount: blank);

    MetaResults CountedMeta(params DqRunRow[] runs) => new(
        [Col(A, 1, "고객ID", "bigint", 100, 100, "1", "100"), Col(B, 1, "상담ID", "string", 50, 50, "A1", "Z9", 2, 2)], runs,
        [Rule(A, "dqa", "FORMAT", 9), Rule(B, "dqb", "FORMAT", 0)]);

    [Fact] public async Task DQ_요약은_행_수가_있으면_파일별과_전체_합계와_후보_비율을_준다()
    {
        var batch = await Confirmed("결과사행수1", "succeeded", CountedMeta(Counted(A, "dqa", 1000, 991, 9, 0), Counted(B, "dqb", 1000, 1000, 0, 0)));
        var r = await Get("admin", $"/api/batches/{batch}/dq");
        Assert.Equal(2000, r.GetProperty("total").GetInt64());
        Assert.Equal(1991, r.GetProperty("ok").GetInt64());
        Assert.Equal(9, r.GetProperty("quarantined").GetInt64());
        Assert.Equal(0, r.GetProperty("excludedBlank").GetInt64());
        Assert.Equal(1991.0 / 2000, r.GetProperty("rate").GetDouble(), 6);
        Assert.Equal(0, r.GetProperty("pendingFiles").GetInt32());
        var a = r.GetProperty("files").EnumerateArray().First(x => x.GetProperty("id").GetString() == A);
        Assert.Equal("completed", a.GetProperty("state").GetString());
        Assert.Equal(1000, a.GetProperty("total").GetInt64());
        Assert.Equal(9, a.GetProperty("quarantined").GetInt64());
        Assert.Equal(0, a.GetProperty("excludedBlank").GetInt64());
    }

    [Fact] public async Task DQ_요약의_0은_0으로_남고_행_수가_없는_파일이_있으면_전체는_비운다()
    {
        var batch = await Confirmed("결과사행수2", "succeeded", CountedMeta(Counted(A, "dqa", 1000, 1000, 0, 0), Run(B, "dqb", 1, T0.AddMinutes(9))));
        var r = await Get("admin", $"/api/batches/{batch}/dq");
        var a = r.GetProperty("files").EnumerateArray().First(x => x.GetProperty("id").GetString() == A);
        Assert.Equal(0, a.GetProperty("quarantined").GetInt64());
        var b = r.GetProperty("files").EnumerateArray().First(x => x.GetProperty("id").GetString() == B);
        Assert.Equal(JsonValueKind.Null, b.GetProperty("total").ValueKind);
        Assert.Equal(JsonValueKind.Null, r.GetProperty("total").ValueKind);
        Assert.Equal(JsonValueKind.Null, r.GetProperty("rate").ValueKind);
        Assert.Equal(1, r.GetProperty("countsMissingFiles").GetInt32());
    }

    [Fact] public async Task DQ가_끝나지_않은_파일이_있으면_전체_합계를_보이지_않고_개수를_알린다()
    {
        var batch = await Confirmed("결과사행수3", "running", CountedMeta(Counted(A, "dqa", 1000, 991, 9, 0), Run(B, "dqb", 1, null)));
        var r = await Get("admin", $"/api/batches/{batch}/dq");
        Assert.Equal(1, r.GetProperty("pendingFiles").GetInt32());
        Assert.Equal(JsonValueKind.Null, r.GetProperty("total").ValueKind);
        Assert.Equal(JsonValueKind.Null, r.GetProperty("excludedBlank").ValueKind);
        Assert.Equal(991, r.GetProperty("files")[0].GetProperty("ok").GetInt64());
    }

    [Fact] public async Task DQ_행_수가_있어도_게시가_끝나지_않았으면_조회_불가다()
    {
        var batch = await Confirmed("결과사행수4", "succeeded", CountedMeta(Counted(A, "dqa", 1000, 991, 9, 0, publish: "PUBLISHING"), Counted(B, "dqb", 1000, 1000, 0, 0)));
        var r = await Get("admin", $"/api/batches/{batch}/dq");
        var a = r.GetProperty("files").EnumerateArray().First(x => x.GetProperty("id").GetString() == A);
        Assert.Equal("counts_not_recorded", a.GetProperty("state").GetString());
        Assert.Equal(JsonValueKind.Null, a.GetProperty("ok").ValueKind);
    }

    [Fact] public async Task 후보_비율의_분모가_0이면_비율은_비운다()
    {
        var batch = await Confirmed("결과사행수5", "succeeded", CountedMeta(Counted(A, "dqa", 0, 0, 0, 0), Counted(B, "dqb", 0, 0, 0, 0)));
        var r = await Get("admin", $"/api/batches/{batch}/dq");
        Assert.Equal(0, r.GetProperty("total").GetInt64());
        Assert.Equal(JsonValueKind.Null, r.GetProperty("rate").ValueKind);
    }

    // 2026-11-29(일) [DQ 결과 화면 2단계: 기술 경고 · 의미 타입 검사 탭을 dq_check_result 집계로 채우려고] 파일별 경고 · 컬럼별 의미 검사 · 더 새로운 시도 표시 시험 추가
    static DqCheckRow FileCheck(string file, string run, string rule, long affected, long evaluated, int attempt = 1) =>
        new("FILE", run, attempt, file, rule, null, null, null, affected, evaluated, null, null, null, null, null, null, null);
    static DqCheckRow ColumnCheck(string file, string run, int pos, string name, string type, string rule, long evaluated, long blank, long initialFail, long cleansed, int attempt = 1) =>
        new("COLUMN", run, attempt, file, rule, pos, name, type, null, null, evaluated, blank, evaluated - initialFail, initialFail, cleansed, initialFail - cleansed, "FAIL");

    JsonElement[] ForFile(JsonElement r, string prop, string file) =>
        r.GetProperty(prop).EnumerateArray().Where(x => x.GetProperty("fileId").GetString() == file).ToArray();

    [Fact] public async Task DQ_기술_경고는_파일마다_규칙_3개를_주고_결과_행이_없으면_0건이다()
    {
        var meta = CountedMeta(Counted(A, "dqa", 1000, 991, 9, 100), Counted(B, "dqb", 1000, 1000, 0, 0)) with
        {
            CheckRows = [FileCheck(A, "dqa", "DQ_INFERRED_TYPE_FORMAT", 12, 900)],
        };
        var batch = await Confirmed("결과사행수6", "succeeded", meta);
        var r = await Get("admin", $"/api/batches/{batch}/dq");
        var a = ForFile(r, "warnings", A);
        Assert.Equal(["DQ_INFERRED_TYPE_FORMAT", "DQ_REPLACEMENT_CHARACTER", "DQ_UNEXPECTED_CONTROL_CHARACTER"], a.Select(x => x.GetProperty("ruleId").GetString()).ToArray());
        Assert.Equal(12, a[0].GetProperty("affected").GetInt64());
        Assert.Equal(900, a[0].GetProperty("evaluated").GetInt64());
        Assert.Equal(12.0 / 900, a[0].GetProperty("rate").GetDouble(), 6);
        Assert.Equal(0, a[1].GetProperty("affected").GetInt64());
        Assert.Equal(900, a[1].GetProperty("evaluated").GetInt64());
        Assert.Equal(0, ForFile(r, "warnings", B)[2].GetProperty("affected").GetInt64());
    }

    [Fact] public async Task DQ_기술_경고는_행_수도_결과도_없으면_조회_불가이고_옛_표로_대신한다()
    {
        var meta = new MetaResults(
            [Col(A, 1, "고객ID", "bigint", 100, 100, "1", "100"), Col(B, 1, "상담ID", "string", 50, 50, "A1", "Z9")],
            [Run(A, "dqa", 1, T0.AddMinutes(5)), Run(B, "dqb", 1, T0.AddMinutes(9))],
            [Rule(A, "dqa", "DQ_REPLACEMENT_CHARACTER", 4, 100)]);
        var batch = await Confirmed("결과사행수7", "succeeded", meta);
        var r = await Get("admin", $"/api/batches/{batch}/dq");
        var a = ForFile(r, "warnings", A);
        Assert.Equal(JsonValueKind.Null, a[0].GetProperty("affected").ValueKind);
        Assert.Equal(4, a[1].GetProperty("affected").GetInt64());
        Assert.Equal(100, a[1].GetProperty("evaluated").GetInt64());
        Assert.All(ForFile(r, "warnings", B), x => Assert.Equal(JsonValueKind.Null, x.GetProperty("affected").ValueKind));
    }

    [Fact] public async Task DQ_의미_타입_검사는_저장된_집계를_주고_결과가_없는_확정_컬럼은_조회_불가로_낸다()
    {
        var email = Col(A, 2, "CONTACT_EMAIL", "string", 1000, 900, null, null) with { SemanticType = "EMAIL", SemanticStatus = "CONFIRMED" };
        var tel = Col(A, 3, "CONTACT_TEL", "string", 1000, 900, null, null) with { SemanticType = "PHONE", SemanticStatus = "CONFIRMED" };
        var cand = Col(A, 4, "메모", "string", 1000, 900, null, null) with { SemanticType = "DATE_OF_BIRTH", SemanticStatus = "CANDIDATE" };
        var meta = new MetaResults(
            [Col(A, 1, "고객ID", "bigint", 100, 100, "1", "100"), email, tel, cand, Col(B, 1, "상담ID", "string", 50, 50, "A1", "Z9")],
            [Counted(A, "dqa", 1000, 991, 9, 0), Counted(B, "dqb", 1000, 1000, 0, 0)],
            [],
            [ColumnCheck(A, "dqa", 2, "CONTACT_EMAIL", "EMAIL", "SEM_EMAIL", 891, 109, 11, 3)]);
        var batch = await Confirmed("결과사행수8", "succeeded", meta);
        var r = await Get("admin", $"/api/batches/{batch}/dq");
        var rows = ForFile(r, "semantic", A);
        Assert.Equal(["CONTACT_EMAIL", "CONTACT_TEL"], rows.Select(x => x.GetProperty("column").GetString()).ToArray());
        Assert.Equal("stored", rows[0].GetProperty("state").GetString());
        Assert.Equal(891, rows[0].GetProperty("evaluated").GetInt64());
        Assert.Equal(109, rows[0].GetProperty("nullOrBlank").GetInt64());
        Assert.Equal(11, rows[0].GetProperty("initialFail").GetInt64());
        Assert.Equal(3, rows[0].GetProperty("cleansedPass").GetInt64());
        Assert.Equal(8, rows[0].GetProperty("finalFail").GetInt64());
        Assert.Equal("not_stored", rows[1].GetProperty("state").GetString());
        Assert.Equal(JsonValueKind.Null, rows[1].GetProperty("evaluated").ValueKind);
        Assert.Empty(ForFile(r, "semantic", B));
    }

    [Fact] public async Task 더_새로운_시도가_끝나지_않았으면_끝난_결과를_보여주고_표시한다()
    {
        var meta = new MetaResults(
            [Col(A, 1, "고객ID", "bigint", 100, 100, "1", "100"), Col(B, 1, "상담ID", "string", 50, 50, "A1", "Z9")],
            [Counted(A, "dqa", 1000, 991, 9, 0), Run(A, "dqa2", 2, null, "running", start: T0.AddHours(1)), Counted(B, "dqb", 1000, 1000, 0, 0)],
            []);
        var batch = await Confirmed("결과사행수9", "running", meta);
        var r = await Get("admin", $"/api/batches/{batch}/dq");
        Assert.Equal(1, r.GetProperty("newerAttemptFiles").GetInt32());
        Assert.Equal(0, r.GetProperty("pendingFiles").GetInt32());
        Assert.Equal(2000, r.GetProperty("total").GetInt64());
        var a = r.GetProperty("files").EnumerateArray().First(x => x.GetProperty("id").GetString() == A);
        Assert.True(a.GetProperty("newerAttempt").GetBoolean());
        Assert.Equal(991, a.GetProperty("ok").GetInt64());
    }

    // 2026-11-29(일) [보련님 문서 Q2: 격리 저장 행 수 ≠ 이력이면 결과 반영 중] Silver 격리 행 수 대조 시험 추가
    [Fact] public async Task Silver_격리_행_수가_이력과_다르면_그_파일은_반영_중이고_전체_합계를_비운다()
    {
        var meta = CountedMeta(Counted(A, "dqa", 1000, 991, 9, 0), Counted(B, "dqb", 1000, 1000, 0, 0)) with { QuarantineStored = [new(A, "dqa", 1, 4)] };
        var batch = await Confirmed("결과사행수10", "succeeded", meta);
        var r = await Get("admin", $"/api/batches/{batch}/dq");
        var a = r.GetProperty("files").EnumerateArray().First(x => x.GetProperty("id").GetString() == A);
        Assert.Equal("detail_not_ready", a.GetProperty("state").GetString());
        Assert.Equal(JsonValueKind.Null, a.GetProperty("quarantined").ValueKind);
        var b = r.GetProperty("files").EnumerateArray().First(x => x.GetProperty("id").GetString() == B);
        Assert.Equal("completed", b.GetProperty("state").GetString());
        Assert.Equal(1, r.GetProperty("detailNotReadyFiles").GetInt32());
        Assert.Equal(JsonValueKind.Null, r.GetProperty("total").ValueKind);
    }

    [Fact] public async Task Silver_격리_행_수가_같으면_완료이고_격리_0건은_행이_없어도_같다()
    {
        var meta = CountedMeta(Counted(A, "dqa", 1000, 991, 9, 0), Counted(B, "dqb", 1000, 1000, 0, 0)) with { QuarantineStored = [new(A, "dqa", 1, 9)] };
        var batch = await Confirmed("결과사행수11", "succeeded", meta);
        var r = await Get("admin", $"/api/batches/{batch}/dq");
        Assert.Equal(0, r.GetProperty("detailNotReadyFiles").GetInt32());
        Assert.Equal(2000, r.GetProperty("total").GetInt64());
        Assert.All(r.GetProperty("files").EnumerateArray(), x => Assert.Equal("completed", x.GetProperty("state").GetString()));
    }

    [Fact] public async Task Silver를_읽지_못했으면_대조하지_않고_이력_값을_그대로_보인다()
    {
        var batch = await Confirmed("결과사행수12", "succeeded", CountedMeta(Counted(A, "dqa", 1000, 991, 9, 0), Counted(B, "dqb", 1000, 1000, 0, 0)));
        var r = await Get("admin", $"/api/batches/{batch}/dq");
        Assert.Equal(0, r.GetProperty("detailNotReadyFiles").GetInt32());
        Assert.Equal(9, r.GetProperty("quarantined").GetInt64());
    }

    // 2026-11-29(일) [DQ 결과 화면 3단계: 사용자 결정 — 관리자만, 원본 그대로, 한 번에 30행] 격리 상세 시험 추가
    static QuarantineRecord QRow(string file, string record, string? column = "CONTACT_EMAIL", string? type = "EMAIL", string? rule = "SEM_EMAIL", string? value = "a@b", bool values = true) =>
        new(file, record, T0, column is null && rule is null ? [] : [new QuarantineFailure(2, column, rule, type)],
            values ? [new KeyValuePair<string, string?>("고객ID", record), new KeyValuePair<string, string?>("CONTACT_EMAIL", value)] : null);

    [Fact] public async Task 격리_상세는_관리자에게_30행_한_페이지로_원본_값과_함께_준다()
    {
        f.Quarantine.Rows = Enumerable.Range(0, 40).Select(i => QRow(A, $"r{i:00}", value: $"bad{i}@x")).ToList();
        f.Quarantine.Calls.Clear();
        var batch = await Confirmed("결과사격리1", "succeeded", CountedMeta(Counted(A, "dqa", 1000, 960, 40, 0), Counted(B, "dqb", 1000, 1000, 0, 0)));
        var r = await Get("admin", $"/api/batches/{batch}/quarantine");
        Assert.Equal(40, r.GetProperty("total").GetInt64());
        Assert.Equal(30, r.GetProperty("pageSize").GetInt32());
        var rows = r.GetProperty("rows").EnumerateArray().ToList();
        Assert.Equal(30, rows.Count);
        Assert.Equal("r00", rows[0].GetProperty("recordId").GetString());
        Assert.Equal("상담내역", Path.GetFileNameWithoutExtension(rows[0].GetProperty("fileName").GetString()));
        var fail = rows[0].GetProperty("failures")[0];
        Assert.Equal("CONTACT_EMAIL", fail.GetProperty("column").GetString());
        Assert.Equal("EMAIL", fail.GetProperty("semanticType").GetString());
        Assert.Equal("bad0@x", fail.GetProperty("value").GetString());
        Assert.Equal("고객ID", rows[0].GetProperty("fields")[0].GetProperty("name").GetString());
        Assert.Equal(30, f.Quarantine.Calls[^1].Size);
        Assert.Equal(0, f.Quarantine.Calls[^1].Offset);
        Assert.Equal(2, f.Quarantine.Calls[^1].Runs.Count);

        var next = await Get("admin", $"/api/batches/{batch}/quarantine?offset=30");
        Assert.Equal(10, next.GetProperty("rows").GetArrayLength());
        Assert.Equal(30, f.Quarantine.Calls[^1].Offset);
    }

    [Fact] public async Task 격리_상세는_조회자와_요청사에게_열지_않는다()
    {
        var batch = await Confirmed("결과사격리2", "succeeded", CountedMeta(Counted(A, "dqa", 1000, 991, 9, 0), Counted(B, "dqb", 1000, 1000, 0, 0)));
        Assert.Equal(HttpStatusCode.Forbidden, (await As("viewer").GetAsync($"/api/batches/{batch}/quarantine")).StatusCode);
        Assert.NotEqual(HttpStatusCode.OK, (await As("requester").GetAsync($"/api/batches/{batch}/quarantine")).StatusCode);
    }

    [Fact] public async Task 격리_상세는_파일을_고르면_그_파일_실행만_읽고_격리가_0건이면_읽지_않는다()
    {
        f.Quarantine.Rows = [QRow(A, "r1")];
        f.Quarantine.Calls.Clear();
        var batch = await Confirmed("결과사격리3", "succeeded", CountedMeta(Counted(A, "dqa", 1000, 999, 1, 0), Counted(B, "dqb", 1000, 1000, 0, 0)));
        var one = await Get("admin", $"/api/batches/{batch}/quarantine?file={A}");
        Assert.Equal(1, one.GetProperty("total").GetInt64());
        Assert.Equal([A], f.Quarantine.Calls[^1].Runs.Select(x => x.FileId).ToArray());

        f.Quarantine.Calls.Clear();
        var none = await Get("admin", $"/api/batches/{batch}/quarantine?file={B}");
        Assert.Equal(0, none.GetProperty("total").GetInt64());
        Assert.Empty(none.GetProperty("rows").EnumerateArray());
        Assert.Empty(f.Quarantine.Calls);
    }

    [Fact] public async Task 격리_상세는_원본_값이나_사유를_못_읽으면_비워서_준다()
    {
        f.Quarantine.Rows = [QRow(A, "r1", values: false), QRow(A, "r2", column: null, type: null, rule: null)];
        var batch = await Confirmed("결과사격리4", "succeeded", CountedMeta(Counted(A, "dqa", 1000, 998, 2, 0), Counted(B, "dqb", 1000, 1000, 0, 0)));
        var rows = (await Get("admin", $"/api/batches/{batch}/quarantine")).GetProperty("rows").EnumerateArray().ToList();
        Assert.Equal(JsonValueKind.Null, rows[0].GetProperty("fields").ValueKind);
        Assert.Equal(JsonValueKind.Null, rows[0].GetProperty("failures")[0].GetProperty("value").ValueKind);
        Assert.Empty(rows[1].GetProperty("failures").EnumerateArray());
    }

    [Fact] public async Task 격리_읽기_설정이_없으면_404다()
    {
        f.Quarantine.Rows = null;
        var batch = await Confirmed("결과사격리5", "succeeded", CountedMeta(Counted(A, "dqa", 1000, 991, 9, 0), Counted(B, "dqb", 1000, 1000, 0, 0)));
        Assert.Equal(HttpStatusCode.NotFound, (await As("admin").GetAsync($"/api/batches/{batch}/quarantine")).StatusCode);
        f.Quarantine.Rows = [];
    }

    [Fact] public async Task DQ가_끝난_파일이_없으면_404와_다시_확인_표시()
    {
        var batch = await Confirmed("결과사E", "running", new([Col(A, 1, "고객ID", "bigint", 100, 100, "1", "100")], [Run(A, "dqa", 1, null)], []));
        var res = await As("admin").GetAsync($"/api/batches/{batch}/dq");
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        Assert.True(JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement.GetProperty("retry").GetBoolean());
    }

    [Fact] public async Task 같은_파일을_다시_돌렸으면_가장_최근_실행만_쓴다()
    {
        var meta = new MetaResults(
            [Col(A, 1, "고객ID", "bigint", 100, 100, "1", "100"), Col(B, 1, "상담ID", "string", 50, 50, "A1", "Z9")],
            [Run(A, "old", 1, T0.AddMinutes(5)), Run(A, "new", 2, T0.AddHours(1), start: T0.AddMinutes(50)), Run(B, "dqb", 1, T0.AddMinutes(9))],
            [Rule(A, "old", "FORMAT", 99), Rule(A, "new", "FORMAT", 3, attempt: 2), Rule(B, "dqb", "FORMAT", 1, 50)]);
        var batch = await Confirmed("결과사F", "succeeded", meta);
        var r = await Get("admin", $"/api/batches/{batch}/dq");
        Assert.Equal(4, r.GetProperty("reasons")[0].GetProperty("count").GetInt64());
    }

    // 2026-11-28(토) [프로파일링 리뷰에 형식 검사 결과를 보여주려고] column_profile의 새 컬럼 값이 이름 그대로 화면까지 전달되는지 확인하는 시험 추가
    [Fact] public async Task 프로파일링_컬럼에_형식_검사_집계값이_이름_그대로_붙는다()
    {
        var col = Col(A, 1, "연락처", "string", 1000, 910, null, null) with
        {
            NullCount = 20, EmptyCount = 15, BlankCount = 35, TypeInvalidCount = 2, StandardCount = 900, NormalizableCount = 53, InvalidCount = 12, SemanticType = "phone", SemanticStatus = "checked", DisplayType = "URL",
        };
        var batch = await Confirmed("결과사형식", "running", new([col], [Run(A, "dqa", 1, T0.AddMinutes(5))], []));
        var c = (await Get("admin", $"/api/batches/{batch}/profiling")).GetProperty("files")[0].GetProperty("columns")[0];
        Assert.Equal(1000, c.GetProperty("total").GetInt64());
        Assert.Equal(20, c.GetProperty("nullCount").GetInt64());
        Assert.Equal(15, c.GetProperty("emptyCount").GetInt64());
        Assert.Equal(35, c.GetProperty("blankCount").GetInt64());
        Assert.Equal(2, c.GetProperty("typeInvalidCount").GetInt64());
        Assert.Equal(900, c.GetProperty("standardCount").GetInt64());
        Assert.Equal(53, c.GetProperty("normalizableCount").GetInt64());
        Assert.Equal(12, c.GetProperty("invalidCount").GetInt64());
        Assert.Equal("phone", c.GetProperty("semanticType").GetString());
        Assert.Equal("checked", c.GetProperty("semanticStatus").GetString());
        // 2026-11-29(일) [보련님 답변: 값 유형 일부는 display_type에 있다]으로 값 유형 표시 컬럼이 이름 그대로 전달되는지 확인
        Assert.Equal("URL", c.GetProperty("displayType").GetString());
    }

    // 2026-11-29(일) [값 분포 컬럼이 column_profile에 생겨서] value_distribution JSON이 풀려 전달되고 모양이 다르면 비워 두는지 확인하는 시험 추가
    [Fact] public async Task 프로파일링_컬럼에_값_분포가_풀려_붙는다()
    {
        var json = "{\"top_limit\":10,\"valid_count\":1000,\"missing_count\":0,\"distinct_count\":6,\"top_values\":[{\"value\":\"KO\",\"count\":931,\"ratio\":0.931},{\"value\":\"EN\",\"count\":25,\"ratio\":0.025}],\"other_count\":44,\"other_distinct_count\":4,\"other_ratio\":0.044}";
        var ok = Col(A, 1, "LANG_CD", "string", 1000, 6, null, null) with { ValueDistributionStatus = "PROVIDED", ValueDistribution = json };
        var bad = Col(A, 2, "MEMO", "string", 1000, 6, null, null) with { ValueDistributionStatus = "PROVIDED", ValueDistribution = "깨진 값" };
        var skipped = Col(A, 3, "EMAIL", "string", 1000, 6, null, null) with { ValueDistributionStatus = "EXCLUDED_PERSONAL_DATA" };
        var batch = await Confirmed("결과사분포", "running", new([ok, bad, skipped], [Run(A, "dqa", 1, T0.AddMinutes(5))], []));
        var cols = (await Get("admin", $"/api/batches/{batch}/profiling")).GetProperty("files")[0].GetProperty("columns");
        var d = cols[0].GetProperty("valueDistribution");
        Assert.Equal("PROVIDED", cols[0].GetProperty("valueDistributionStatus").GetString());
        Assert.Equal(1000, d.GetProperty("validCount").GetInt64());
        Assert.Equal(0, d.GetProperty("missingCount").GetInt64());
        Assert.Equal(6, d.GetProperty("distinctCount").GetInt64());
        Assert.Equal(2, d.GetProperty("topValues").GetArrayLength());
        Assert.Equal("KO", d.GetProperty("topValues")[0].GetProperty("value").GetString());
        Assert.Equal(931, d.GetProperty("topValues")[0].GetProperty("count").GetInt64());
        Assert.Equal(44, d.GetProperty("otherCount").GetInt64());
        Assert.Equal(System.Text.Json.JsonValueKind.Null, cols[1].GetProperty("valueDistribution").ValueKind);
        Assert.Equal("EXCLUDED_PERSONAL_DATA", cols[2].GetProperty("valueDistributionStatus").GetString());
        Assert.Equal(System.Text.Json.JsonValueKind.Null, cols[2].GetProperty("valueDistribution").ValueKind);
    }

    [Fact] public async Task DQ_리뷰는_상태와_결정을_합치고_격리_칸은_비운다()
    {
        var meta = new MetaResults([Col(A, 1, "고객ID", "bigint", 100, 100, "1", "100"), Col(B, 1, "상담ID", "string", 50, 50, "A1", "Z9")],
            [Run(A, "dqa", 1, T0.AddMinutes(5)), Run(B, "dqb", 1, null)], [Rule(A, "dqa", "FORMAT", 30), Rule(A, "dqa", "REQUIRED", 7)]);
        var batch = await Confirmed("결과사G", "running", meta);
        var r = await Get("admin", $"/api/batches/{batch}/dq-review");
        var a = r.GetProperty("files").EnumerateArray().First(x => x.GetProperty("id").GetString() == A);
        var b = r.GetProperty("files").EnumerateArray().First(x => x.GetProperty("id").GetString() == B);
        Assert.Equal("승인 대기", a.GetProperty("status").GetString());
        Assert.Equal("검사 중", b.GetProperty("status").GetString());
        Assert.Equal(JsonValueKind.Null, a.GetProperty("ok").ValueKind);
        Assert.Equal("dqa", a.GetProperty("runId").GetString());
        Assert.Equal(["FORMAT", "REQUIRED"], a.GetProperty("ruleBars").EnumerateArray().Select(x => x.GetProperty("title").GetString()).ToArray());
        Assert.Contains("남은 파일 1개", r.GetProperty("waitingText").GetString());

        // 2026-11-20(금) [승인과 반영을 나눠서] silver 결정은 승인됨까지만 만들고 Silver 반영은 따로 시작한다
        Assert.Equal(HttpStatusCode.NoContent, (await As("admin").PostAsJsonAsync($"/api/batches/{batch}/dq-review/decisions", new { fileIds = new[] { A }, decision = "silver" })).StatusCode);
        r = await Get("admin", $"/api/batches/{batch}/dq-review");
        Assert.Equal("승인됨", r.GetProperty("files").EnumerateArray().First(x => x.GetProperty("id").GetString() == A).GetProperty("status").GetString());

        Assert.Equal(HttpStatusCode.NoContent, (await As("admin").PostAsJsonAsync($"/api/batches/{batch}/dq-review/decisions/undo", new { fileIds = new[] { A } })).StatusCode);
        r = await Get("admin", $"/api/batches/{batch}/dq-review");
        Assert.Equal("승인 대기", r.GetProperty("files").EnumerateArray().First(x => x.GetProperty("id").GetString() == A).GetProperty("status").GetString());
    }

    string StatusOf(JsonElement review, string id) => review.GetProperty("files").EnumerateArray().First(x => x.GetProperty("id").GetString() == id).GetProperty("status").GetString()!;

    // 2026-11-20(금) [승인한 파일만 Silver에 반영하려고] 반영 시작 조건 · 상태 따라가기 · 되돌리기 막기 · 실패 뒤 다시 시작 시험 추가
    [Fact] public async Task Silver_반영은_승인한_파일만_시작하고_상태를_따라간다()
    {
        var meta = new MetaResults([Col(A, 1, "고객ID", "bigint", 100, 100, "1", "100"), Col(B, 1, "상담ID", "string", 50, 50, "A1", "Z9")],
            [Run(A, "dqa", 1, T0.AddMinutes(5)), Run(B, "dqb", 1, T0.AddMinutes(6))], [Rule(A, "dqa", "FORMAT", 3), Rule(B, "dqb", "FORMAT", 1, 50)]);
        var batch = await Confirmed("결과사S", "succeeded", meta);
        var admin = As("admin");
        var load = (params string[] ids) => admin.PostAsJsonAsync($"/api/batches/{batch}/dq-review/silver-load", new { fileIds = ids });
        var n = f.Fabric.SilverStarts;

        Assert.Equal(HttpStatusCode.Conflict, (await load(A)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await load()).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await As("viewer").PostAsJsonAsync($"/api/batches/{batch}/dq-review/silver-load", new { fileIds = new[] { A } })).StatusCode);
        Assert.Equal(n, f.Fabric.SilverStarts);

        await admin.PostAsJsonAsync($"/api/batches/{batch}/dq-review/decisions", new { fileIds = new[] { A, B }, decision = "silver" });
        f.Fabric.SilverStatus[n + 1] = "failed";
        Assert.Equal(HttpStatusCode.Accepted, (await load(A)).StatusCode);
        Assert.Equal(batch, f.Fabric.LastSilverBatch);
        Assert.Equal([A], f.Fabric.LastSilverFileIds);
        var r = await Get("admin", $"/api/batches/{batch}/dq-review");
        Assert.Equal("Silver 반영 실패", StatusOf(r, A));
        Assert.Equal("승인됨", StatusOf(r, B));

        f.Fabric.SilverStatus[n + 2] = "running";
        Assert.Equal(HttpStatusCode.Accepted, (await load(A)).StatusCode);
        Assert.Equal("Silver 반영 중", StatusOf(await Get("admin", $"/api/batches/{batch}/dq-review"), A));
        Assert.Equal(HttpStatusCode.Conflict, (await load(A)).StatusCode);
        Assert.Equal(n + 2, f.Fabric.SilverStarts);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync($"/api/batches/{batch}/dq-review/decisions/undo", new { fileIds = new[] { A } })).StatusCode);

        f.Fabric.SilverStatus[n + 3] = "succeeded";
        Assert.Equal(HttpStatusCode.Accepted, (await load(B)).StatusCode);
        r = await Get("admin", $"/api/batches/{batch}/dq-review");
        Assert.Equal("Silver 반영 완료", StatusOf(r, B));
        Assert.Equal("Silver 반영 중", StatusOf(r, A));
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync($"/api/batches/{batch}/dq-review/decisions/undo", new { fileIds = new[] { B } })).StatusCode);
    }

    [Fact] public async Task Silver_적재_설정이_없거나_시작에_실패하면_기록을_남기지_않는다()
    {
        var meta = new MetaResults([Col(A, 1, "고객ID", "bigint", 100, 100, "1", "100")], [Run(A, "dqa", 1, T0.AddMinutes(5))], [Rule(A, "dqa", "FORMAT", 3)]);
        var batch = await Confirmed("결과사T", "succeeded", meta);
        var admin = As("admin");
        await admin.PostAsJsonAsync($"/api/batches/{batch}/dq-review/decisions", new { fileIds = new[] { A }, decision = "silver" });

        f.Fabric.SilverNotConfigured = true;
        var res = await admin.PostAsJsonAsync($"/api/batches/{batch}/dq-review/silver-load", new { fileIds = new[] { A } });
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
        Assert.Equal("SILVER_NOT_CONFIGURED", JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement.GetProperty("code").GetString());
        f.Fabric.SilverNotConfigured = false;

        f.Fabric.SilverFail = true;
        Assert.Equal(HttpStatusCode.BadGateway, (await admin.PostAsJsonAsync($"/api/batches/{batch}/dq-review/silver-load", new { fileIds = new[] { A } })).StatusCode);
        f.Fabric.SilverFail = false;

        // 시작 기록이 없으니 아직 승인됨이고 되돌릴 수 있다
        Assert.Equal("승인됨", StatusOf(await Get("admin", $"/api/batches/{batch}/dq-review"), A));
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsJsonAsync($"/api/batches/{batch}/dq-review/decisions/undo", new { fileIds = new[] { A } })).StatusCode);
    }

    [Fact] public async Task META가_반영됨으로_알려주면_Silver_반영_완료로_보인다()
    {
        var published = new DqRunRow("dqa", 1, A, "technical", "succeeded", T0, T0.AddMinutes(5), null, null, "PUBLISHED");
        var meta = new MetaResults([Col(A, 1, "고객ID", "bigint", 100, 100, "1", "100")], [published], [Rule(A, "dqa", "FORMAT", 3)]);
        var batch = await Confirmed("결과사U", "succeeded", meta);
        Assert.Equal("Silver 반영 완료", StatusOf(await Get("admin", $"/api/batches/{batch}/dq-review"), A));
    }

    [Fact] public async Task 실패한_DQ_실행은_검사_실패로_보인다()
    {
        var meta = new MetaResults([Col(A, 1, "고객ID", "bigint", 100, 100, "1", "100")], [Run(A, "dqa", 1, T0.AddMinutes(5), "failed", "Technical_dq")], []);
        var batch = await Confirmed("결과사H", "failed", meta);
        var r = await Get("admin", $"/api/batches/{batch}/dq-review");
        Assert.Equal("검사 실패", r.GetProperty("files").EnumerateArray().First(x => x.GetProperty("id").GetString() == A).GetProperty("status").GetString());
    }

    [Fact] public async Task META_설정이_없으면_404이고_회원사는_읽을_수_없다()
    {
        var batch = await Confirmed("결과사I", "succeeded", Done());
        f.Meta.Results = null;
        var res = await As("admin").GetAsync($"/api/batches/{batch}/profiling");
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        f.Meta.Results = Done();
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester").GetAsync($"/api/batches/{batch}/profiling")).StatusCode);
    }
}
