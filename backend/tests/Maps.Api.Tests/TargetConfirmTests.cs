// 2026-11-23(월) [타겟 구조 지문이 AI 코드와 같은지, 확정 · 취소 API가 계약대로 동작하는지 확인하려고] 테스트 추가
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Maps.Api.Tests;

public class TargetConfirmTests
{
    static TargetColumnDoc Col(string id, string name, string type, string term) => new(id, name, type, term);

    // 유리님이 보낸 합성 샘플(maps_target_fingerprint_samples.zip)의 structure와 fingerprints.txt 값
    static readonly TargetStructure Sample1 = new("target-v1", [new("target-contact", "합성연락대상", [
        Col("customer-name", "고객명", "string", "t-customer-name"),
        Col("cash-amount", "현금잔액금액", "decimal", "t-cash-balance"),
        Col("callback-reservation", "콜백예약여부", "string", "t-callback-reservation")])]);
    static readonly TargetStructure Sample2 = new("target-v2", [new("target-claim", "합성청구내역", [
        Col("claim-amount", "청구급부금액", "decimal", "t-claim-benefit"),
        Col("current-balance", "현금잔액금액", "decimal", "t-cash-balance")])]);
    static readonly TargetStructure Sample3 = new("target-v3", [
        new("target-profile", "합성고객프로필", [
            Col("profile-name", "고객명", "string", "t-customer-name"),
            Col("profile-callback", "콜백예약여부", "string", "t-callback-reservation")]),
        new("target-ledger", "합성금액정보", [
            Col("ledger-balance", "현금잔액금액", "decimal", "t-cash-balance"),
            Col("ledger-claim", "청구급부금액", "decimal", "t-claim-benefit")])]);

    [Theory]
    [InlineData(1, "601988d5fee1fbc319ed07d46d3ab706c60234389825ef641a55bd4c0f8ed7d7")]
    [InlineData(2, "6b9066c76f20b928062a597a28ca2c536f299a31162b6352165b648806a89621")]
    [InlineData(3, "9752b4cb7b3023e54c98bfeea95b9fb39a02cf7ae62732fb01b860a2f9d898ac")]
    public void 구조_지문이_AI_샘플과_같다(int sample, string expected)
    {
        var structure = sample switch { 1 => Sample1, 2 => Sample2, _ => Sample3 };
        Assert.Equal(expected, TargetFingerprint.Compute(structure));
    }

    [Fact] public void 정렬된_공백_없는_JSON으로_만든다()
    {
        Assert.Equal(
            "{\"tables\":[{\"columns\":[{\"column_id\":\"customer-name\",\"data_type\":\"string\",\"name\":\"고객명\",\"term_id\":\"t-customer-name\"},{\"column_id\":\"cash-amount\",\"data_type\":\"decimal\",\"name\":\"현금잔액금액\",\"term_id\":\"t-cash-balance\"},{\"column_id\":\"callback-reservation\",\"data_type\":\"string\",\"name\":\"콜백예약여부\",\"term_id\":\"t-callback-reservation\"}],\"name\":\"합성연락대상\",\"table_id\":\"target-contact\"}],\"version\":\"target-v1\"}",
            TargetFingerprint.Canonical(Sample1));
    }

    // 기준값은 Python json.dumps(ensure_ascii=False, sort_keys=True, separators=(',', ':'))로 만든 SHA-256이다
    [Fact] public void 따옴표_역슬래시_제어문자_이모지도_Python과_같게_만든다()
    {
        var structure = new TargetStructure("t-1", [new("t1", "따옴표\"와 역슬래시\\ 탭\t 줄\n 제어\u0001 이모지😀", [
            Col("c1", "한글 ABC <>&/ \u007f", "string", "term-00001")])]);
        Assert.Equal("cae5d7d0eda1921bd964c38f80924d8bd6e655c5b687bbf992970809b028f209", TargetFingerprint.Compute(structure));
    }

    public class FakeStore : ITargetStore
    {
        public bool Configured = true;
        // 2026-11-23(월) [ADLS 저장 실패 응답을 확인하려고] 저장 실패를 흉내 내는 Fails 추가
        public bool Fails;
        public readonly List<TargetSaveRequest> Saved = [];
        public Task<bool> SaveConfirmedAsync(TargetSaveRequest request, CancellationToken ct)
        {
            if (Fails) throw new TargetStoreException("저장 실패");
            if (Configured) Saved.Add(request);
            return Task.FromResult(Configured);
        }
    }

    public class TargetFactory : WebApplicationFactory<Program>
    {
        public FakeStore Store { get; } = new();
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("target-api"));
                s.AddSingleton<ITargetStore>(Store);
            });
    }

    public class ApiTests : IClassFixture<TargetFactory>
    {
        const string Dict = "maps-conversion-2026-11-11";
        readonly TargetFactory f;

        public ApiTests(TargetFactory factory)
        {
            f = factory;
            f.Store.Configured = true;
            f.Store.Fails = false;
            f.Store.Saved.Clear();
        }

        HttpClient As(string role)
        {
            var c = f.CreateClient();
            c.DefaultRequestHeaders.Add("X-Dev-Role", role);
            return c;
        }

        Task<(Guid Id, Guid CompanyId)> NewBatchAsync() => NewBatchAsync(null);

        async Task<(Guid Id, Guid CompanyId)> NewBatchAsync(Action<Batch>? change)
        {
            using var scope = f.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            var b = new Batch { RunId = "T" + Guid.NewGuid().ToString("N")[..20], CompanyId = Guid.NewGuid(), CreatedBy = "t", StartedAt = DateTime.UtcNow };
            change?.Invoke(b);
            db.Batches.Add(b);
            await db.SaveChangesAsync();
            return (b.Id, b.CompanyId);
        }

        static object Body(string requestId = "r-1", string name = "고객명", bool reviewed = true, string? candidate = "public-term-00001",
            string dataType = "string", string version = Dict, string tableId = "tbl-1") => new
        {
            requestId, customerProvided = false,
            tables = new[] { new { tableId, name = "고객", columns = new[] {
                new { columnId = "col-1", name, dataType, candidateId = candidate, dictionaryVersion = version, reviewed } } } },
        };

        static async Task<JsonElement> JsonOf(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.Clone();

        [Fact] public async Task 관리자가_확정하면_저장소와_이력에_남고_상태가_확정으로_바뀐다()
        {
            var (id, companyId) = await NewBatchAsync();
            var admin = As("admin");
            var r = await admin.PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body());
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            var json = await JsonOf(r);
            var revision = json.GetProperty("revision").GetString()!;

            var saved = Assert.Single(f.Store.Saved);
            Assert.Equal(companyId.ToString("D"), saved.Scope.CustomerId);
            Assert.Equal(id.ToString("D"), saved.Scope.ProjectId);
            Assert.Equal(revision, saved.Revision);
            Assert.Equal(json.GetProperty("decisionId").GetGuid(), saved.DecisionId);
            var expected = new TargetStructure(revision, [new("tbl-1", "고객", [new("col-1", "고객명", "string", "term-00001")])]);
            Assert.Equal(TargetFingerprint.Compute(expected), json.GetProperty("structureFingerprint").GetString());
            Assert.Equal(TargetFingerprint.Canonical(expected), TargetFingerprint.Canonical(saved.Structure));

            var state = await JsonOf(await admin.GetAsync($"/api/batches/{id}/target"));
            Assert.Equal("confirmed", state.GetProperty("state").GetString());
            Assert.Equal(revision, state.GetProperty("revision").GetString());
            using var scope = f.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            var d = await db.Decisions.SingleAsync(x => x.BatchId == id);
            Assert.Equal(("타겟 설계", "확정", revision), (d.Stage, d.Action, d.Target));
            Assert.Equal(json.GetProperty("structureFingerprint").GetString(), d.Note);
        }

        [Fact] public async Task 확정하기_전에는_상태가_없음이다()
        {
            var (id, _) = await NewBatchAsync();
            var state = await JsonOf(await As("viewer").GetAsync($"/api/batches/{id}/target"));
            Assert.Equal("none", state.GetProperty("state").GetString());
        }

        [Fact] public async Task 같은_요청을_다시_보내면_저장하지_않고_같은_결과를_돌려준다()
        {
            var (id, _) = await NewBatchAsync();
            var admin = As("admin");
            var first = await JsonOf(await admin.PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body("same")));
            var again = await admin.PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body("same"));
            Assert.Equal(HttpStatusCode.OK, again.StatusCode);
            var second = await JsonOf(again);
            Assert.Equal(first.GetProperty("decisionId").GetGuid(), second.GetProperty("decisionId").GetGuid());
            Assert.Single(f.Store.Saved);
        }

        [Fact] public async Task 같은_requestId로_다른_내용을_보내면_충돌이다()
        {
            var (id, _) = await NewBatchAsync();
            var admin = As("admin");
            await admin.PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body("same"));
            var r = await admin.PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body("same", name: "다른이름"));
            Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
            Assert.Equal("TARGET_REQUEST_CONFLICT", (await JsonOf(r)).GetProperty("code").GetString());
        }

        [Fact] public async Task 이미_확정했으면_다른_요청으로_다시_확정할_수_없다()
        {
            var (id, _) = await NewBatchAsync();
            var admin = As("admin");
            await admin.PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body("a"));
            var r = await admin.PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body("b"));
            Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
            Assert.Equal("TARGET_ALREADY_CONFIRMED", (await JsonOf(r)).GetProperty("code").GetString());
            Assert.Single(f.Store.Saved);
        }

        [Fact] public async Task 검토하지_않은_컬럼이나_미등록_용어가_있으면_409이고_저장하지_않는다()
        {
            var (id, _) = await NewBatchAsync();
            var admin = As("admin");
            var unreviewed = await admin.PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body("a", reviewed: false));
            Assert.Equal(HttpStatusCode.Conflict, unreviewed.StatusCode);
            Assert.Equal("TARGET_UNREVIEWED_COLUMNS", (await JsonOf(unreviewed)).GetProperty("code").GetString());
            var unregistered = await admin.PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body("b", candidate: null));
            Assert.Equal(HttpStatusCode.Conflict, unregistered.StatusCode);
            Assert.Equal("TARGET_UNREGISTERED_TERM", (await JsonOf(unregistered)).GetProperty("code").GetString());
            Assert.Empty(f.Store.Saved);
        }

        // 2026-11-24(화) [새 컬럼은 term_id를 빈 값으로 확정해야 해서] 새 컬럼 허용 · 후보가 있는 새 컬럼 거부 테스트 추가
        [Fact] public async Task 새_컬럼은_표준용어_없이_확정하고_term_id는_빈_값이다()
        {
            var (id, _) = await NewBatchAsync();
            var body = new
            {
                requestId = "n", customerProvided = false,
                tables = new[] { new { tableId = "tbl-1", name = "고객", columns = new object[] {
                    new { columnId = "c1", name = "고객명", dataType = "string", candidateId = (string?)"public-term-00001", dictionaryVersion = (string?)Dict, reviewed = true, isNew = false },
                    new { columnId = "c2", name = "신규관리번호", dataType = "string", candidateId = (string?)null, dictionaryVersion = (string?)null, reviewed = true, isNew = true } } } },
            };
            var r = await As("admin").PostAsJsonAsync($"/api/batches/{id}/target/confirm", body);
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            var saved = Assert.Single(f.Store.Saved);
            var columns = saved.Structure.Tables[0].Columns;
            Assert.Equal("term-00001", columns[0].TermId);
            Assert.Equal("", columns[1].TermId);
            Assert.Contains("\"term_id\":\"\"", TargetFingerprint.Canonical(saved.Structure));
        }

        [Theory]
        [InlineData("Customer Grade", true, false, null, null, HttpStatusCode.OK)]
        [InlineData("Customer Grade", false, false, null, null, HttpStatusCode.Conflict)]
        [InlineData("Customer Grade", true, true, null, null, HttpStatusCode.BadRequest)]
        [InlineData("Customer Grade", true, false, "public-term-00001", Dict, HttpStatusCode.BadRequest)]
        [InlineData("Customer Grade", true, false, null, Dict, HttpStatusCode.BadRequest)]
        [InlineData(" ", true, false, null, null, HttpStatusCode.BadRequest)]
        [InlineData(null, true, false, null, null, HttpStatusCode.Conflict)]
        public async Task Reviewed_source_bound_new_term_requires_explicit_valid_review(string? term,
            bool reviewed, bool isNew, string? candidate, string? edition, HttpStatusCode expected)
        {
            var (id, _) = await NewBatchAsync();
            var body = new
            {
                requestId = "synthetic-agent-term", customerProvided = false,
                tables = new[] { new { tableId = "CUSTOMER", name = "Customer", columns = new[] {
                    new { columnId = "target-1", name = "CUSTOMER_GRADE", dataType = "string",
                        candidateId = candidate, dictionaryVersion = edition, reviewed, isNew, reviewedNewTerm = term } } } },
            };
            var response = await As("admin").PostAsJsonAsync($"/api/batches/{id}/target/confirm", body);
            Assert.Equal(expected, response.StatusCode);
            if (expected == HttpStatusCode.OK)
                Assert.Equal("", Assert.Single(Assert.Single(f.Store.Saved).Structure.Tables).Columns[0].TermId);
            else
                Assert.Empty(f.Store.Saved);
        }

        [Fact] public async Task 새_컬럼에_표준용어_후보를_보내면_400이다()
        {
            var (id, _) = await NewBatchAsync();
            var body = new
            {
                requestId = "n2", customerProvided = false,
                tables = new[] { new { tableId = "tbl-1", name = "고객", columns = new[] {
                    new { columnId = "c1", name = "고객명", dataType = "string", candidateId = "public-term-00001", dictionaryVersion = Dict, reviewed = true, isNew = true } } } },
            };
            var r = await As("admin").PostAsJsonAsync($"/api/batches/{id}/target/confirm", body);
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
            Assert.Empty(f.Store.Saved);
        }

        [Theory]
        [InlineData("req", "고객명", "string", "public-term-99999", Dict, "tbl-1")]
        [InlineData("req", "고객명", "string", "term-00001", Dict, "tbl-1")]
        [InlineData("req", "고객명", "string", "public-term-00001", "old-version", "tbl-1")]
        [InlineData("req", "고객명", "varchar", "public-term-00001", Dict, "tbl-1")]
        [InlineData("req", "  ", "string", "public-term-00001", Dict, "tbl-1")]
        [InlineData("req", "고객명", "string", "public-term-00001", Dict, "한글ID")]
        [InlineData("req", "고객명", "string", "public-term-00001", Dict, "CON")]
        [InlineData("", "고객명", "string", "public-term-00001", Dict, "tbl-1")]
        public async Task 잘못된_요청은_400이고_저장하지_않는다(string requestId, string name, string dataType, string candidate, string version, string tableId)
        {
            var (id, _) = await NewBatchAsync();
            var r = await As("admin").PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body(requestId, name, true, candidate, dataType, version, tableId));
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
            Assert.Empty(f.Store.Saved);
        }

        [Fact] public async Task 중복_컬럼_이름이나_빈_테이블은_400이다()
        {
            var (id, _) = await NewBatchAsync();
            var admin = As("admin");
            var dup = new
            {
                requestId = "d", customerProvided = false,
                tables = new[] { new { tableId = "tbl-1", name = "고객", columns = new[] {
                    new { columnId = "c1", name = "고객명", dataType = "string", candidateId = "public-term-00001", dictionaryVersion = Dict, reviewed = true },
                    new { columnId = "c2", name = "고객명", dataType = "string", candidateId = "public-term-00001", dictionaryVersion = Dict, reviewed = true } } } },
            };
            Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync($"/api/batches/{id}/target/confirm", dup)).StatusCode);
            var empty = new { requestId = "e", customerProvided = false, tables = Array.Empty<object>() };
            Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync($"/api/batches/{id}/target/confirm", empty)).StatusCode);
        }

        [Fact] public async Task 저장소가_연결되지_않았으면_503이고_이력을_만들지_않는다()
        {
            f.Store.Configured = false;
            var (id, _) = await NewBatchAsync();
            var r = await As("admin").PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body());
            Assert.Equal(HttpStatusCode.ServiceUnavailable, r.StatusCode);
            Assert.Equal("TARGET_STORE_NOT_CONFIGURED", (await JsonOf(r)).GetProperty("code").GetString());
            using var scope = f.Services.CreateScope();
            Assert.False(await scope.ServiceProvider.GetRequiredService<MapsDbContext>().Decisions.AnyAsync(x => x.BatchId == id));
        }

        // 2026-11-23(월) [ADLS 저장이 실패하면 확정으로 보지 않아야 해서] 저장 실패 시 503과 이력 없음 확인 테스트 추가
        [Fact] public async Task 저장소에_저장하지_못하면_503이고_이력을_만들지_않는다()
        {
            f.Store.Fails = true;
            var (id, _) = await NewBatchAsync();
            var r = await As("admin").PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body());
            Assert.Equal(HttpStatusCode.ServiceUnavailable, r.StatusCode);
            Assert.Equal("TARGET_STORE_FAILED", (await JsonOf(r)).GetProperty("code").GetString());
            using var scope = f.Services.CreateScope();
            Assert.False(await scope.ServiceProvider.GetRequiredService<MapsDbContext>().Decisions.AnyAsync(x => x.BatchId == id));
        }

        [Fact] public async Task 조회자는_확정할_수_없고_상태만_볼_수_있다()
        {
            var (id, _) = await NewBatchAsync();
            var viewer = As("viewer");
            Assert.Equal(HttpStatusCode.Forbidden, (await viewer.PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body())).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await viewer.PostAsync($"/api/batches/{id}/target/revoke", null)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await viewer.GetAsync($"/api/batches/{id}/target")).StatusCode);
        }

        [Fact] public async Task 없거나_종료_또는_반려된_배치는_404이다()
        {
            var admin = As("admin");
            Assert.Equal(HttpStatusCode.NotFound, (await admin.PostAsJsonAsync($"/api/batches/{Guid.NewGuid()}/target/confirm", Body())).StatusCode);
            var (rejected, _) = await NewBatchAsync(b => b.RejectedAt = DateTime.UtcNow);
            Assert.Equal(HttpStatusCode.NotFound, (await admin.PostAsJsonAsync($"/api/batches/{rejected}/target/confirm", Body())).StatusCode);
            var (finished, _) = await NewBatchAsync(b => b.FinishedAt = DateTime.UtcNow);
            Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync($"/api/batches/{finished}/target")).StatusCode);
        }

        [Fact] public async Task 승인이_없으면_확정을_취소하고_새_요청으로_다시_확정할_수_있다()
        {
            var (id, _) = await NewBatchAsync();
            var admin = As("admin");
            Assert.Equal(HttpStatusCode.NotFound, (await admin.PostAsync($"/api/batches/{id}/target/revoke", null)).StatusCode);
            await admin.PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body("a"));
            Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsync($"/api/batches/{id}/target/revoke", null)).StatusCode);
            Assert.Equal("none", (await JsonOf(await admin.GetAsync($"/api/batches/{id}/target"))).GetProperty("state").GetString());
            Assert.Equal(HttpStatusCode.NotFound, (await admin.PostAsync($"/api/batches/{id}/target/revoke", null)).StatusCode);

            Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body("a"))).StatusCode);
            var again = await admin.PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body("b"));
            Assert.Equal(HttpStatusCode.OK, again.StatusCode);
            Assert.Equal(2, f.Store.Saved.Count);
            using var scope = f.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            Assert.Equal(1, await db.Decisions.CountAsync(x => x.BatchId == id && x.Action == "되돌림"));
        }

        [Fact] public async Task 유효한_매핑_승인이_있으면_확정을_취소할_수_없다()
        {
            var (id, _) = await NewBatchAsync();
            var admin = As("admin");
            await admin.PostAsJsonAsync($"/api/batches/{id}/target/confirm", Body("a"));
            Guid approvalDecision;
            using (var scope = f.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
                var decision = new Decision { BatchId = id, Stage = "AI 매핑", Action = "승인", Target = "SYS/T1/c1", Actor = "admin" };
                db.Decisions.Add(decision);
                db.MappingApprovals.Add(new MappingApproval
                {
                    DecisionId = decision.Id, BatchId = id, SourceSystemId = "SYS", SourceTableId = "T1", SourceColumnId = "c1",
                    SelectionKind = "recommended", ResultVersion = "r1", ResultFingerprint = "rf", TargetVersion = "t1", TargetFingerprint = "tf",
                    RequestedBy = "admin", RequestId = "m1",
                });
                await db.SaveChangesAsync();
                approvalDecision = decision.Id;
            }
            var blocked = await admin.PostAsync($"/api/batches/{id}/target/revoke", null);
            Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
            Assert.Equal("TARGET_HAS_APPROVALS", (await JsonOf(blocked)).GetProperty("code").GetString());

            var route = $"/api/batches/{id}/target";
            var current = await JsonOf(await admin.GetAsync(route));
            var revision = current.GetProperty("revision").GetString();
            Assert.Equal(approvalDecision, current.GetProperty("mappingDecisionIds")[0].GetGuid());
            var stale = await admin.PostAsJsonAsync(route + "/revoke-with-mapping",
                new { expectedRevision = revision, mappingDecisionIds = Array.Empty<Guid>() });
            Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
            Assert.Equal("TARGET_REVOKE_SCOPE_CHANGED", (await JsonOf(stale)).GetProperty("code").GetString());
            Assert.Equal(HttpStatusCode.Forbidden, (await As("viewer").PostAsJsonAsync(route + "/revoke-with-mapping",
                new { expectedRevision = revision, mappingDecisionIds = new[] { approvalDecision } })).StatusCode);
            Assert.Equal(HttpStatusCode.NoContent, (await admin.PostAsJsonAsync(route + "/revoke-with-mapping",
                new { expectedRevision = revision, mappingDecisionIds = new[] { approvalDecision } })).StatusCode);
            Assert.Equal("none", (await JsonOf(await admin.GetAsync(route))).GetProperty("state").GetString());
            using (var scope = f.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
                var original = await db.Decisions.SingleAsync(d => d.Id == approvalDecision);
                Assert.NotNull(original.RevertedByDecisionId);
                Assert.Equal("되돌림", (await db.Decisions.SingleAsync(d => d.Id == original.RevertedByDecisionId)).Action);
                Assert.Equal(1, await db.MappingApprovals.CountAsync(a => a.BatchId == id));
            }
            Assert.Equal(HttpStatusCode.OK, (await admin.PostAsJsonAsync(route + "/confirm", Body("b"))).StatusCode);
        }
    }
}
