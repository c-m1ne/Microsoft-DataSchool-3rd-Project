using Azure.Core;
using Azure.Identity;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace Maps.Api.Tests;

public class AzurePublicStandardsTests
{
    [Fact]
    public void App_Service_uses_the_system_assigned_identity()
    {
        Assert.IsType<ManagedIdentityCredential>(AzurePublicStandards.CreateCredential("app-service-instance"));
        Assert.IsType<DefaultAzureCredential>(AzurePublicStandards.CreateCredential(null));
    }

    [Fact]
    public async Task Public_standards_HTTP_enforces_roles_and_serializes_results_and_errors()
    {
        using var factory = new ApiTests.Factory();
        using var host = factory.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<AzurePublicStandards>();
            services.AddScoped(_ => new AzurePublicStandards(new HttpClient(new Handler((request, _) =>
            {
                if (request.RequestUri!.AbsolutePath == "/openai/v1/responses")
                    throw new HttpRequestException("private upstream diagnostic");
                return Task.FromResult(
                    """{"value":[{"reference_id":"term-1","reference_type":"standard_term","label":"고객","definition":"공개 정의","catalog_version":"v1","aliases":["CUST"]}]}""");
            })), new Credential(), Config()));
        }));
        using var client = host.CreateClient();
        const string path = "/api/ai/public-standards";

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(path)).StatusCode);
        client.DefaultRequestHeaders.Add("X-Dev-Role", "requester");
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync(path)).StatusCode);
        client.DefaultRequestHeaders.Remove("X-Dev-Role");
        client.DefaultRequestHeaders.Add("X-Dev-Role", "viewer");

        using var success = await client.GetAsync(path + "?query=CUST");
        Assert.Equal(HttpStatusCode.OK, success.StatusCode);
        Assert.True(success.Headers.CacheControl?.NoStore);
        using var payload = JsonDocument.Parse(await success.Content.ReadAsStringAsync());
        var row = Assert.Single(payload.RootElement.EnumerateArray());
        Assert.Equal("term-1", row.GetProperty("id").GetString());
        Assert.Equal("고객", row.GetProperty("label").GetString());
        Assert.Equal("CUST", row.GetProperty("aliases")[0].GetString());

        using var failure = await client.PostAsJsonAsync(path + "/explain", new { query = "CUST" });
        Assert.Equal(HttpStatusCode.BadGateway, failure.StatusCode);
        Assert.True(failure.Headers.CacheControl?.NoStore);
        var error = await failure.Content.ReadAsStringAsync();
        Assert.Contains("AI_UPSTREAM_FAILED", error);
        Assert.DoesNotContain("private upstream diagnostic", error);
        using var invalid = await client.GetAsync(path + "?query=" + new string('x', 121));
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
    }

    [Fact]
    public async Task Explain_uses_public_search_filter_and_sends_only_the_result_to_OpenAI()
    {
        const string query = "private-lookup-text";
        var requests = new List<(Uri Uri, JsonElement Body, string? Auth)>();
        using var client = new HttpClient(new Handler(async (request, ct) =>
        {
            using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(ct));
            requests.Add((request.RequestUri!, body.RootElement.Clone(), request.Headers.Authorization?.Parameter));
            return request.RequestUri!.Host.EndsWith(".search.windows.net") ?
                """{"value":[{"reference_id":"term-1","reference_type":"standard_term","label":"고객","definition":"공개 정의","catalog_version":"v1","aliases":["CUST"]}]}""" :
                """{"status":"completed","output":[{"type":"reasoning"},{"type":"message","content":[{"type":"output_text","text":"공개 표준 설명"}]}]}""";
        }));
        var credentials = new Credential();
        var service = new AzurePublicStandards(client, credentials, Config());
        var result = await service.ExplainAsync(query, CancellationToken.None);

        Assert.Equal("공개 표준 설명", result.Text);
        Assert.Equal("term-1", Assert.Single(result.Sources).Id);
        var search = requests[0];
        Assert.Equal(query, search.Body.GetProperty("search").GetString());
        Assert.Contains("origin eq 'public_standard' and customer_id eq null and project_id eq null", search.Body.GetProperty("filter").GetString());
        Assert.Contains("license_verified eq true", search.Body.GetProperty("filter").GetString());
        var model = requests[1];
        Assert.Equal("/openai/v1/responses", model.Uri.AbsolutePath);
        Assert.False(model.Body.GetProperty("store").GetBoolean());
        Assert.DoesNotContain(query, model.Body.GetRawText());
        Assert.Contains("term-1", model.Body.GetProperty("input").GetString());
        Assert.Equal("token", search.Auth);
        Assert.Equal("token", model.Auth);
        Assert.Equal(new[] { "https://search.azure.com/.default", "https://cognitiveservices.azure.com/.default" }, credentials.Scopes);
    }

    [Fact]
    public async Task Explain_with_no_sources_never_invokes_the_model()
    {
        using var client = new HttpClient(new Handler((request, _) =>
        {
            Assert.EndsWith(".search.windows.net", request.RequestUri!.Host);
            return Task.FromResult("""{"value":[]}""");
        }));
        var credentials = new Credential();
        var result = await new AzurePublicStandards(client, credentials, Config()).ExplainAsync("고객", CancellationToken.None);
        Assert.Null(result.Text);
        Assert.Empty(result.Sources);
        Assert.Single(credentials.Scopes);
    }

    [Fact]
    public async Task Follow_up_reloads_the_same_public_versions_and_uses_only_the_chosen_task()
    {
        const string searchResults = """
            {"value":[{"reference_id":"term-1","reference_type":"standard_term","label":"Customer","definition":"A public definition","catalog_version":"v1","aliases":[]}]}
            """;
        const string modelResult = """
            {"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"A synthetic answer"}]}]}
            """;
        var modelRequests = new List<JsonElement>();
        var searchRequests = new List<JsonElement>();
        using var client = new HttpClient(new Handler(async (request, ct) =>
        {
            using var document = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(ct));
            if (request.RequestUri!.AbsolutePath == "/openai/v1/responses")
            {
                modelRequests.Add(document.RootElement.Clone());
                return modelResult;
            }
            searchRequests.Add(document.RootElement.Clone());
            return searchResults;
        }));
        var service = new AzurePublicStandards(client, new Credential(), Config());
        var first = await service.ExplainAsync("lookup-only context", CancellationToken.None);
        var keys = first.Sources.Select(item => new AiPublicSourceKey(item.Id, item.Version)).ToArray();
        var second = await service.FollowUpAsync("summarize", keys, CancellationToken.None);
        var third = await service.FollowUpAsync("compare", keys, CancellationToken.None);
        Assert.Equal(first.Sources.Select(item => item.Id), second.Sources.Select(item => item.Id));
        Assert.Equal(second.Sources.Select(item => item.Version), third.Sources.Select(item => item.Version));
        Assert.Equal(3, modelRequests.Count);
        Assert.NotEqual(modelRequests[1].GetProperty("instructions").GetString(), modelRequests[2].GetProperty("instructions").GetString());
        foreach (var request in modelRequests)
        {
            Assert.Equal(modelRequests[0].GetProperty("input").GetString(), request.GetProperty("input").GetString());
            Assert.DoesNotContain("lookup-only context", request.GetRawText());
            Assert.DoesNotContain("A synthetic answer", request.GetRawText());
            Assert.False(request.GetProperty("store").GetBoolean());
        }
        foreach (var request in searchRequests.Skip(1))
        {
            Assert.Equal("*", request.GetProperty("search").GetString());
            Assert.Contains("license_verified eq true and origin eq 'public_standard' and customer_id eq null and project_id eq null",
                request.GetProperty("filter").GetString());
            Assert.Contains("reference_id eq 'term-1' and catalog_version eq 'v1'", request.GetProperty("filter").GetString());
        }
        var stale = await service.FollowUpAsync("summarize", [new("term-1", "v0")], CancellationToken.None);
        Assert.Null(stale.Text);
        Assert.Empty(stale.Sources);
        Assert.Equal(3, modelRequests.Count);
    }

    [Fact]
    public async Task Follow_up_HTTP_rejects_unapproved_question_kinds_and_duplicate_references()
    {
        using var factory = new ApiTests.Factory();
        using var client = factory.CreateClient();
        const string path = "/api/ai/public-standards/follow-up";
        var keys = new[] { new AiPublicSourceKey("term-1", "v1") };
        using var unauthorized = await client.PostAsJsonAsync(path, new { kind = "summarize", sources = keys });
        Assert.Equal(HttpStatusCode.Unauthorized, unauthorized.StatusCode);
        client.DefaultRequestHeaders.Add("X-Dev-Role", "viewer");
        using var invalid = await client.PostAsJsonAsync(path, new { kind = "free text", sources = keys });
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        using var duplicate = await client.PostAsJsonAsync(path, new { kind = "summarize", sources = keys.Concat(keys) });
        Assert.Equal(HttpStatusCode.BadRequest, duplicate.StatusCode);
        using var unconfigured = await client.PostAsJsonAsync(path, new { kind = "summarize", sources = keys });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, unconfigured.StatusCode);
    }

    static IConfiguration Config() => new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
    {
        ["Ai:SearchEndpoint"] = "https://maps.search.windows.net",
        ["Ai:SearchIndex"] = "public-standards",
        ["Ai:OpenAiEndpoint"] = "https://maps.openai.azure.com",
        ["Ai:OpenAiDeployment"] = "test-deployment",
    }).Build();

    sealed class Credential : TokenCredential
    {
        public List<string> Scopes { get; } = [];
        public override AccessToken GetToken(TokenRequestContext context, CancellationToken ct)
        {
            Scopes.Add(Assert.Single(context.Scopes));
            return new("token", DateTimeOffset.UtcNow.AddMinutes(5));
        }

        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext context, CancellationToken ct) => new(GetToken(context, ct));
    }

    sealed class Handler(Func<HttpRequestMessage, CancellationToken, Task<string>> respond) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) =>
            new(HttpStatusCode.OK) { Content = new StringContent(await respond(request, ct)) };
    }
}
