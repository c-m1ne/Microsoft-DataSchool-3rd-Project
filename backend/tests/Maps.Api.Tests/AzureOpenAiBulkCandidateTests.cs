using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Azure.Core;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace Maps.Api.Tests;

public sealed class AzureOpenAiBulkCandidateTests
{
    private const string Route = "/api/ai-validation/source-csv";

    [Fact]
    public async Task Bulk_request_uses_all_uploaded_source_columns_and_one_independent_model_call()
    {
        var replies = Enumerable.Range(1, 22).Select(index => new
        {
            sourceId = $"column-{index}", status = "suggested",
            term = $"테스트컬럼{index}", reason = "입력 컬럼명으로만 추정한 합성 추천입니다."
        });
        var responseContent = JsonSerializer.Serialize(new
        {
            choices = new[] { new { message = new
            {
                content = JsonSerializer.Serialize(new { recommendations = replies })
            } } }
        });
        var handler = new StubModelHandler(HttpStatusCode.OK, responseContent);
        await using var factory = new WebApplicationFactory<Program>();
        using var app = factory.WithWebHostBuilder(builder => builder.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["DirectSourceCsv:Enabled"] = "true",
                ["DirectSourceCsv:AllowDevelopmentAuth"] = "true",
                ["Ai:OpenAiEnabled"] = "true",
                ["Ai:OpenAiEndpoint"] = "https://synthetic-openai.openai.azure.com",
                ["Ai:OpenAiDeployment"] = "test-deployment"
            }))
            .ConfigureTestServices(services =>
            {
                services.AddSingleton<TokenCredential>(new SyntheticCredential());
                services.AddHttpClient("maps-openai").ConfigurePrimaryHttpMessageHandler(() => handler);
            }));
        using var client = Client(app);
        var headers = string.Join(",", Enumerable.Range(1, 22).Select(index =>
            index == 1 ? "CUST_NM" : $"IN_FIELD_{index}"));
        var row = string.Join(",", Enumerable.Repeat("synthetic-row-only", 22));
        var csv = Convert.ToBase64String(Encoding.UTF8.GetBytes(headers + "\n" + row + "\n"));
        using var previewResponse = await client.PostAsJsonAsync(Route, new { csv });
        previewResponse.EnsureSuccessStatusCode();
        var preview = await previewResponse.Content.ReadFromJsonAsync<JsonElement>();
        var previewId = preview.GetProperty("previewId").GetString();

        using var response = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId, sourceId = "__all__", candidateId = (string?)null,
            text = "현재 Source 전체 컬럼을 추천해줘",
            columnContexts = new[] { new
            {
                sourceId = "column-2", customerMetadata = "Synthetic metadata",
                businessDefinition = "Synthetic business definition"
            } }
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(payload.GetProperty("modelUsed").GetBoolean());
        Assert.False(payload.GetProperty("azureSearchUsed").GetBoolean());
        Assert.Equal("not_applicable", payload.GetProperty("recommendationSource").GetString());
        var answer = payload.GetProperty("answer").GetString();
        Assert.Contains("전체 22개", answer);
        Assert.Contains("IN_FIELD_1", answer);
        Assert.Contains("IN_FIELD_22", answer);
        Assert.Contains("테스트컬럼22", answer);
        Assert.Contains("MAPS 표준 후보", answer);
        Assert.Contains("고객명", answer);
        Assert.Contains("Azure OpenAI 독립 후보", answer);
        Assert.Equal(1, handler.RequestCount);
        Assert.Contains("IN_FIELD_22", handler.Body);
        Assert.Contains("Synthetic business definition", handler.Body);
        Assert.DoesNotContain("synthetic-row-only", handler.Body);
        Assert.DoesNotContain("고객명", handler.Body);
        Assert.DoesNotContain("dictionaryRevision", handler.Body);
        Assert.DoesNotContain("verifiedEvidence", handler.Body);
        Assert.DoesNotContain("localExactDictionaryCandidates", handler.Body);

        using var another = Client(app);
        using var forbidden = await another.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId, sourceId = "__all__", candidateId = (string?)null,
            text = "전체 컬럼 추천해줘"
        });
        Assert.Equal(HttpStatusCode.NotFound, forbidden.StatusCode);
        Assert.Equal(1, handler.RequestCount);
    }

    [Fact]
    public async Task Bulk_request_rejects_unknown_reference_context_before_model_call()
    {
        var handler = new StubModelHandler(HttpStatusCode.OK, "{}");
        await using var factory = new WebApplicationFactory<Program>();
        using var app = factory.WithWebHostBuilder(builder => builder.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["DirectSourceCsv:Enabled"] = "true",
                ["DirectSourceCsv:AllowDevelopmentAuth"] = "true",
                ["Ai:OpenAiEnabled"] = "true",
                ["Ai:OpenAiEndpoint"] = "https://synthetic-openai.openai.azure.com",
                ["Ai:OpenAiDeployment"] = "test-deployment"
            }))
            .ConfigureTestServices(services =>
            {
                services.AddSingleton<TokenCredential>(new SyntheticCredential());
                services.AddHttpClient("maps-openai").ConfigurePrimaryHttpMessageHandler(() => handler);
            }));
        using var client = Client(app);
        using var previewResponse = await client.PostAsJsonAsync(Route, new
        {
            csv = Convert.ToBase64String("FIELD_A\nsynthetic\n"u8)
        });
        previewResponse.EnsureSuccessStatusCode();
        var preview = await previewResponse.Content.ReadFromJsonAsync<JsonElement>();
        using var response = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId = preview.GetProperty("previewId").GetString(),
            sourceId = "__all__", candidateId = (string?)null, text = "전체 컬럼 추천해줘",
            columnContexts = new[] { new { sourceId = "column-99", customerMetadata = "Invalid", businessDefinition = (string?)null } }
        });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(0, handler.RequestCount);
    }

    private static HttpClient Client(WebApplicationFactory<Program> app)
    {
        var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Role", "admin");
        client.DefaultRequestHeaders.Add("X-Dev-Oid", Guid.NewGuid().ToString());
        return client;
    }

    private sealed class SyntheticCredential : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            new("synthetic-token", DateTimeOffset.UtcNow.AddHours(1));

        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            ValueTask.FromResult(GetToken(requestContext, cancellationToken));
    }

    private sealed class StubModelHandler(HttpStatusCode status, string content) : HttpMessageHandler
    {
        public int RequestCount { get; private set; }
        public string? Body { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request, CancellationToken cancellationToken)
        {
            RequestCount++;
            Body = await request.Content!.ReadAsStringAsync(cancellationToken);
            return new HttpResponseMessage(status) { Content = new StringContent(content) };
        }
    }
}
