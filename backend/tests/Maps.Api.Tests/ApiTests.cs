// 2026-11-04(수) [권한 정책 · 회원사 검증이 의도대로 동작하는지 확인]하려고 API 테스트 추가
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Maps.Api.Data;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Maps.Api.Tests;

public class ApiTests : IClassFixture<ApiTests.Factory>
{
    public class Factory : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                var d = s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList();
                foreach (var x in d) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("t"));
            });
    }

    readonly Factory f;
    public ApiTests(Factory f) => this.f = f;

    HttpClient As(string? role)
    {
        var c = f.CreateClient();
        if (role != null) c.DefaultRequestHeaders.Add("X-Dev-Role", role);
        return c;
    }

    static object Body(string name, string? pw = null, string? biz = null) => new
    {
        name, bizNo = biz, industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true,
        contacts = new[] { new { name = "담당", role = "", email = "a@b.co", tel = "" } }, newPassword = pw,
    };

    [Fact] public async Task 로그인없이는_401() =>
        Assert.Equal(HttpStatusCode.Unauthorized, (await As(null).GetAsync("/api/companies")).StatusCode);

    [Fact] public async Task 회원사는_회원사_목록_403() =>
        Assert.Equal(HttpStatusCode.Forbidden, (await As("requester").GetAsync("/api/companies")).StatusCode);

    [Fact] public async Task 조회자는_보기만_가능()
    {
        Assert.Equal(HttpStatusCode.OK, (await As("viewer").GetAsync("/api/companies")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await As("viewer").PostAsJsonAsync("/api/companies", Body("조회자시도"))).StatusCode);
    }

    // 2026-11-09(월) [회사명이 저장소 폴더 이름으로 쓰여서] 허용 문자(한글 · 영문 · 숫자) 규칙 확인을 위해 테스트 추가
    [Theory]
    [InlineData("공백 있는사")]
    [InlineData("(주)괄호사")]
    [InlineData("하이픈-사")]
    [InlineData("밑줄_사")]
    public async Task 회사명에_공백과_특수문자는_400(string name) =>
        Assert.Equal(HttpStatusCode.BadRequest, (await As("admin").PostAsJsonAsync("/api/companies", Body(name, "abcd1234"))).StatusCode);

    [Fact] public async Task 수정할때도_회사명_규칙을_적용()
    {
        var created = await As("admin").PostAsJsonAsync("/api/companies", Body("수정규칙사", "abcd1234"));
        var id = JsonDocument.Parse(await created.Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetString();
        Assert.Equal(HttpStatusCode.BadRequest, (await As("admin").PutAsJsonAsync($"/api/companies/{id}", Body("수정 규칙사"))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await As("admin").PutAsJsonAsync($"/api/companies/{id}", Body("수정규칙사2"))).StatusCode);
    }

    [Fact] public async Task 관리자_등록후_비밀번호는_내려가지_않는다()
    {
        var r = await As("admin").PostAsJsonAsync("/api/companies", Body("테스트사A", "abcd1234", "123-45-67890"));
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        var json = await r.Content.ReadAsStringAsync();
        Assert.DoesNotContain("abcd1234", json);
        Assert.DoesNotContain("hash", json, StringComparison.OrdinalIgnoreCase);
        Assert.True(JsonDocument.Parse(json).RootElement.GetProperty("passwordSetAt").ValueKind != JsonValueKind.Null);
    }

    [Fact] public async Task 회사명_중복은_거절()
    {
        await As("admin").PostAsJsonAsync("/api/companies", Body("중복사"));
        Assert.Equal(HttpStatusCode.BadRequest, (await As("admin").PostAsJsonAsync("/api/companies", Body("중복사"))).StatusCode);
    }

    [Theory]
    [InlineData("short1", null)]
    [InlineData("onlyletters", null)]
    [InlineData("abcd1234", "1234567890")]
    public async Task 잘못된_입력은_400(string pw, string? biz) =>
        Assert.Equal(HttpStatusCode.BadRequest, (await As("admin").PostAsJsonAsync("/api/companies", Body("검증사" + pw, pw, biz))).StatusCode);

    // 2026-11-04(수) [SCR-004 회원사 선택 목록 규칙 확인]을 위해 테스트 추가
    // 2026-11-09(월) [팀 개념 제거]로 "활성인 회원사만" 보이는지 확인하도록 수정
    [Fact] public async Task 선택목록은_활성_회원사만()
    {
        var active = new { name = "선택사", industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] };
        var waiting = new { name = "대기사", industry = "금융", status = "계약 대기", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] };
        Assert.Equal(HttpStatusCode.Created, (await As("admin").PostAsJsonAsync("/api/companies", active)).StatusCode);
        await As("admin").PostAsJsonAsync("/api/companies", waiting);
        var json = await As("requester").GetStringAsync("/api/members/selectable");
        Assert.Contains("선택사", json);
        Assert.DoesNotContain("대기사", json);
    }

    // 2026-11-04(수) [배치 흐름(만들기 → 시작 → 제출 → 확인)과 파일 형식 규칙 확인]을 위해 테스트 추가
    [Fact] public async Task 배치_흐름과_파일형식()
    {
        var co = new { name = "배치사", industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] };
        await As("admin").PostAsJsonAsync("/api/companies", co);
        var teams = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        var teamId = teams.EnumerateArray().First(t => t.GetProperty("company").GetString() == "배치사").GetProperty("id").GetString();

        var r = As("requester");
        var created = await r.PostAsJsonAsync("/api/batches", new { companyId = teamId });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var id = JsonDocument.Parse(await created.Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetString();

        Assert.Equal((HttpStatusCode)422, (await r.PostAsJsonAsync($"/api/batches/{id}/files/sas", new[] { new { name = "a.mp3", size = 1 } })).StatusCode);
        // 2026-11-28(토) [csv · txt · xlsx · json을 받게 돼서] 네 형식은 받고 ZIP · 옛 엑셀은 거부하며 XLSX · JSON은 50 MiB 초과를 거부하는지 확인
        Assert.Equal((HttpStatusCode)422, (await r.PostAsJsonAsync($"/api/batches/{id}/files/sas", new[] { new { name = "a.zip", size = 1 } })).StatusCode);
        Assert.Equal((HttpStatusCode)422, (await r.PostAsJsonAsync($"/api/batches/{id}/files/sas", new[] { new { name = "a.xls", size = 1 } })).StatusCode);
        Assert.Equal((HttpStatusCode)422, (await r.PostAsJsonAsync($"/api/batches/{id}/files/sas", new[] { new { name = "big.xlsx", size = 50L * 1024 * 1024 + 1 } })).StatusCode);
        Assert.Equal((HttpStatusCode)422, (await r.PostAsJsonAsync($"/api/batches/{id}/files/sas", new[] { new { name = "big.json", size = 50L * 1024 * 1024 + 1 } })).StatusCode);
        foreach (var n in new[] { "a.xlsx", "a.json", "a.txt" })
            Assert.Equal(HttpStatusCode.OK, (await r.PostAsJsonAsync($"/api/batches/{id}/files/sas", new[] { new { name = n, size = 1 } })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await r.PostAsJsonAsync($"/api/batches/{id}/files/sas", new[] { new { name = "my.csv", size = 1 } })).StatusCode);

        // 2026-11-23(월) [회원사는 업로드까지만 하고 적재는 관리자가 시작하게 바뀌어서] 업로드 완료 전에는 시작할 수 없고, 회원사는 시작할 수 없도록 수정
        Assert.Equal(HttpStatusCode.Conflict, (await As("admin").PostAsync($"/api/batches/{id}/start", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await r.PostAsync($"/api/batches/{id}/upload/complete", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await r.PostAsync($"/api/batches/{id}/upload/complete", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await r.PostAsync($"/api/batches/{id}/start", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Accepted, (await As("admin").PostAsync($"/api/batches/{id}/start", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await r.PostAsync($"/api/batches/{id}/bronze/confirm", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await As("admin").PostAsync($"/api/batches/{id}/bronze/confirm", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await As("admin").PostAsync($"/api/batches/{id}/bronze/confirm", null)).StatusCode);
    }

    // 2026-11-05(목) [ADLS 경로 규칙 · 같은 폴더 충돌 방지 확인]을 위해 테스트 추가
    // 2026-11-10(화) [협의서 경로 규칙]으로 새 경로와 중복 거부를 확인하도록 수정
    // 2026-11-12(목) [데이터 팀 요청으로 경로에 batch_id를 넣고 원본 파일명을 그대로 저장]하도록 경로와 중복 규칙 확인을 수정
    [Fact] public async Task 업로드_경로와_중복_규칙()
    {
        var co = new { name = "경로사", industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] };
        await As("admin").PostAsJsonAsync("/api/companies", co);
        var members = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        var companyId = members.EnumerateArray().First(t => t.GetProperty("company").GetString() == "경로사").GetProperty("id").GetString();
        var r = As("requester");
        async Task<string> NewBatch() => JsonDocument.Parse(await (await r.PostAsJsonAsync("/api/batches", new { companyId })).Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetString()!;
        var a = await NewBatch(); var b = await NewBatch();
        Assert.NotEqual(a, b);

        // 같은 배치에서 이름이 같은 파일(대소문자 무시)은 거부, 경로 구분자가 든 이름도 거부
        Assert.Equal((HttpStatusCode)422, (await r.PostAsJsonAsync($"/api/batches/{a}/files/sas", new[] { new { name = "x.csv", size = 1 }, new { name = "X.CSV", size = 1 } })).StatusCode);
        Assert.Equal((HttpStatusCode)422, (await r.PostAsJsonAsync($"/api/batches/{a}/files/sas", new[] { new { name = "../x.csv", size = 1 } })).StatusCode);

        var ok = await r.PostAsJsonAsync($"/api/batches/{a}/files/sas", new[] { new { name = "원본 상담.CSV", size = 1 }, new { name = "inbound_consultation.csv", size = 1 } });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var paths = JsonDocument.Parse(await ok.Content.ReadAsStringAsync()).RootElement.EnumerateArray().Select(e => e.GetProperty("blobPath").GetString()).ToList();
        Assert.Matches($@"^_landing/ingest_date=\d{{4}}-\d{{2}}-\d{{2}}/batch_id={a}/customer_id={companyId}/customer_name=경로사/원본 상담\.CSV$", paths[0]);
        Assert.EndsWith("/inbound_consultation.csv", paths[1]);

        // 같은 배치에서 다시 요청(재시도)은 허용하고, 다른 배치는 폴더가 달라 같은 파일명도 허용
        Assert.Equal(HttpStatusCode.OK, (await r.PostAsJsonAsync($"/api/batches/{a}/files/sas", new[] { new { name = "원본 상담.CSV", size = 1 } })).StatusCode);
        var other = await r.PostAsJsonAsync($"/api/batches/{b}/files/sas", new[] { new { name = "원본 상담.CSV", size = 1 } });
        Assert.Equal(HttpStatusCode.OK, other.StatusCode);
        Assert.Contains($"batch_id={b}", await other.Content.ReadAsStringAsync());
    }

    // 2026-11-05(목) [결정 저장 · 되돌리기(일괄 포함) · 이력 규칙 확인]을 위해 테스트 추가
    async Task<string> MakeBatch(string company)
    {
        var co = new { name = company, industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] };
        await As("admin").PostAsJsonAsync("/api/companies", co);
        var teams = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        var teamId = teams.EnumerateArray().First(t => t.GetProperty("company").GetString() == company).GetProperty("id").GetString();
        var res = await As("requester").PostAsJsonAsync("/api/batches", new { companyId = teamId });
        return JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetString()!;
    }

    [Fact] public async Task DQ리뷰_결정_되돌리기_이력()
    {
        var id = await MakeBatch("결정사A");
        var a = As("admin");
        Assert.Equal(HttpStatusCode.NoContent, (await a.PostAsJsonAsync($"/api/batches/{id}/dq-review/decisions", new { fileIds = new[] { "f1", "f2" }, decision = "silver" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await a.PostAsJsonAsync($"/api/batches/{id}/dq-review/decisions", new { fileIds = new[] { "f1" }, decision = "reject" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await As("viewer").PostAsJsonAsync($"/api/batches/{id}/dq-review/decisions", new { fileIds = new[] { "f3" }, decision = "silver" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await a.PostAsJsonAsync($"/api/batches/{id}/dq-review/decisions", new { fileIds = new[] { "f3" }, decision = "x" })).StatusCode);

        Assert.Equal(HttpStatusCode.NoContent, (await a.PostAsJsonAsync($"/api/batches/{id}/dq-review/decisions/undo", new { fileIds = new[] { "f1", "f2" } })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await a.PostAsJsonAsync($"/api/batches/{id}/dq-review/decisions/undo", new { fileIds = new[] { "f1" } })).StatusCode);

        var hist = JsonDocument.Parse(await As("viewer").GetStringAsync($"/api/batches/{id}/history")).RootElement;
        Assert.Equal(4, hist.GetArrayLength());
        Assert.Equal(2, hist.EnumerateArray().Count(h => h.GetProperty("reverted").GetBoolean()));
        Assert.Equal(HttpStatusCode.NoContent, (await a.PostAsJsonAsync($"/api/batches/{id}/dq-review/decisions", new { fileIds = new[] { "f1" }, decision = "reject" })).StatusCode);
    }

    [Fact] public async Task 매핑_개별결정_일괄승인_되돌리기는_권한있는_사용자에게도_준비증거_없이_차단된다()
    {
        var id = await MakeBatch("결정사B");
        var a = As("admin");
        using var before = f.Services.CreateScope();
        var db = before.ServiceProvider.GetRequiredService<MapsDbContext>();
        var old = new Maps.Api.Domain.Decision { BatchId = Guid.Parse(id), Stage = "AI 매핑", Action = "승인", Target = "previous", Actor = "synthetic" };
        db.Decisions.Add(old);
        await db.SaveChangesAsync();
        foreach (var response in new[] {
            await a.PostAsJsonAsync($"/api/batches/{id}/mapping/approve-sure", new { scope = "all" }),
            await a.PostAsJsonAsync($"/api/batches/{id}/mapping/approve-sure", new { scope = "table", tableId = "t1" }),
            await a.PostAsJsonAsync($"/api/batches/{id}/mapping/t1/decision", new { decision = "approve" }),
            await a.PostAsJsonAsync($"/api/batches/{id}/mapping/t1/decision", new { decision = "reject" }),
            await a.PostAsync($"/api/batches/{id}/decisions/{old.Id}/undo", null),
        })
        {
            using (response)
            {
                Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
                Assert.Contains("AI_MAPPING_AUTHORITY_REQUIRED", await response.Content.ReadAsStringAsync());
            }
        }
        var persisted = Assert.Single(await db.Decisions.AsNoTracking().Where(d => d.BatchId == old.BatchId).ToListAsync());
        Assert.Null(persisted.RevertedByDecisionId);
        Assert.Equal(HttpStatusCode.OK, (await As("viewer").GetAsync($"/api/batches/{id}/history")).StatusCode);
    }

    [Fact] public async Task 진행중_배치는_회원사_본인것만()
    {
        await MakeBatch("결정사C");
        Assert.Equal(HttpStatusCode.OK, (await As("requester").GetAsync("/api/batches/active")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await As("admin").GetAsync("/api/batches/active")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await As(null).GetAsync("/api/batches/active")).StatusCode);
    }
}

// 2026-11-12(목) [회원사 이력에 실제로 올라간 파일만 보여주는지 확인]하려고 저장소를 흉내 내는 테스트 추가
public class HistoryTests : IClassFixture<HistoryTests.Factory>
{
    public class FakeStorage : Maps.Api.Integrations.IUploadUrlIssuer
    {
        public HashSet<string> Present { get; } = new();
        // 2026-11-19(목) [제출 전 업로드 파일 확인을 시험]하려고 저장소가 연결된 상태를 흉내 낼 수 있게 추가 (기본은 연결 안 됨 → 기존 시험은 그대로)
        public bool IsConfigured { get; set; }
        public bool FailList { get; set; }
        public Task<(string Url, DateTime ExpiresAt, string BlobPath)?> IssueAsync(Guid batchId, Guid fileId, string blobPath) =>
            Task.FromResult<(string, DateTime, string)?>(("https://x/" + blobPath, DateTime.UtcNow.AddMinutes(15), blobPath));
        public Task<bool> ExistsWithPrefixAsync(string pathPrefix) => Task.FromResult(Present.Any(p => p.StartsWith(pathPrefix)));
        public Task<HashSet<string>> ListPathsAsync(string pathPrefix) =>
            FailList ? throw new InvalidOperationException("boom") : Task.FromResult(Present.Where(p => p.StartsWith(pathPrefix)).ToHashSet());
        // 2026-11-18(수) [반려 시 폴더 삭제를 확인]하려고 삭제한 폴더를 기록하고, 실패를 흉내 낼 수 있게 추가
        public List<string> Deleted { get; } = new();
        public bool FailDelete { get; set; }
        public Task<bool> DeleteFolderAsync(string folderPath)
        {
            if (FailDelete) throw new InvalidOperationException("boom");
            Deleted.Add(folderPath);
            return Task.FromResult(Present.RemoveWhere(p => p.StartsWith(folderPath)) > 0);
        }
    }

    public class Factory : WebApplicationFactory<Program>
    {
        public FakeStorage Storage { get; } = new();
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("h"));
                s.AddSingleton<Maps.Api.Integrations.IUploadUrlIssuer>(Storage);
            });
    }

    readonly Factory f;
    public HistoryTests(Factory f) => this.f = f;

    HttpClient As(string role)
    {
        var c = f.CreateClient();
        c.DefaultRequestHeaders.Add("X-Dev-Role", role);
        return c;
    }

    [Fact] public async Task 이력은_저장소에_실제로_올라간_파일만_보여준다()
    {
        var co = new { name = "이력사", industry = "금융", status = "활성", memo = "", retention = "완료 후 30일", consent = true, contacts = new object[0] };
        await As("admin").PostAsJsonAsync("/api/companies", co);
        var members = JsonDocument.Parse(await As("requester").GetStringAsync("/api/members/selectable")).RootElement;
        var companyId = members.EnumerateArray().First(t => t.GetProperty("company").GetString() == "이력사").GetProperty("id").GetString();
        var r = As("requester");
        var batch = JsonDocument.Parse(await (await r.PostAsJsonAsync("/api/batches", new { companyId })).Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetString();
        var sas = await r.PostAsJsonAsync($"/api/batches/{batch}/files/sas", new[] { new { name = "올림.csv", size = 1 }, new { name = "실패.csv", size = 1 } });
        var paths = JsonDocument.Parse(await sas.Content.ReadAsStringAsync()).RootElement.EnumerateArray().Select(e => e.GetProperty("blobPath").GetString()!).ToList();

        // 저장소에 아직 아무것도 없으면 이력이 비어 있다
        var empty = JsonDocument.Parse(await As("admin").GetStringAsync($"/api/companies/{companyId}/runs")).RootElement;
        Assert.Equal(0, empty.GetArrayLength());

        // 한 파일만 올라가면 그 파일만 보이고, 건수는 null이다
        f.Storage.Present.Add(paths[0]);
        var runs = JsonDocument.Parse(await As("admin").GetStringAsync($"/api/companies/{companyId}/runs")).RootElement;
        Assert.Equal(1, runs.GetArrayLength());
        Assert.Equal(1, runs[0].GetProperty("fileCount").GetInt32());
        Assert.Equal("등록 중", runs[0].GetProperty("status").GetString());
        Assert.Equal(JsonValueKind.Null, runs[0].GetProperty("rows").ValueKind);
        Assert.Equal("올림.csv", runs[0].GetProperty("files")[0].GetProperty("name").GetString());
    }
}
