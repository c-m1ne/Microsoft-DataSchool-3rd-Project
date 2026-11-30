// 2026-11-30(월) [Gold 테이블을 CSV로 내려받으려고] CSV 형식과 내려받기 엔드포인트 시험 추가
using System.Net;
using System.Text;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Maps.Api.Tests;

public class GoldCsvTests : IClassFixture<GoldCsvTests.Factory>
{
    public sealed class FakeReader : IGoldTableReader
    {
        public GoldReadOutcome Outcome { get; set; } = GoldReadOutcome.Done;
        public List<string> Tables { get; } = [];
        public async Task<GoldReadOutcome> ReadAsync(string table, IGoldRowSink sink, CancellationToken ct)
        {
            Tables.Add(table);
            if (Outcome != GoldReadOutcome.Done) return Outcome;
            await sink.BeginAsync(["ID", "이름", "MEMO", "AMOUNT", "AT", "EMPTY"], ct);
            await sink.RowAsync([1, "홍길동", "a,b \"q\"", 1234.5m, new DateTime(2026, 11, 30, 15, 20, 5), null], ct);
            await sink.RowAsync([2, "둘째", "줄\n바꿈", 0m, new DateTime(2026, 1, 2, 3, 4, 5, 123), null], ct);
            return GoldReadOutcome.Done;
        }
    }

    public class Factory : WebApplicationFactory<Program>
    {
        public FakeReader Reader { get; } = new();
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("gold-csv"));
                s.AddSingleton<IGoldTableReader>(Reader);
            });
    }

    readonly Factory f;
    public GoldCsvTests(Factory f) => this.f = f;

    async Task<Guid> Seed(bool goldLoaded = true)
    {
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
        var batch = new Batch { Id = Guid.NewGuid(), RunId = "R" + Guid.NewGuid().ToString("N")[..12], CompanyId = Guid.NewGuid() };
        db.Batches.Add(batch);
        if (goldLoaded)
            db.MappingExecutionReleases.Add(new MappingExecutionRelease { Id = Guid.NewGuid(), BatchId = batch.Id, CustomerId = Guid.NewGuid(), FileId = Guid.NewGuid(), InputDigest = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N"), InputJson = "{}", Version = Guid.NewGuid(), GoldStatus = "GOLD_LOADED" });
        await db.SaveChangesAsync();
        return batch.Id;
    }

    HttpClient As(string role)
    {
        var c = f.CreateClient();
        c.DefaultRequestHeaders.Add("X-Dev-Role", role);
        return c;
    }

    [Fact]
    public void Cells_are_quoted_only_when_needed_and_use_invariant_formats()
    {
        Assert.Equal("", GoldCsv.Cell(null));
        Assert.Equal("a", GoldCsv.Cell("a"));
        Assert.Equal("\"a,b\"", GoldCsv.Cell("a,b"));
        Assert.Equal("\"say \"\"hi\"\"\"", GoldCsv.Cell("say \"hi\""));
        Assert.Equal("\"x\ny\"", GoldCsv.Cell("x\ny"));
        Assert.Equal("1234.5", GoldCsv.Cell(1234.5m));
        Assert.Equal("true", GoldCsv.Cell(true));
        Assert.Equal("2026-11-30 15:20:05", GoldCsv.Cell(new DateTime(2026, 11, 30, 15, 20, 5)));
        Assert.Equal("2026-01-02 03:04:05.123", GoldCsv.Cell(new DateTime(2026, 1, 2, 3, 4, 5, 123)));
        Assert.Equal("a,b\r\n", GoldCsv.Line(["a", "b"]));
    }

    [Fact]
    public async Task Admin_downloads_utf8_bom_csv_with_original_values_and_it_is_recorded()
    {
        var batch = await Seed();
        f.Reader.Outcome = GoldReadOutcome.Done; f.Reader.Tables.Clear();
        var res = await As("admin").GetAsync($"/api/batches/{batch}/export/csv?table=gold_sales");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("text/csv; charset=utf-8", res.Content.Headers.ContentType!.ToString());
        Assert.Matches(@"^attachment; filename=""?gold_sales_\d{8}_\d{6}\.csv""?$", res.Content.Headers.ContentDisposition!.ToString());
        var bytes = await res.Content.ReadAsByteArrayAsync();
        Assert.Equal(new byte[] { 0xEF, 0xBB, 0xBF }, bytes[..3]);
        var text = Encoding.UTF8.GetString(bytes[3..]);
        Assert.Equal("ID,이름,MEMO,AMOUNT,AT,EMPTY\r\n1,홍길동,\"a,b \"\"q\"\"\",1234.5,2026-11-30 15:20:05,\r\n2,둘째,\"줄\n바꿈\",0,2026-01-02 03:04:05.123,\r\n", text);
        Assert.Equal("gold_sales", Assert.Single(f.Reader.Tables));
        using var scope = f.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
        Assert.Contains(await db.Decisions.AsNoTracking().Where(d => d.BatchId == batch).ToListAsync(), d => d.Action == "CSV 내려받기" && d.Target == "gold_sales");
    }

    [Theory]
    [InlineData("requester")]
    [InlineData("viewer")]
    public async Task Only_admin_can_download(string role)
    {
        var batch = await Seed();
        Assert.Equal(HttpStatusCode.Forbidden, (await As(role).GetAsync($"/api/batches/{batch}/export/csv?table=gold_sales")).StatusCode);
    }

    [Theory]
    [InlineData("")]
    [InlineData("dbo.sales")]
    [InlineData("a]; DROP TABLE x;--")]
    public async Task Rejects_table_names_that_are_not_plain_identifiers(string table)
    {
        var batch = await Seed();
        f.Reader.Tables.Clear();
        Assert.Equal(HttpStatusCode.BadRequest, (await As("admin").GetAsync($"/api/batches/{batch}/export/csv?table={Uri.EscapeDataString(table)}")).StatusCode);
        Assert.Empty(f.Reader.Tables);
    }

    [Fact]
    public async Task Waits_for_gold_load()
    {
        var batch = await Seed(goldLoaded: false);
        Assert.Equal(HttpStatusCode.Conflict, (await As("admin").GetAsync($"/api/batches/{batch}/export/csv?table=gold_sales")).StatusCode);
    }

    [Theory]
    [InlineData(GoldReadOutcome.NotConfigured, HttpStatusCode.ServiceUnavailable)]
    [InlineData(GoldReadOutcome.NotFound, HttpStatusCode.NotFound)]
    [InlineData(GoldReadOutcome.ReadFailed, HttpStatusCode.BadGateway)]
    public async Task Maps_read_problems_before_the_first_byte_to_json_errors(GoldReadOutcome outcome, HttpStatusCode expected)
    {
        var batch = await Seed();
        f.Reader.Outcome = outcome;
        try { Assert.Equal(expected, (await As("admin").GetAsync($"/api/batches/{batch}/export/csv?table=gold_sales")).StatusCode); }
        finally { f.Reader.Outcome = GoldReadOutcome.Done; }
    }
}
