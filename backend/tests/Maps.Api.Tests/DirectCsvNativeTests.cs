using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;

namespace Maps.Api.Tests;

public sealed class DirectCsvNativeTests
{
    const string Path = "/api/ai-validation/source-csv";

    [Fact]
    public async Task Native_engine_runs_without_python_and_binds_evidence_to_admin()
    {
        await using var factory = new WebApplicationFactory<Program>();
        using var app = Enabled(factory, allowDevelopment: true);
        using var admin = Client(app, "admin");
        using var viewer = Client(app, "viewer");
        using var unauthorized = app.CreateClient();
        using var anotherAdmin = Client(app, "admin");
        var csv = Convert.ToBase64String("CUST_CNT,CUST_SE_NM,UNMATCHED\r\n1,\"group,a\",pending\r\n2,group_b,followup\r\n"u8);
        using var rejected = await viewer.PostAsJsonAsync(Path, new { csv });
        Assert.Equal(HttpStatusCode.Forbidden, rejected.StatusCode);
        using var anonymous = await unauthorized.PostAsJsonAsync(Path, new { csv });
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        var result = await Analyze(admin, new { csv, referenceProvider = "local" });
        var columns = result.GetProperty("standardization").EnumerateArray().ToArray();
        var version = result.GetProperty("references").GetProperty("public").GetString();
        Assert.Equal("maps-conversion-2026-11-11", version);
        Assert.Equal(3, columns.Length);
        Assert.Equal(0, columns[2].GetProperty("candidates").GetArrayLength());
        Assert.Equal("integer", result.GetProperty("inferredColumns")[0].GetProperty("type").GetString());
        string? Candidate(int index) => columns[index].GetProperty("candidates")[0].GetProperty("id").GetString();
        var draft = await Analyze(admin, new { csv, draft = new {
            sourceRevision = result.GetProperty("revision").GetString(),
            selections = new[] {
                new { sourceId = "column-1", candidateId = Candidate(0), name = "CONTACT_COUNT", type = "decimal", version },
                new { sourceId = "column-2", candidateId = Candidate(1), name = "CUSTOMER_CATEGORY", type = "string", version }
            }
        }});
        Assert.False(draft.GetProperty("approvalEligible").GetBoolean());
        Assert.False(draft.GetProperty("executionAllowed").GetBoolean());
        Assert.False(draft.GetProperty("targetDraft").GetProperty("confirmed").GetBoolean());
        Assert.Equal(2, draft.GetProperty("targetDraft").GetProperty("columns").GetArrayLength());
        Assert.Equal("column-3", draft.GetProperty("mapping").GetProperty("unmappedSourceIds")[0].GetString());
        var previewId = draft.GetProperty("previewId").GetString();
        object Question(string text) => new { previewId, sourceId = "column-1", candidateId = Candidate(0), text };
        using var other = await anotherAdmin.PostAsJsonAsync(Path + "/assistant", Question("추천 근거"));
        Assert.Equal(HttpStatusCode.NotFound, other.StatusCode);
        using var first = await admin.PostAsJsonAsync(Path + "/assistant", Question("추천 근거는?"));
        using var second = await admin.PostAsJsonAsync(Path + "/assistant", Question("Target에 연결할 때 변환은?"));
        first.EnsureSuccessStatusCode();
        second.EnsureSuccessStatusCode();
        var reason = await first.Content.ReadAsStringAsync();
        Assert.Contains("고객수", JsonDocument.Parse(reason).RootElement.GetProperty("answer").GetString());
        var transform = await second.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Contains(transform.GetProperty("evidence").EnumerateArray(),
            item => item.GetProperty("detail").GetString()!.Contains("정수 → 소수"));
        Assert.False(transform.GetProperty("modelUsed").GetBoolean());
        Assert.DoesNotContain("group,a", reason);
    }

    [Fact]
    public async Task Public_candidates_return_dictionary_physical_name_and_domain_type()
    {
        await using var factory = new WebApplicationFactory<Program>();
        using var app = Enabled(factory, allowDevelopment: true);
        using var client = Client(app, "admin");
        var csv = Convert.ToBase64String("ID,CUST_NM\nSYNTHETIC_ID,SYNTHETIC_NAME\n"u8);
        var result = await Analyze(client, new { csv });
        var columns = result.GetProperty("standardization");
        var id = columns[0].GetProperty("candidates").EnumerateArray().Single(c => c.GetProperty("logicalName").GetString() == "아이디").GetProperty("standard");
        Assert.Equal("ID", id.GetProperty("physicalName").GetString());
        Assert.Equal("명V20", id.GetProperty("domainName").GetString());
        Assert.Equal("VARCHAR(20)", id.GetProperty("sqlType").GetString());
        var name = columns[1].GetProperty("candidates").EnumerateArray().Single(c => c.GetProperty("logicalName").GetString() == "고객명").GetProperty("standard");
        Assert.Equal("CUST_NM", name.GetProperty("physicalName").GetString());
        Assert.Equal("VARCHAR(100)", name.GetProperty("sqlType").GetString());
        Assert.False(result.GetProperty("approvalEligible").GetBoolean());
        Assert.False(result.GetProperty("executionAllowed").GetBoolean());
    }

    [Fact]
    public async Task Reviewed_ai_target_draft_retains_three_source_bindings_without_auto_approval()
    {
        await using var factory = new WebApplicationFactory<Program>();
        using var app = Enabled(factory, allowDevelopment: true);
        using var client = Client(app, "admin");
        var csv = Convert.ToBase64String(
            "consultation_id,ended_at,consultation_type\nSYNTHETIC_CASE,2026-11-20T09:00:00,inbound\n"u8);
        var source = await Analyze(client, new { csv });
        var selections = new[]
        {
            new { sourceId = "column-1", candidateId = (string?)null, name = "CONSULTATION_ID",
                type = "string", version = (string?)null, aiTerm = "상담 식별자", reviewAcknowledged = true },
            new { sourceId = "column-2", candidateId = (string?)null, name = "ENDED_AT",
                type = "datetime", version = (string?)null, aiTerm = "상담 종료 일시", reviewAcknowledged = true },
            new { sourceId = "column-3", candidateId = (string?)null, name = "CONSULTATION_TYPE",
                type = "string", version = (string?)null, aiTerm = "상담 유형", reviewAcknowledged = true }
        };
        var draft = await Analyze(client, new { csv, draft = new {
            sourceRevision = source.GetProperty("revision").GetString(), selections
        }});
        var targets = draft.GetProperty("mapping").GetProperty("targets").EnumerateArray().ToArray();
        Assert.Equal(3, targets.Length);
        Assert.Equal(0, draft.GetProperty("mapping").GetProperty("unmappedSourceIds").GetArrayLength());
        for (var index = 0; index < targets.Length; index++)
        {
            var item = targets[index];
            Assert.Equal("candidate", item.GetProperty("status").GetString());
            var link = Assert.Single(item.GetProperty("candidates").EnumerateArray());
            Assert.Equal($"column-{index + 1}", link.GetProperty("sourceId").GetString());
            Assert.Equal("reviewed_source_binding", link.GetProperty("evidence").GetString());
            Assert.Equal("identity", link.GetProperty("transform").GetString());
        }
        Assert.False(draft.GetProperty("approvalEligible").GetBoolean());
        Assert.False(draft.GetProperty("executionAllowed").GetBoolean());
        Assert.False(draft.GetProperty("targetDraft").GetProperty("confirmed").GetBoolean());
        Assert.All(draft.GetProperty("targetDraft").GetProperty("columns").EnumerateArray(),
            item => Assert.False(item.GetProperty("standardVerified").GetBoolean()));
    }

    [Fact]
    public async Task Reviewed_source_with_incompatible_type_remains_visible_as_type_review()
    {
        await using var factory = new WebApplicationFactory<Program>();
        using var app = Enabled(factory, allowDevelopment: true);
        using var client = Client(app, "admin");
        var csv = Convert.ToBase64String("event_time\nnot-a-date\n"u8);
        var source = await Analyze(client, new { csv });
        var draft = await Analyze(client, new { csv, draft = new {
            sourceRevision = source.GetProperty("revision").GetString(), selections = new[] {
                new { sourceId = "column-1", candidateId = (string?)null,
                    name = "EVENT_TIME", type = "datetime", version = (string?)null,
                    aiTerm = "이벤트 시각", reviewAcknowledged = true }
            }
        }});
        var mapped = draft.GetProperty("mapping").GetProperty("targets")[0];
        Assert.Equal("type_review", mapped.GetProperty("status").GetString());
        var link = Assert.Single(mapped.GetProperty("candidates").EnumerateArray());
        Assert.Equal("column-1", link.GetProperty("sourceId").GetString());
        Assert.Equal("reviewed_source_binding", link.GetProperty("evidence").GetString());
        Assert.Equal(JsonValueKind.Null, link.GetProperty("transform").ValueKind);
        Assert.False(draft.GetProperty("approvalEligible").GetBoolean());
    }

    [Fact]
    public async Task Native_routes_require_explicit_local_opt_in_when_entra_is_absent()
    {
        await using var factory = new WebApplicationFactory<Program>();
        using var app = Enabled(factory, allowDevelopment: false);
        using var client = Client(app, "admin");
        using var response = await client.PostAsJsonAsync(Path, new { csv = "QQox" });
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Theory]
    [InlineData("A,a\n1,2", "DUPLICATE_HEADER")]
    [InlineData("A,B\n1", "INVALID_CSV")]
    [InlineData("A\n\"unterminated", "INVALID_CSV")]
    public async Task Native_rejects_invalid_csv(string input, string expectedCode)
    {
        await using var factory = new WebApplicationFactory<Program>();
        using var app = Enabled(factory, allowDevelopment: true);
        using var client = Client(app, "admin");
        var csv = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(input));
        using var response = await client.PostAsJsonAsync(Path, new { csv });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var error = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(expectedCode, error.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Production_requires_signed_admin_token_and_allows_only_the_configured_web_origin()
    {
        const string tenant = "isolated-tenant";
        const string audience = "isolated-api";
        const string origin = "https://swa-release-test.invalid";
        var issuer = $"https://login.microsoftonline.com/{tenant}/v2.0";
        var key = new SymmetricSecurityKey(RandomNumberGenerator.GetBytes(32)) { KeyId = "isolated-key" };
        string? authFailure = null;
        var metadata = new OpenIdConnectConfiguration { Issuer = issuer };
        metadata.SigningKeys.Add(key);
        await using var factory = new EarlyHostConfiguration(new Dictionary<string, string?> {
            ["Entra:TenantId"] = tenant, ["Entra:ClientId"] = audience,
            ["ConnectionStrings:Maps"] = "Server=localhost;Database=isolated;Integrated Security=true",
            ["Cors:Origins:0"] = origin,
            ["DirectSourceCsv:Enabled"] = "true", ["DirectSourceCsv:AllowDevelopmentAuth"] = "true"
        });
        using var app = factory.WithWebHostBuilder(builder => builder.UseEnvironment("Production")
            .ConfigureServices(services => services.PostConfigure<JwtBearerOptions>(
                JwtBearerDefaults.AuthenticationScheme, options => {
                    options.ConfigurationManager = new Microsoft.IdentityModel.Protocols.StaticConfigurationManager<OpenIdConnectConfiguration>(metadata);
                    options.TokenValidationParameters.IssuerSigningKey = key;
                    options.TokenValidationParameters.ValidateIssuerSigningKey = true;
                    options.Events.OnAuthenticationFailed = context => {
                        authFailure = context.Exception.GetType().Name;
                        return Task.CompletedTask;
                    };
                })));

        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Role", "admin");
        var csv = new { csv = Convert.ToBase64String("CUST_CNT\n2"u8) };
        using var headerOnly = await client.PostAsJsonAsync(Path, csv);
        Assert.Equal(HttpStatusCode.Unauthorized, headerOnly.StatusCode);

        using var preflight = new HttpRequestMessage(HttpMethod.Options, Path);
        preflight.Headers.Add("Origin", origin);
        preflight.Headers.Add("Access-Control-Request-Method", "POST");
        preflight.Headers.Add("Access-Control-Request-Headers", "authorization,content-type");
        using var allowed = await client.SendAsync(preflight);
        Assert.Equal(origin, Assert.Single(allowed.Headers.GetValues("Access-Control-Allow-Origin")));

        using var wrongOrigin = new HttpRequestMessage(HttpMethod.Options, Path);
        wrongOrigin.Headers.Add("Origin", "https://other-origin.invalid");
        wrongOrigin.Headers.Add("Access-Control-Request-Method", "POST");
        using var denied = await client.SendAsync(wrongOrigin);
        Assert.False(denied.Headers.Contains("Access-Control-Allow-Origin"));

        void Login(string role)
        {
            var token = new JwtSecurityToken(issuer, audience,
                [new Claim("roles", role), new Claim("tid", tenant), new Claim("oid", Guid.NewGuid().ToString())],
                expires: DateTime.UtcNow.AddMinutes(2), signingCredentials: new SigningCredentials(key, SecurityAlgorithms.HmacSha256));
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",
                new JwtSecurityTokenHandler().WriteToken(token));
        }
        Login("viewer");
        using var viewer = await client.PostAsJsonAsync(Path, csv);
        Assert.True(viewer.StatusCode == HttpStatusCode.Forbidden, $"Viewer status {viewer.StatusCode}, authentication failure {authFailure}");
        Login("admin");
        var response = await Analyze(client, csv);
        Assert.False(response.GetProperty("azureSearchUsed").GetBoolean());
        Assert.False(response.GetProperty("approvalEligible").GetBoolean());
    }

    sealed class EarlyHostConfiguration(Dictionary<string, string?> settings) : WebApplicationFactory<Program>
    {
        protected override IHost CreateHost(IHostBuilder builder)
        {
            builder.ConfigureHostConfiguration(configuration => configuration.AddInMemoryCollection(settings));
            return base.CreateHost(builder);
        }
    }

    static WebApplicationFactory<Program> Enabled(WebApplicationFactory<Program> factory, bool allowDevelopment) =>
        factory.WithWebHostBuilder(builder => builder.UseEnvironment("Development").ConfigureAppConfiguration((_, config) =>
            config.AddInMemoryCollection(new Dictionary<string, string?> {
                ["DirectSourceCsv:Enabled"] = "true",
                ["DirectSourceCsv:AllowDevelopmentAuth"] = allowDevelopment.ToString(),
                ["DirectSourceCsv:PythonExecutable"] = "missing-python"
            })));

    static HttpClient Client(WebApplicationFactory<Program> app, string role)
    {
        var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Role", role);
        client.DefaultRequestHeaders.Add("X-Dev-Oid", Guid.NewGuid().ToString());
        return client;
    }

    static async Task<JsonElement> Analyze(HttpClient admin, object input)
    {
        using var response = await admin.PostAsJsonAsync(Path, input);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }
}
