// 2026-11-29(일) [Gold 적재가 끝났는데 결과 화면이 안 뜬다는 제보] Gold 적재 결과 엔드포인트 테스트 추가
using System.Net;
using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Maps.Api.Tests;

public class GoldResultTests : IClassFixture<GoldResultTests.Factory>
{
    public sealed class FakeReader : IGoldResultReader
    {
        public GoldResultLookup Result { get; set; } = new(GoldResultOutcome.NotConfigured);
        public List<Guid> Asked { get; } = [];
        public Task<GoldResultLookup> ReadAsync(Guid mappingRunId, CancellationToken ct)
        {
            Asked.Add(mappingRunId);
            return Task.FromResult(Result);
        }
    }

    public class Factory : WebApplicationFactory<Program>
    {
        public FakeReader Reader { get; } = new();
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("goldresult"));
                s.AddSingleton<IGoldResultReader>(Reader);
            });
    }

    readonly Factory f;
    public GoldResultTests(Factory f) => this.f = f;

    HttpClient As(string role)
    {
        var c = f.CreateClient();
        c.DefaultRequestHeaders.Add("X-Dev-Role", role);
        return c;
    }

    async Task<(Guid Batch, Guid Run)> Seed(string? goldStatus, string? goldCode = null, bool pinRun = true, DateTime? createdAt = null, Guid? batch = null)
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
        var batchId = batch ?? Guid.NewGuid();
        var run = Guid.NewGuid();
        db.MappingExecutionReleases.Add(new MappingExecutionRelease
        {
            Id = Guid.NewGuid(), BatchId = batchId, CustomerId = Guid.NewGuid(), FileId = Guid.NewGuid(),
            InputDigest = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N"), InputJson = "{}", Version = Guid.NewGuid(),
            CreatedAt = createdAt ?? DateTime.UtcNow, GoldStatus = goldStatus, GoldCode = goldCode, GoldMappingRunId = pinRun ? run : null,
            GoldCompletedAt = goldStatus is "GOLD_LOADED" or "FAILED" ? DateTime.UtcNow : null,
        });
        await db.SaveChangesAsync();
        return (batchId, run);
    }

    static GoldResultLookup Found(string? exportStatus = "AVAILABLE", long? rows = 983, string? error = null, bool noExports = false) =>
        new(GoldResultOutcome.Found, new GoldResultRows(
            new GoldRunRow("gold-run-1", "GOLD_LOADED", 983, 983, new DateTime(2026, 11, 29, 5, 9, 47), new DateTime(2026, 11, 29, 5, 12, 48), null, null),
            noExports ? [] : [new GoldExportRow("TEST1344", "v1", exportStatus, exportStatus == "AVAILABLE", rows, error)]));

    async Task<(HttpStatusCode Status, JsonElement Body)> Get(Guid batch, string role = "admin")
    {
        var r = await As(role).GetAsync($"/api/batches/{batch}/gold-result");
        var text = await r.Content.ReadAsStringAsync();
        return (r.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement);
    }

    [Fact]
    public async Task Returns_not_found_before_gold_load_starts()
    {
        var (batch, _) = await Seed(null);
        Assert.Equal(HttpStatusCode.NotFound, (await Get(batch)).Status);
        var (other, _) = await Seed("GOLD_LOADED", pinRun: false);
        Assert.Equal(HttpStatusCode.NotFound, (await Get(other)).Status);
        Assert.Equal(HttpStatusCode.NotFound, (await Get(Guid.NewGuid())).Status);
    }

    [Theory]
    [InlineData("admin", HttpStatusCode.OK)]
    [InlineData("viewer", HttpStatusCode.OK)]
    [InlineData("requester", HttpStatusCode.Forbidden)]
    public async Task Only_admin_and_viewer_can_read(string role, HttpStatusCode expected)
    {
        var (batch, _) = await Seed("GOLD_LOADED");
        f.Reader.Result = Found();
        Assert.Equal(expected, (await Get(batch, role)).Status);
    }

    [Fact]
    public async Task Loaded_run_returns_table_counts_from_target_export()
    {
        var (batch, run) = await Seed("GOLD_LOADED");
        f.Reader.Result = Found();
        f.Reader.Asked.Clear();
        var (status, body) = await Get(batch);
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(run, f.Reader.Asked.Single());
        Assert.Equal("done", body.GetProperty("loadState").GetString());
        Assert.True(body.GetProperty("exportReady").GetBoolean());
        Assert.Equal(JsonValueKind.Null, body.GetProperty("readCode").ValueKind);
        Assert.Equal("gold-run-1", body.GetProperty("goldRunId").GetString());
        Assert.Equal("v1", body.GetProperty("targetVersion").GetString());
        var table = body.GetProperty("tables").EnumerateArray().Single();
        Assert.Equal("TEST1344", table.GetProperty("name").GetString());
        Assert.Equal("done", table.GetProperty("load").GetString());
        Assert.Equal(983, table.GetProperty("goldRows").GetInt64());
        Assert.Equal(JsonValueKind.Null, table.GetProperty("quarantinedRows").ValueKind);
        Assert.Equal("ready", table.GetProperty("csv").GetString());
    }

    [Fact]
    public async Task Running_load_does_not_report_counts_as_final()
    {
        var (batch, _) = await Seed("RUNNING");
        f.Reader.Result = Found("QUEUED", 5);
        var (_, body) = await Get(batch);
        Assert.Equal("running", body.GetProperty("loadState").GetString());
        Assert.False(body.GetProperty("exportReady").GetBoolean());
        var table = body.GetProperty("tables").EnumerateArray().Single();
        Assert.Equal("running", table.GetProperty("load").GetString());
        Assert.Equal(JsonValueKind.Null, table.GetProperty("goldRows").ValueKind);
        Assert.Equal("making", table.GetProperty("csv").GetString());
    }

    [Fact]
    public async Task Zero_rows_stay_zero_and_missing_rows_stay_unknown()
    {
        var (batch, _) = await Seed("GOLD_LOADED");
        f.Reader.Result = Found(rows: 0);
        Assert.Equal(0, (await Get(batch)).Body.GetProperty("tables").EnumerateArray().Single().GetProperty("goldRows").GetInt64());
        f.Reader.Result = Found(rows: null);
        Assert.Equal(JsonValueKind.Null, (await Get(batch)).Body.GetProperty("tables").EnumerateArray().Single().GetProperty("goldRows").ValueKind);
    }

    [Fact]
    public async Task Failed_load_carries_the_failure_code_and_no_counts()
    {
        var (batch, _) = await Seed("FAILED", "gold_write_failed");
        f.Reader.Result = Found(exportStatus: null, rows: 7);
        var (_, body) = await Get(batch);
        Assert.Equal("failed", body.GetProperty("loadState").GetString());
        var table = body.GetProperty("tables").EnumerateArray().Single();
        Assert.Equal("failed", table.GetProperty("load").GetString());
        Assert.Equal("gold_write_failed", table.GetProperty("failureReason").GetString());
        Assert.Equal(JsonValueKind.Null, table.GetProperty("goldRows").ValueKind);
        Assert.Equal("none", table.GetProperty("csv").GetString());
    }

    [Fact]
    public async Task Export_error_marks_only_the_csv_as_failed()
    {
        var (batch, _) = await Seed("GOLD_LOADED");
        f.Reader.Result = Found(exportStatus: "FAILED", error: "csv_write_failed");
        var table = (await Get(batch)).Body.GetProperty("tables").EnumerateArray().Single();
        Assert.Equal("done", table.GetProperty("load").GetString());
        Assert.Equal("failed", table.GetProperty("csv").GetString());
    }

    [Theory]
    [InlineData(GoldResultOutcome.NotConfigured, "not_configured")]
    [InlineData(GoldResultOutcome.NotFound, "not_found")]
    [InlineData(GoldResultOutcome.ReadFailed, "read_failed")]
    public async Task Unreadable_meta_still_returns_the_load_state_with_a_reason(GoldResultOutcome outcome, string code)
    {
        var (batch, _) = await Seed("GOLD_LOADED");
        f.Reader.Result = new GoldResultLookup(outcome, null, "SqlException 18456");
        var (status, body) = await Get(batch);
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("done", body.GetProperty("loadState").GetString());
        Assert.Equal(code, body.GetProperty("readCode").GetString());
        Assert.Empty(body.GetProperty("tables").EnumerateArray());
        Assert.Equal(outcome == GoldResultOutcome.ReadFailed ? "SqlException 18456" : null, body.GetProperty("readDetail").GetString());
    }

    [Fact]
    public async Task Found_run_without_export_rows_says_so()
    {
        var (batch, _) = await Seed("GOLD_LOADED");
        f.Reader.Result = Found(noExports: true);
        var (_, body) = await Get(batch);
        Assert.Equal("no_export_rows", body.GetProperty("readCode").GetString());
        Assert.Empty(body.GetProperty("tables").EnumerateArray());
    }

    [Fact]
    public async Task Prefers_the_loaded_release_over_a_newer_running_one()
    {
        var (batch, loadedRun) = await Seed("GOLD_LOADED", createdAt: DateTime.UtcNow.AddHours(-2));
        await Seed("RUNNING", batch: batch, createdAt: DateTime.UtcNow);
        f.Reader.Result = Found();
        f.Reader.Asked.Clear();
        Assert.Equal("done", (await Get(batch)).Body.GetProperty("loadState").GetString());
        Assert.Equal(loadedRun, f.Reader.Asked.Single());
    }

    [Fact]
    public void Sql_reads_only_and_binds_the_ids_as_parameters()
    {
        foreach (var sql in new[] { FabricGoldResultReader.RunSql, FabricGoldResultReader.ExportSql })
        {
            Assert.StartsWith("SELECT", sql.TrimStart(), StringComparison.Ordinal);
            Assert.DoesNotMatch(@"\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|EXEC)\b", sql.ToUpperInvariant());
        }
        Assert.Contains("@run", FabricGoldResultReader.RunSql);
        Assert.Contains("@goldRun", FabricGoldResultReader.ExportSql);
    }
}
