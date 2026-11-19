using Azure.Core;
using Maps.Api.Integrations;
using Microsoft.Extensions.Configuration;
using System.Net;
using System.Text.Json;

namespace Maps.Api.Tests;

public class AzurePublicStandardsTests
{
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
