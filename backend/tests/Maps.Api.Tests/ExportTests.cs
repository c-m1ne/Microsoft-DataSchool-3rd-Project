// 2026-11-30(월) [대상 DB 테이블 구조(CREATE TABLE) 전달 요청]으로 가짜 실행기에 스키마 기록과 스키마 검사 시험 추가
// 2026-11-29(일) [Gold 테이블 내보내기가 규칙대로 동작하는지 확인하려고] 내보내기 엔드포인트 · 마이그레이션 스냅샷 테스트 추가
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Endpoints;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Maps.Api.Tests;

public class ExportTests : IClassFixture<ExportTests.Factory>
{
    public sealed class FakeRunner : IExportRunner
    {
        public bool Configured { get; set; } = true;
        public bool FailStart { get; set; }
        public string? Status { get; set; } = "InProgress";
        public List<(Guid Pipeline, string Table)> Started { get; } = [];
        public List<string?> Schemas { get; } = [];
        public List<string> ExportedAts { get; } = [];
        public Task<string> StartAsync(Guid pipelineId, string tableName, string? schemaDdl, string exportedAt, CancellationToken ct)
        {
            if (FailStart) throw new HttpRequestException("down");
            Started.Add((pipelineId, tableName));
            Schemas.Add(schemaDdl);
            ExportedAts.Add(exportedAt);
            return Task.FromResult(Guid.NewGuid().ToString("D"));
        }
        public Task<string?> ReadStatusAsync(Guid pipelineId, string jobId, CancellationToken ct) => Task.FromResult(Status);
    }

    public class Factory : WebApplicationFactory<Program>
    {
        public FakeRunner Runner { get; } = new();
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("export"));
                s.AddSingleton<IExportRunner>(Runner);
            });
    }

    readonly Factory f;
    public ExportTests(Factory f) => this.f = f;

    HttpClient As(string role)
    {
        var c = f.CreateClient();
        c.DefaultRequestHeaders.Add("X-Dev-Role", role);
        return c;
    }

    async Task<(Guid Batch, Guid Target)> Seed(bool goldLoaded = true, bool rejected = false)
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
        var batch = new Batch { Id = Guid.NewGuid(), RunId = "R" + Guid.NewGuid().ToString("N")[..12], CompanyId = Guid.NewGuid(), RejectedAt = rejected ? DateTime.UtcNow : null };
        var target = new ExportTarget { Name = "T" + Guid.NewGuid().ToString("N")[..8], Service = "Azure SQL", Engine = ExportEngines.SqlServer, DatabaseName = "SQLDB-Maps-Targets", FabricPipelineId = Guid.NewGuid() };
        db.Batches.Add(batch); db.ExportTargets.Add(target);
        if (goldLoaded)
            db.MappingExecutionReleases.Add(new MappingExecutionRelease { Id = Guid.NewGuid(), BatchId = batch.Id, CustomerId = Guid.NewGuid(), FileId = Guid.NewGuid(), InputDigest = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N"), InputJson = "{}", Version = Guid.NewGuid(), GoldStatus = "GOLD_LOADED" });
        await db.SaveChangesAsync();
        return (batch.Id, target.Id);
    }

    Task<HttpResponseMessage> Start(Guid batch, Guid target, string table, string role = "admin") =>
        As(role).PostAsJsonAsync($"/api/batches/{batch}/export", new { targetId = target, tableName = table });

    static async Task<string?> Code(HttpResponseMessage r) =>
        JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.TryGetProperty("code", out var c) ? c.GetString() : null;

    [Fact]
    public async Task Admin_starts_export_with_the_target_pipeline_and_table()
    {
        var (batch, target) = await Seed();
        f.Runner.Started.Clear();
        Assert.Equal(HttpStatusCode.Accepted, (await Start(batch, target, "gold_sales")).StatusCode);
        Assert.Single(f.Runner.Started.Where(x => x.Table == "gold_sales"));
    }

    [Theory]
    [InlineData("requester")]
    [InlineData("viewer")]
    public async Task Only_admin_can_start(string role)
    {
        var (batch, target) = await Seed();
        Assert.Equal(HttpStatusCode.Forbidden, (await Start(batch, target, "gold_sales", role)).StatusCode);
    }

    [Theory]
    [InlineData("a]; DROP TABLE x;--")]
    [InlineData("dbo.sales")]
    [InlineData("1abc")]
    [InlineData("")]
    public async Task Rejects_table_names_that_are_not_plain_identifiers(string table)
    {
        var (batch, target) = await Seed();
        var r = await Start(batch, target, table);
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.Equal("export_table_invalid", await Code(r));
    }

    [Fact]
    public async Task Passes_a_single_create_table_statement_to_the_pipeline()
    {
        var (batch, target) = await Seed();
        f.Runner.Schemas.Clear();
        var ddl = "CREATE TABLE gold_ddl_ok (A VARCHAR(64) NOT NULL PRIMARY KEY, B DATETIME);";
        var r = await As("admin").PostAsJsonAsync($"/api/batches/{batch}/export", new { targetId = target, tableName = "gold_ddl_ok", schemaDdl = ddl });
        Assert.Equal(HttpStatusCode.Accepted, r.StatusCode);
        Assert.Equal("CREATE TABLE gold_ddl_ok (A VARCHAR(64) NOT NULL PRIMARY KEY, B DATETIME, EXPORTED_AT datetime2(0) NULL)", Assert.Single(f.Runner.Schemas));
    }

    // 2026-11-30(월) [내보낸 시각을 대상 테이블에 남기려고] EXPORTED_AT 컬럼과 한국 시간 전달 시험 추가
    [Theory]
    [InlineData(ExportEngines.SqlServer, "datetime2(0)")]
    [InlineData(ExportEngines.PostgreSql, "timestamp(0)")]
    [InlineData(ExportEngines.MySql, "datetime")]
    public void Appends_exported_at_with_the_engine_time_type(string engine, string type)
    {
        Assert.Equal($"CREATE TABLE t (A INT, EXPORTED_AT {type} NULL)", ExportEndpoints.WithExportedAt("CREATE TABLE t (A INT)", engine));
    }

    [Fact]
    public void Exported_at_text_is_korea_time()
    {
        Assert.Equal("2026-11-30 15:20:05", ExportEndpoints.KstText(new DateTime(2026, 11, 30, 6, 20, 5, DateTimeKind.Utc)));
        Assert.Equal("2026-12-01 00:00:00", ExportEndpoints.KstText(new DateTime(2026, 11, 30, 15, 0, 0, DateTimeKind.Utc)));
    }

    [Fact]
    public async Task Sends_the_exported_at_time_even_without_a_schema()
    {
        var (batch, target) = await Seed();
        f.Runner.ExportedAts.Clear();
        Assert.Equal(HttpStatusCode.Accepted, (await Start(batch, target, "gold_time")).StatusCode);
        Assert.Matches(@"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$", Assert.Single(f.Runner.ExportedAts));
    }

    [Theory]
    [InlineData("DROP TABLE gold_ddl_bad")]
    [InlineData("CREATE TABLE gold_ddl_bad (A INT); DROP TABLE x")]
    [InlineData("CREATE TABLE gold_ddl_bad (A INT) -- x")]
    [InlineData("CREATE TABLE other_table (A INT)")]
    [InlineData("CREATE TABLE gold_ddl_bad (A INT, exported_at DATETIME)")]
    public async Task Rejects_schema_that_is_not_one_create_table_for_the_same_table(string ddl)
    {
        var (batch, target) = await Seed();
        var r = await As("admin").PostAsJsonAsync($"/api/batches/{batch}/export", new { targetId = target, tableName = "gold_ddl_bad", schemaDdl = ddl });
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.Equal("export_schema_invalid", await Code(r));
    }

    [Fact]
    public async Task Running_export_blocks_a_second_start()
    {
        var (batch, target) = await Seed();
        await Start(batch, target, "gold_sales");
        var r = await Start(batch, target, "gold_sales");
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Equal("export_running", await Code(r));
    }

    [Fact]
    public async Task Succeeded_export_cannot_be_exported_again()
    {
        var (batch, target) = await Seed();
        await Start(batch, target, "gold_sales");
        f.Runner.Status = "Completed";
        var list = await As("admin").GetFromJsonAsync<JsonElement>($"/api/batches/{batch}/export");
        Assert.Equal("succeeded", list[0].GetProperty("status").GetString());
        var r = await Start(batch, target, "gold_sales");
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Equal("export_already_done", await Code(r));
        Assert.Contains("이미 내보낸 배치예요. 다시 내보낼 수 없어요.", await r.Content.ReadAsStringAsync());
        f.Runner.Status = "InProgress";
    }

    [Fact]
    public async Task Failed_export_can_be_retried_and_reuses_the_same_record()
    {
        var (batch, target) = await Seed();
        await Start(batch, target, "gold_sales");
        f.Runner.Status = "Failed";
        var first = await As("admin").GetFromJsonAsync<JsonElement>($"/api/batches/{batch}/export");
        Assert.Equal("failed", first[0].GetProperty("status").GetString());
        f.Runner.Status = "InProgress";
        Assert.Equal(HttpStatusCode.Accepted, (await Start(batch, target, "gold_sales")).StatusCode);
        var again = await As("admin").GetFromJsonAsync<JsonElement>($"/api/batches/{batch}/export");
        Assert.Equal(1, again.GetArrayLength());
        Assert.Equal("running", again[0].GetProperty("status").GetString());
    }

    [Fact]
    public async Task Another_table_or_target_in_the_same_batch_is_not_blocked()
    {
        var (batch, target) = await Seed();
        await Start(batch, target, "gold_sales");
        Assert.Equal(HttpStatusCode.Accepted, (await Start(batch, target, "gold_orders")).StatusCode);
    }

    [Fact]
    public async Task Start_failure_is_recorded_and_can_be_retried()
    {
        var (batch, target) = await Seed();
        f.Runner.FailStart = true;
        var r = await Start(batch, target, "gold_sales");
        f.Runner.FailStart = false;
        Assert.Equal(HttpStatusCode.BadGateway, r.StatusCode);
        Assert.Equal(HttpStatusCode.Accepted, (await Start(batch, target, "gold_sales")).StatusCode);
    }

    [Fact]
    public async Task Gold_must_be_loaded_and_batch_not_rejected()
    {
        var (b1, t1) = await Seed(goldLoaded: false);
        Assert.Equal("gold_not_loaded", await Code(await Start(b1, t1, "gold_sales")));
        var (b2, t2) = await Seed(rejected: true);
        Assert.Equal("batch_rejected", await Code(await Start(b2, t2, "gold_sales")));
    }

    [Fact]
    public async Task Unconfigured_runner_answers_503()
    {
        var (batch, target) = await Seed();
        f.Runner.Configured = false;
        var r = await Start(batch, target, "gold_sales");
        f.Runner.Configured = true;
        Assert.Equal(HttpStatusCode.ServiceUnavailable, r.StatusCode);
    }

    [Fact]
    public async Task Target_registration_validates_engine_and_hides_archived()
    {
        var admin = As("admin");
        var bad = await admin.PostAsJsonAsync("/api/export-targets", new { name = "x", service = "s", engine = "oracle", databaseName = "d", fabricPipelineId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        var name = "Reg" + Guid.NewGuid().ToString("N")[..6];
        var ok = await admin.PostAsJsonAsync("/api/export-targets", new { name, service = "Azure SQL", engine = "sqlserver", databaseName = "d", fabricPipelineId = Guid.NewGuid() });
        var id = (await ok.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync("/api/export-targets", new { name, service = "s", engine = "mysql", databaseName = "d", fabricPipelineId = Guid.NewGuid() })).StatusCode);
        Assert.Contains(name, await As("viewer").GetStringAsync("/api/export-targets"));
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync($"/api/export-targets/{id}")).StatusCode);
        Assert.DoesNotContain(name, await admin.GetStringAsync("/api/export-targets"));
    }

    [Fact]
    public void Migration_snapshot_matches_the_model()
    {
        using var db = new MapsDbContext(new DbContextOptionsBuilder<MapsDbContext>()
            .UseSqlServer("Server=.;Database=x;Trusted_Connection=True;TrustServerCertificate=True").Options);
        var snapshot = db.GetService<IMigrationsAssembly>().ModelSnapshot!.Model;
        var differ = db.GetService<IMigrationsModelDiffer>();
        var runtime = db.GetService<IDesignTimeModel>().Model;
        var relational = db.GetService<IModelRuntimeInitializer>().Initialize(snapshot);
        Assert.Empty(differ.GetDifferences(relational.GetRelationalModel(), runtime.GetRelationalModel()));
    }
}
