// 2026-11-22(일) [매핑 승인 장부가 승인 · 반려 · 되돌림 · 재전송 규칙대로 동작하는지 확인하려고] 테스트 추가
using System.Net;
using System.Net.Http.Json;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Endpoints;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Maps.Api.Tests;

public class MappingLedgerTests
{
    static readonly MappingBinding Bind = new("r1", "rf1", "t1", "tf1");
    static readonly Guid Batch = Guid.NewGuid();

    static MapsDbContext NewDb() =>
        new(new DbContextOptionsBuilder<MapsDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    static MappingDecisionBody Body(string decision = "approve", string requestId = "req-1", string column = "c1",
        string? mappingType = "DIRECT", string? processType = "COPY", string? selection = null, string? reason = null,
        string? targetTable = "TB_CUSTOMER", string result = "r1", string target = "t1") =>
        new(decision, requestId, new("SYS", "T1", column), targetTable, mappingType, processType,
            SelectionKind: selection, OverrideReason: reason, ResultVersion: result, TargetVersion: target);

    [Fact] public async Task 승인하면_이력과_승인_내용이_함께_저장된다()
    {
        using var db = NewDb();
        var r = await new MappingLedger(db).DecideAsync(Batch, "CUST_NM", Body(), Bind, "admin", default);
        Assert.Equal(LedgerOutcome.Saved, r.Outcome);
        var a = await db.MappingApprovals.SingleAsync();
        var d = await db.Decisions.SingleAsync();
        Assert.Equal(d.Id, a.DecisionId);
        Assert.Equal("승인", d.Action);
        Assert.Equal("AI 매핑", d.Stage);
        Assert.Equal("SYS/T1/c1", d.Target);
        Assert.Equal("TB_CUSTOMER", a.TargetTableId);
        Assert.Equal("CUST_NM", a.TargetColumnId);
        Assert.Equal("recommended", a.SelectionKind);
        Assert.Equal(("r1", "rf1", "t1", "tf1"), (a.ResultVersion, a.ResultFingerprint, a.TargetVersion, a.TargetFingerprint));
        Assert.Equal("admin", a.RequestedBy);
    }

    [Fact] public async Task 반려도_기록되고_다시_결정하려면_되돌려야_한다()
    {
        using var db = NewDb();
        var l = new MappingLedger(db);
        Assert.Equal(LedgerOutcome.Saved, (await l.DecideAsync(Batch, "CUST_NM", Body("reject", mappingType: null, processType: null), Bind, "admin", default)).Outcome);
        Assert.Equal("반려", (await db.Decisions.SingleAsync()).Action);
        Assert.Equal(LedgerOutcome.AlreadyDecided, (await l.DecideAsync(Batch, "CUST_NM", Body("approve", "req-2"), Bind, "admin", default)).Outcome);
        Assert.Single(db.MappingApprovals);
    }

    [Fact] public async Task 제외_항목은_타겟을_비워서_저장한다()
    {
        using var db = NewDb();
        var r = await new MappingLedger(db).DecideAsync(Batch, "ignored", Body(mappingType: "EXCLUDE", processType: "NONE", targetTable: "TB_X"), Bind, "admin", default);
        Assert.Equal(LedgerOutcome.Saved, r.Outcome);
        var a = await db.MappingApprovals.SingleAsync();
        Assert.Null(a.TargetTableId);
        Assert.Null(a.TargetColumnId);
        Assert.Equal("이행 제외", (await db.Decisions.SingleAsync()).Note);
    }

    [Fact] public async Task 추천을_고치면_사유가_필수다()
    {
        using var db = NewDb();
        var l = new MappingLedger(db);
        Assert.Equal(LedgerOutcome.Invalid, (await l.DecideAsync(Batch, "C", Body(selection: "reviewer_override"), Bind, "admin", default)).Outcome);
        Assert.Equal(LedgerOutcome.Saved, (await l.DecideAsync(Batch, "C", Body(selection: "reviewer_override", reason: "고객 요청"), Bind, "admin", default)).Outcome);
        Assert.Equal("고객 요청", (await db.MappingApprovals.SingleAsync()).OverrideReason);
    }

    [Theory]
    [InlineData("", "DIRECT", "COPY", "TB")]
    [InlineData("req", "BAD", "COPY", "TB")]
    [InlineData("req", "DIRECT", "BAD", "TB")]
    [InlineData("req", null, "COPY", "TB")]
    [InlineData("req", "DIRECT", null, "TB")]
    [InlineData("req", "DIRECT", "COPY", null)]
    public async Task 잘못된_승인_요청은_저장하지_않는다(string requestId, string? mt, string? pt, string? tt)
    {
        using var db = NewDb();
        var r = await new MappingLedger(db).DecideAsync(Batch, "C", Body(requestId: requestId, mappingType: mt, processType: pt, targetTable: tt), Bind, "admin", default);
        Assert.Equal(LedgerOutcome.Invalid, r.Outcome);
        Assert.Empty(db.Decisions);
        Assert.Empty(db.MappingApprovals);
    }

    [Fact] public async Task 원본_컬럼_식별자가_없으면_거부한다()
    {
        using var db = NewDb();
        var r = await new MappingLedger(db).DecideAsync(Batch, "C", Body() with { Source = null }, Bind, "admin", default);
        Assert.Equal(LedgerOutcome.Invalid, r.Outcome);
    }

    [Fact] public async Task 판본이_바뀌었으면_저장하지_않는다()
    {
        using var db = NewDb();
        var l = new MappingLedger(db);
        Assert.Equal(LedgerOutcome.Stale, (await l.DecideAsync(Batch, "C", Body(result: "old"), Bind, "admin", default)).Outcome);
        Assert.Equal(LedgerOutcome.Stale, (await l.DecideAsync(Batch, "C", Body(target: "old"), Bind, "admin", default)).Outcome);
        Assert.Empty(db.Decisions);
    }

    [Fact] public async Task 같은_요청을_다시_보내면_새로_저장하지_않고_같은_결과를_돌려준다()
    {
        using var db = NewDb();
        var l = new MappingLedger(db);
        var first = await l.DecideAsync(Batch, "C", Body(), Bind, "admin", default);
        var again = await l.DecideAsync(Batch, "C", Body(), Bind, "admin", default);
        Assert.Equal(LedgerOutcome.Replayed, again.Outcome);
        Assert.Equal(first.DecisionId, again.DecisionId);
        Assert.Single(db.Decisions);
        Assert.Single(db.MappingApprovals);
    }

    [Fact] public async Task 같은_requestId로_다른_내용을_보내면_충돌이다()
    {
        using var db = NewDb();
        var l = new MappingLedger(db);
        await l.DecideAsync(Batch, "C", Body(), Bind, "admin", default);
        var r = await l.DecideAsync(Batch, "C", Body("reject", mappingType: null, processType: null), Bind, "admin", default);
        Assert.Equal(LedgerOutcome.RequestConflict, r.Outcome);
        Assert.Single(db.Decisions);
    }

    [Fact] public async Task 다른_사용자의_같은_requestId는_별개_요청이다()
    {
        using var db = NewDb();
        var l = new MappingLedger(db);
        await l.DecideAsync(Batch, "C1", Body(column: "c1"), Bind, "a", default);
        Assert.Equal(LedgerOutcome.Saved, (await l.DecideAsync(Batch, "C2", Body(column: "c2"), Bind, "b", default)).Outcome);
    }

    [Fact] public async Task 되돌리면_다시_결정할_수_있고_두_번_되돌릴_수는_없다()
    {
        using var db = NewDb();
        var l = new MappingLedger(db);
        var first = await l.DecideAsync(Batch, "C", Body(), Bind, "admin", default);
        var undo = await l.UndoAsync(Batch, first.DecisionId!.Value, "admin", default);
        Assert.Equal(LedgerOutcome.Saved, undo.Outcome);
        var original = await db.Decisions.SingleAsync(d => d.Id == first.DecisionId);
        Assert.Equal(undo.DecisionId, original.RevertedByDecisionId);
        Assert.Equal("되돌림", (await db.Decisions.SingleAsync(d => d.Id == undo.DecisionId)).Action);

        Assert.Equal(LedgerOutcome.AlreadyUndone, (await l.UndoAsync(Batch, first.DecisionId.Value, "admin", default)).Outcome);
        Assert.Equal(LedgerOutcome.AlreadyUndone, (await l.UndoAsync(Batch, undo.DecisionId!.Value, "admin", default)).Outcome);
        Assert.Equal(LedgerOutcome.Saved, (await l.DecideAsync(Batch, "C", Body("approve", "req-2"), Bind, "admin", default)).Outcome);
        Assert.Equal(2, db.MappingApprovals.Count());
        Assert.Equal(3, db.Decisions.Count());
    }

    [Fact] public async Task 없는_결정이나_다른_단계_결정은_되돌릴_수_없다()
    {
        using var db = NewDb();
        var other = new Decision { BatchId = Batch, Stage = "DQ 리뷰", Action = "승인", Target = "f1", Actor = "a" };
        db.Decisions.Add(other);
        await db.SaveChangesAsync();
        var l = new MappingLedger(db);
        Assert.Equal(LedgerOutcome.NotFound, (await l.UndoAsync(Batch, Guid.NewGuid(), "admin", default)).Outcome);
        Assert.Equal(LedgerOutcome.NotFound, (await l.UndoAsync(Batch, other.Id, "admin", default)).Outcome);
    }

    static SureCandidate Sure(string column, string target = "CUST_NM") => new("SYS", "T1", column, target, "TB_CUSTOMER", "DIRECT", "COPY");
    static MappingReviewScope BulkScope(string secondType = "STRING") => new("SYS", "T1", "SOURCE",
        [new("c1", "A", "STRING", null), new("c2", "B", "DATE", null), new("c3", "C", "STRING", null)],
        [new("TB_CUSTOMER", "A", "A", "VARCHAR(20)", true), new("TB_CUSTOMER", "B", "B", secondType, false),
            new("TB_CUSTOMER", "C", "C", "STRING", false)],
        [new("c1", "TB_CUSTOMER", "A", "rule"), new("c2", "TB_CUSTOMER", "B", "rule"),
            new("c3", "TB_CUSTOMER", "C", "rule")]);

    [Fact] public async Task 일괄_승인은_결정을_한_번에_저장하고_decisionId_하나로_되돌린다()
    {
        using var db = NewDb();
        var l = new MappingLedger(db);
        var r = await l.BulkApproveAsync(Batch, "all", [Sure("c1", "A"), Sure("c2", "B"), Sure("c3", "C")], Bind, BulkScope(), "admin", default);
        Assert.Equal(LedgerOutcome.Saved, r.Outcome);
        Assert.Equal(["A", "B", "C"], r.TargetIds);
        Assert.Equal(3, await db.MappingApprovals.CountAsync(a => a.BulkDecisionId == r.DecisionId));
        Assert.Equal(4, await db.Decisions.CountAsync());
        Assert.Equal("일괄 승인", (await db.Decisions.SingleAsync(d => d.Id == r.DecisionId)).Action);

        Assert.Equal(LedgerOutcome.Saved, (await l.UndoAsync(Batch, r.DecisionId!.Value, "admin", default)).Outcome);
        Assert.Empty(await db.Decisions.Where(d => d.Action != "되돌림" && d.RevertedByDecisionId == null).ToListAsync());
        Assert.Equal(LedgerOutcome.AlreadyUndone, (await l.UndoAsync(Batch, r.DecisionId.Value, "admin", default)).Outcome);
        Assert.Equal(LedgerOutcome.Saved, (await l.DecideAsync(Batch, "A", Body(column: "c1"), Bind, "admin", default)).Outcome);
    }

    [Fact] public async Task 일괄_승인은_이미_결정한_컬럼을_건너뛰고_대상이_없으면_빈_결과다()
    {
        using var db = NewDb();
        var l = new MappingLedger(db);
        await l.DecideAsync(Batch, "A", Body(column: "c1"), Bind, "admin", default);
        var r = await l.BulkApproveAsync(Batch, "all", [Sure("c1", "A"), Sure("c2", "B"), Sure("c2", "B")], Bind, BulkScope(), "admin", default);
        Assert.Equal(["B"], r.TargetIds);
        var empty = await l.BulkApproveAsync(Batch, "all", [Sure("c1", "A"), Sure("c2", "B")], Bind, BulkScope(), "admin", default);
        Assert.Equal(LedgerOutcome.Saved, empty.Outcome);
        Assert.Null(empty.DecisionId);
        Assert.Empty(empty.TargetIds!);
        Assert.Equal(3, await db.Decisions.CountAsync());
    }

    [Fact] public async Task 일괄_승인_후보_중_잘못된_것이_있으면_전체를_저장하지_않는다()
    {
        using var db = NewDb();
        var bad = Sure("c2", "B") with { MappingType = "BAD" };
        var r = await new MappingLedger(db).BulkApproveAsync(Batch, "all", [Sure("c1", "A"), bad], Bind, BulkScope(), "admin", default);
        Assert.Equal(LedgerOutcome.Invalid, r.Outcome);
        Assert.Empty(db.Decisions);
        Assert.Empty(db.MappingApprovals);
    }

    [Fact] public async Task 일괄_승인에_속한_결정_하나만_먼저_되돌려도_나머지는_유지된다()
    {
        using var db = NewDb();
        var l = new MappingLedger(db);
        var r = await l.BulkApproveAsync(Batch, "all", [Sure("c1", "A"), Sure("c2", "B")], Bind, BulkScope(), "admin", default);
        var child = await db.Decisions.FirstAsync(d => d.Action == "승인" && d.Target == "SYS/T1/c1");
        Assert.Equal(LedgerOutcome.Saved, (await l.UndoAsync(Batch, child.Id, "admin", default)).Outcome);
        Assert.Equal(LedgerOutcome.Saved, (await l.UndoAsync(Batch, r.DecisionId!.Value, "admin", default)).Outcome);
        Assert.Empty(await db.Decisions.Where(d => d.Action != "되돌림" && d.RevertedByDecisionId == null).ToListAsync());
    }

    [Fact]
    public async Task Explicit_remaining_exclusion_preserves_approved_links_and_rejects_stale_inventory()
    {
        using var db = NewDb();
        var ledger = new MappingLedger(db);
        var approved = await ledger.DecideAsync(Batch, "A", Body(), Bind, "admin", default);
        var scope = new MappingReviewScope("SYS", "T1", "SOURCE", [new("c1", "A", "STRING", "STRING"),
            new("c2", "B", "STRING", "STRING"), new("c3", "C", "STRING", "STRING")],
            [new("TB_CUSTOMER", "A", "A", "VARCHAR(50)", true)], []);
        var body = new ExcludeRemainingBody("r1", "rf1", "t1", "tf1", ["c2", "c3"],
            [approved.DecisionId!.Value], "Unused by confirmed target");
        Assert.Equal(LedgerOutcome.Stale, (await ledger.ExcludeRemainingAsync(Batch,
            body with { SourceColumnIds = ["c2"] }, scope, Bind, "admin", default)).Outcome);
        Assert.Single(db.MappingApprovals);
        Assert.Equal(LedgerOutcome.Saved, (await ledger.ExcludeRemainingAsync(Batch, body, scope, Bind, "admin", default)).Outcome);
        Assert.Equal(3, await db.MappingApprovals.CountAsync());
        Assert.All(await db.MappingApprovals.Where(a => a.SourceColumnId != "c1").ToListAsync(), a =>
        {
            Assert.Equal("EXCLUDE", a.MappingType);
            Assert.Equal("NONE", a.ProcessType);
            Assert.Null(a.TargetColumnId);
            Assert.Null(a.TargetTableId);
        });
        Assert.Equal(LedgerOutcome.Stale, (await ledger.ExcludeRemainingAsync(Batch, body, scope, Bind, "admin", default)).Outcome);
    }

    [Fact]
    public async Task Complete_review_saves_all_drafts_together_without_changing_existing_decisions()
    {
        using var db = NewDb();
        var ledger = new MappingLedger(db);
        var scope = new MappingReviewScope("SYS", "T1", "SOURCE",
            [new("c1", "A", "STRING", "STRING"), new("c2", "B", "STRING", "STRING"),
             new("c3", "C", "STRING", "STRING")],
            [new("TB_CUSTOMER", "A", "A", "VARCHAR(50)", true),
             new("TB_CUSTOMER", "B", "B", "VARCHAR(50)", false)], []);
        var first = await ledger.DecideAsync(Batch, "A", Body(), Bind, "admin", default);
        var second = Body(requestId: Guid.NewGuid().ToString("D"), column: "c2",
            selection: "reviewer_override", reason: "Confirmed");
        var excluded = Body(requestId: Guid.NewGuid().ToString("D"), column: "c3", mappingType: "EXCLUDE",
            processType: "NONE", selection: "reviewer_override", reason: "Unused", targetTable: null);
        var body = new CompleteMappingReviewBody("r1", "rf1", "t1", "tf1", [first.DecisionId!.Value],
            [new("B", second), new("c3", excluded)]);
        Assert.Equal(LedgerOutcome.Stale, (await ledger.CompleteReviewAsync(Batch,
            body with { ExpectedDecisionIds = [] }, scope, Bind, "admin", default)).Outcome);
        Assert.Equal(LedgerOutcome.Invalid, (await ledger.CompleteReviewAsync(Batch,
            body with { Items = [new("B", second)] }, scope, Bind, "admin", default)).Outcome);
        Assert.Equal(LedgerOutcome.Invalid, (await ledger.CompleteReviewAsync(Batch,
            body with { Items = [new("A", second with { MappingType = "RENAME" }), new("c3", excluded)] },
            scope, Bind, "admin", default)).Outcome);
        var dateScope = scope with { Targets = [scope.Targets[0], scope.Targets[1] with { DataType = "DATE" }] };
        Assert.Equal(LedgerOutcome.Invalid, (await ledger.CompleteReviewAsync(Batch, body, dateScope, Bind, "admin", default)).Outcome);
        Assert.Single(db.MappingApprovals);
        Assert.Single(db.Decisions);
        var dateRule = second with { MappingType = "TRANSFORM", ProcessType = "FORMAT",
            TransformationRule = """{"op":"parse_date","args":{}}""" };
        var pending = body with { Items = [new("B", dateRule), new("c3", excluded)] };
        Assert.Equal(LedgerOutcome.Saved, (await ledger.CompleteReviewAsync(Batch, pending, dateScope, Bind, "admin", default)).Outcome);
        Assert.Equal(dateRule.TransformationRule, (await db.MappingApprovals.SingleAsync(a => a.SourceColumnId == "c2")).TransformationRule);
        Assert.Equal(3, await db.MappingApprovals.CountAsync());
        Assert.Equal(3, await db.Decisions.CountAsync());
        Assert.Equal("EXCLUDE", (await db.MappingApprovals.SingleAsync(a => a.SourceColumnId == "c3")).MappingType);
        Assert.Equal(LedgerOutcome.Stale, (await ledger.CompleteReviewAsync(Batch, body, scope, Bind, "admin", default)).Outcome);
    }

    public class AllowFactory : WebApplicationFactory<Program>
    {
        public class Fake : IMappingAuthority
        {
            public bool Allowed = true;
            public Dictionary<Guid, MappingReviewScope?> Scopes { get; } = new();
            static readonly MappingReviewScope SingleScope = new("SYS", "T1", "SOURCE",
                [new("c1", "CUST_NM", "STRING", null)],
                [new("TB_CUSTOMER", "CUST_NM", "CUST_NM", "STRING", false)],
                [new("c1", "TB_CUSTOMER", "CUST_NM", "rule")]);
            public Task<MappingAuthorityResult> CheckAsync(Guid batchId, CancellationToken ct) =>
                Task.FromResult(new MappingAuthorityResult(Allowed, Allowed ? Bind : null, Scopes.GetValueOrDefault(batchId, SingleScope)));
        }

        public class FakeSource : IMappingCandidateSource
        {
            public IReadOnlyList<SureCandidate>? Candidates;
            public Task<IReadOnlyList<SureCandidate>?> GetSureAsync(Guid batchId, string scope, string? tableId, CancellationToken ct) => Task.FromResult(Candidates);
        }

        public Fake Authority { get; } = new();
        public FakeSource Source { get; } = new();
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("ledger-api"));
                s.AddSingleton<IMappingAuthority>(Authority);
                s.AddSingleton<IMappingCandidateSource>(Source);
            });
    }

    public class ApiTests(AllowFactory f) : IClassFixture<AllowFactory>
    {
        HttpClient As(string role)
        {
            var c = f.CreateClient();
            c.DefaultRequestHeaders.Add("X-Dev-Role", role);
            return c;
        }

        async Task<Guid> NewBatchAsync()
        {
            using var scope = f.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            var b = new Batch { RunId = "L" + Guid.NewGuid().ToString("N")[..20], CompanyId = Guid.NewGuid(), CreatedBy = "t", StartedAt = DateTime.UtcNow };
            db.Batches.Add(b);
            await db.SaveChangesAsync();
            return b.Id;
        }

        static object Payload(string decision = "approve", string requestId = "r-1") => new
        {
            decision, requestId, source = new { systemId = "SYS", tableId = "T1", columnId = "c1" },
            targetTableId = "TB_CUSTOMER", mappingType = "DIRECT", processType = "COPY",
            resultVersion = "r1", targetVersion = "t1",
        };

        [Fact] public async Task 관리자는_승인하고_되돌릴_수_있다()
        {
            f.Authority.Allowed = true;
            var id = await NewBatchAsync();
            var a = As("admin");
            Assert.Equal(HttpStatusCode.NoContent, (await a.PostAsJsonAsync($"/api/batches/{id}/mapping/CUST_NM/decision", Payload())).StatusCode);
            Assert.Equal(HttpStatusCode.NoContent, (await a.PostAsJsonAsync($"/api/batches/{id}/mapping/CUST_NM/decision", Payload())).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await a.PostAsJsonAsync($"/api/batches/{id}/mapping/CUST_NM/decision", Payload("approve", "r-2"))).StatusCode);

            using var scope = f.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            var d = await db.Decisions.AsNoTracking().SingleAsync(x => x.BatchId == id);
            Assert.Equal(HttpStatusCode.NoContent, (await a.PostAsync($"/api/batches/{id}/decisions/{d.Id}/undo", null)).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await a.PostAsync($"/api/batches/{id}/decisions/{d.Id}/undo", null)).StatusCode);
            Assert.Equal(HttpStatusCode.NoContent, (await a.PostAsJsonAsync($"/api/batches/{id}/mapping/CUST_NM/decision", Payload("approve", "r-3"))).StatusCode);
        }

        [Fact] public async Task 판본이_다르면_409와_코드를_돌려준다()
        {
            f.Authority.Allowed = true;
            var id = await NewBatchAsync();
            var r = await As("admin").PostAsJsonAsync($"/api/batches/{id}/mapping/CUST_NM/decision",
                new { decision = "approve", requestId = "s-1", source = new { systemId = "SYS", tableId = "T1", columnId = "c1" }, targetTableId = "TB", mappingType = "DIRECT", processType = "COPY", resultVersion = "old", targetVersion = "t1" });
            Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
            Assert.Contains("AI_MAPPING_STALE_VERSION", await r.Content.ReadAsStringAsync());
        }

        [Fact] public async Task 입력이_잘못되면_400이다()
        {
            f.Authority.Allowed = true;
            var id = await NewBatchAsync();
            var r = await As("admin").PostAsJsonAsync($"/api/batches/{id}/mapping/CUST_NM/decision",
                new { decision = "approve", resultVersion = "r1", targetVersion = "t1" });
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        }

        [Fact] public async Task 조회자와_회원사_계정은_쓸_수_없다()
        {
            f.Authority.Allowed = true;
            var id = await NewBatchAsync();
            Assert.Equal(HttpStatusCode.Forbidden, (await As("viewer").PostAsJsonAsync($"/api/batches/{id}/mapping/CUST_NM/decision", Payload())).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await As("requester").PostAsJsonAsync($"/api/batches/{id}/mapping/CUST_NM/decision", Payload())).StatusCode);
        }

        [Fact] public async Task 권한_검사가_막으면_저장하지_않고_409다()
        {
            f.Authority.Allowed = false;
            var id = await NewBatchAsync();
            var r = await As("admin").PostAsJsonAsync($"/api/batches/{id}/mapping/CUST_NM/decision", Payload());
            Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
            Assert.Contains("AI_MAPPING_AUTHORITY_REQUIRED", await r.Content.ReadAsStringAsync());
            using var scope = f.Services.CreateScope();
            Assert.False(await scope.ServiceProvider.GetRequiredService<MapsDbContext>().Decisions.AnyAsync(x => x.BatchId == id));
        }
        [Fact] public async Task 일괄_승인과_되돌림이_API로_동작한다()
        {
            f.Authority.Allowed = true;
            f.Source.Candidates = [Sure("c1", "A"), Sure("c2", "B")];
            var id = await NewBatchAsync();
            f.Authority.Scopes[id] = BulkScope();
            var a = As("admin");
            var r = await a.PostAsJsonAsync($"/api/batches/{id}/mapping/approve-sure", new { scope = "all" });
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            var json = System.Text.Json.JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;
            Assert.Equal(2, json.GetProperty("approvedCount").GetInt32());
            Assert.Equal("r1", json.GetProperty("resultVersion").GetString());
            var bulkId = json.GetProperty("decisionId").GetGuid();
            Assert.Equal(HttpStatusCode.NoContent, (await a.PostAsync($"/api/batches/{id}/decisions/{bulkId}/undo", null)).StatusCode);
            var again = await a.PostAsJsonAsync($"/api/batches/{id}/mapping/approve-sure", new { scope = "table", tableId = "T1" });
            Assert.Equal(HttpStatusCode.OK, again.StatusCode);
        }

        [Fact]
        public async Task Bulk_approval_requires_verified_types_and_rejects_an_incompatible_copy_atomically()
        {
            f.Authority.Allowed = true;
            f.Source.Candidates = [Sure("c1", "A"), Sure("c2", "B")];
            var id = await NewBatchAsync();
            using var admin = As("admin");
            var route = $"/api/batches/{id}/mapping/approve-sure";
            f.Authority.Scopes[id] = null;
            Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync(route, new { scope = "all" })).StatusCode);
            f.Authority.Scopes[id] = BulkScope("DATE");
            Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync(route, new { scope = "all" })).StatusCode);
            using var scope = f.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            Assert.False(await db.MappingApprovals.AnyAsync(x => x.BatchId == id));
            Assert.False(await db.Decisions.AnyAsync(x => x.BatchId == id));
        }

        // 2026-11-23(월) [유리님이 0건 처리를 확정해서] 대상이 0건이면 승인 0건으로 응답하고 기록을 만들지 않는지 API 테스트 추가
        [Fact] public async Task 일괄_승인_대상이_0건이면_0건으로_응답하고_기록을_만들지_않는다()
        {
            f.Authority.Allowed = true;
            f.Source.Candidates = [];
            var id = await NewBatchAsync();
            var r = await As("admin").PostAsJsonAsync($"/api/batches/{id}/mapping/approve-sure", new { scope = "all" });
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            var json = System.Text.Json.JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;
            Assert.Equal(0, json.GetProperty("approvedCount").GetInt32());
            Assert.Equal(System.Text.Json.JsonValueKind.Null, json.GetProperty("decisionId").ValueKind);
            using var scope = f.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            Assert.False(await db.Decisions.AnyAsync(x => x.BatchId == id));
            Assert.False(await db.MappingApprovals.AnyAsync(x => x.BatchId == id));
        }

        [Fact] public async Task 일괄_승인은_AI_결과가_없으면_503이고_조회자는_403이다()
        {
            f.Authority.Allowed = true;
            f.Source.Candidates = null;
            var id = await NewBatchAsync();
            Assert.Equal(HttpStatusCode.ServiceUnavailable, (await As("admin").PostAsJsonAsync($"/api/batches/{id}/mapping/approve-sure", new { scope = "all" })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await As("viewer").PostAsJsonAsync($"/api/batches/{id}/mapping/approve-sure", new { scope = "all" })).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await As("admin").PostAsJsonAsync($"/api/batches/{id}/mapping/approve-sure", new { scope = "table" })).StatusCode);
        }
    }
}
