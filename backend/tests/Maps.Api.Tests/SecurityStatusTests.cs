// 2026-11-30(월) [보안 상태 팝업이 서버가 읽은 값만 확인으로 보이게] 보안 상태 API 시험 추가
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Endpoints;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.Cors.Infrastructure;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Xunit;

namespace Maps.Api.Tests;

public class SecurityStatusTests : IClassFixture<SecurityStatusTests.Factory>
{
    public class Factory : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder b) =>
            b.ConfigureServices(s =>
            {
                foreach (var x in s.Where(x => x.ServiceType.FullName!.Contains("DbContextOptions")).ToList()) s.Remove(x);
                s.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("security-status"));
            });
    }

    readonly Factory f;
    public SecurityStatusTests(Factory f) => this.f = f;

    static JwtBearerOptions Entra() => new()
    {
        Authority = "https://login.microsoftonline.com/tenant/v2.0",
        TokenValidationParameters = new TokenValidationParameters
        {
            ValidAudiences = ["client"], ValidIssuers = ["https://login.microsoftonline.com/tenant/v2.0"], RoleClaimType = "roles",
        },
    };

    static IConfiguration Cfg(params (string, string?)[] kv) =>
        new ConfigurationBuilder().AddInMemoryCollection(kv.ToDictionary(x => x.Item1, x => x.Item2)).Build();

    [Fact]
    public async Task Requires_login()
    {
        Assert.Equal(HttpStatusCode.Unauthorized, (await f.CreateClient().GetAsync("/api/security/status")).StatusCode);
    }

    [Theory]
    [InlineData("requester")]
    [InlineData("admin")]
    [InlineData("viewer")]
    public async Task Every_role_can_read_and_only_confirmed_rows_come_back(string role)
    {
        var c = f.CreateClient();
        c.DefaultRequestHeaders.Add("X-Dev-Role", role);
        var res = await c.GetAsync("/api/security/status");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var rows = (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("rows").EnumerateArray().Select(x => x.GetProperty("id").GetString()).ToList();
        // 개발용 로그인 · 저장소 미설정 환경에서는 로그인 · 업로드 · 저장소 행이 없어야 한다
        Assert.DoesNotContain("login", rows);
        Assert.DoesNotContain("upload", rows);
        Assert.DoesNotContain("storage", rows);
        Assert.Contains("access", rows);
        Assert.Contains("inquiry", rows);
    }

    [Fact]
    public async Task Evidence_does_not_leak_tenant_or_account()
    {
        var c = f.CreateClient();
        c.DefaultRequestHeaders.Add("X-Dev-Role", "requester");
        var text = await (await c.GetAsync("/api/security/status")).Content.ReadAsStringAsync();
        Assert.DoesNotContain("blob.core.windows.net/", text);
    }

    [Fact]
    public void Login_is_confirmed_only_when_validation_is_on()
    {
        Assert.NotNull(SecurityStatusEndpoints.Login(Entra()));
        Assert.Null(SecurityStatusEndpoints.Login(new JwtBearerOptions()));
        var noAudience = Entra(); noAudience.TokenValidationParameters.ValidateAudience = false;
        Assert.Null(SecurityStatusEndpoints.Login(noAudience));
        var http = Entra(); http.Authority = "http://login.microsoftonline.com/tenant/v2.0";
        Assert.Null(SecurityStatusEndpoints.Login(http));
        var evidence = string.Join("\n", SecurityStatusEndpoints.Login(Entra())!.Evidence);
        Assert.DoesNotContain("tenant/", evidence);
    }

    [Fact]
    public void Upload_needs_the_real_issuer()
    {
        Assert.Null(SecurityStatusEndpoints.Upload(false));
        var row = SecurityStatusEndpoints.Upload(true)!;
        Assert.Contains("15분", row.Summary);
    }

    [Fact]
    public void Storage_is_not_confirmed_with_a_key_or_no_account()
    {
        Assert.Null(SecurityStatusEndpoints.Storage(Cfg()));
        Assert.NotNull(SecurityStatusEndpoints.Storage(Cfg(("Storage:AccountName", "stmapspoc01"))));
        Assert.Null(SecurityStatusEndpoints.Storage(Cfg(("Storage:AccountName", "stmapspoc01"), ("Storage:AccountKey", "x"))));
        Assert.Null(SecurityStatusEndpoints.Storage(Cfg(("Storage:AccountName", "Bad_Name"))));
        var evidence = string.Join("\n", SecurityStatusEndpoints.Storage(Cfg(("Storage:AccountName", "stmapspoc01")))!.Evidence);
        Assert.DoesNotContain("stmapspoc01", evidence);
    }

    [Fact]
    public void Cors_rejects_wildcard_and_plain_http_hosts()
    {
        static CorsPolicy P(params string[] origins) { var p = new CorsPolicy(); foreach (var o in origins) p.Origins.Add(o); return p; }
        Assert.NotNull(SecurityStatusEndpoints.Cors(P("https://maps.example.com", "http://localhost:5173")));
        Assert.Null(SecurityStatusEndpoints.Cors(P("*")));
        Assert.Null(SecurityStatusEndpoints.Cors(P()));
        Assert.Null(SecurityStatusEndpoints.Cors(P("http://maps.example.com")));
        Assert.Null(SecurityStatusEndpoints.Cors(null));
    }

    [Fact]
    public void Inquiry_summary_follows_the_settings()
    {
        using var scope = f.Services.CreateScope();
        var endpoints = scope.ServiceProvider.GetRequiredService<EndpointDataSource>().Endpoints;
        var row = SecurityStatusEndpoints.Inquiry(endpoints, Cfg(("Inquiry:RateLimit:Permit", "3"), ("Inquiry:RateLimit:WindowMinutes", "20")))!;
        Assert.Contains("20분에 3번", row.Summary);
        Assert.Null(SecurityStatusEndpoints.Inquiry(endpoints, Cfg(("Inquiry:RateLimit:Permit", "0"))));
        Assert.Null(SecurityStatusEndpoints.Inquiry([], Cfg()));
    }

    [Fact]
    public void Access_is_not_confirmed_when_an_api_route_has_no_authorization()
    {
        using var scope = f.Services.CreateScope();
        var all = scope.ServiceProvider.GetRequiredService<EndpointDataSource>().Endpoints;
        Assert.NotNull(SecurityStatusEndpoints.Access(all));
        var bare = new RouteEndpoint(_ => Task.CompletedTask, Microsoft.AspNetCore.Routing.Patterns.RoutePatternFactory.Parse("/api/open-by-mistake"), 0, new EndpointMetadataCollection(), "bare");
        Assert.Null(SecurityStatusEndpoints.Access(all.Append(bare)));
    }
}
