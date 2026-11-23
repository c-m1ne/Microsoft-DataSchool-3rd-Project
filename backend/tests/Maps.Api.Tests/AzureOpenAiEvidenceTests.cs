using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Azure.Core;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace Maps.Api.Tests;

public sealed class AzureOpenAiEvidenceTests
{
    private const string Route = "/api/ai-validation/source-csv";

    [Fact]
    public async Task Enabled_model_with_missing_configuration_fails_closed_after_preview_authorization()
    {
        await using var factory = new WebApplicationFactory<Program>();
        using var app = factory.WithWebHostBuilder(builder => builder.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(
                Settings(endpoint: "", deployment: ""))));
        using var client = Client(app);
        var previewId = await CreatePreview(client);
        using var response = await client.PostAsJsonAsync(Route + "/assistant",
            Question(previewId, "What is the inferred type?"));

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        var error = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("AZURE_OPENAI_UNAVAILABLE", error.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Enabled_model_uses_scoped_evidence_and_marks_a_real_model_response()
    {
        var handler = new StubModelHandler(HttpStatusCode.OK,
            """{"choices":[{"message":{"content":"Synthetic model response; no approval."}}]}""");
        await using var factory = new WebApplicationFactory<Program>();
        using var app = factory.WithWebHostBuilder(builder => builder.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(Settings()))
            .ConfigureTestServices(services =>
            {
                services.AddSingleton<TokenCredential>(new SyntheticCredential());
                services.AddHttpClient("maps-openai").ConfigurePrimaryHttpMessageHandler(() => handler);
            }));
        using var client = Client(app);
        var previewId = await CreatePreview(client);
        using var response = await client.PostAsJsonAsync(Route + "/assistant",
            Question(previewId, "Explain the source type."));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(payload.GetProperty("modelUsed").GetBoolean());
        Assert.False(payload.GetProperty("azureSearchUsed").GetBoolean());
        Assert.Equal("Synthetic model response; no approval.", payload.GetProperty("answer").GetString());
        Assert.Equal(previewId, payload.GetProperty("previewId").GetString());
        Assert.Equal(1, handler.RequestCount);
        Assert.Equal("https://synthetic-openai.openai.azure.com/openai/v1/chat/completions", handler.RequestUrl);
        Assert.Equal("Bearer synthetic-token", handler.Authorization);
        Assert.NotNull(handler.Body);
        using var body = JsonDocument.Parse(handler.Body!);
        Assert.Equal("test-deployment", body.RootElement.GetProperty("model").GetString());
        Assert.Equal(2, body.RootElement.GetProperty("messages").GetArrayLength());
        Assert.Contains("Explain the source type.", handler.Body!);
        Assert.DoesNotContain("private-row-marker", handler.Body!);

        using var anotherAdmin = Client(app);
        using var denied = await anotherAdmin.PostAsJsonAsync(Route + "/assistant",
            Question(previewId, "Explain the source type."));
        Assert.Equal(HttpStatusCode.NotFound, denied.StatusCode);
        Assert.Equal(1, handler.RequestCount);
    }

    [Fact]
    public async Task Mapping_explanation_receives_target_column_separately_from_dictionary_term()
    {
        var handler = new StubModelHandler(HttpStatusCode.OK,
            """{"choices":[{"message":{"content":"Synthetic mapping review; no approval."}}]}""");
        await using var factory = new WebApplicationFactory<Program>();
        using var app = factory.WithWebHostBuilder(builder => builder.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(Settings()))
            .ConfigureTestServices(services =>
            {
                services.AddSingleton<TokenCredential>(new SyntheticCredential());
                services.AddHttpClient("maps-openai").ConfigurePrimaryHttpMessageHandler(() => handler);
            }));
        using var client = Client(app);
        var csv = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes("고객번호\nA001\n"));
        var target = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(
            "column_name,data_type,standard_term\nCUST_ID,string,고객번호\n"));
        using var created = await client.PostAsJsonAsync(Route, new { csv, target, targetFormat = "csv" });
        Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        var preview = await created.Content.ReadFromJsonAsync<JsonElement>();
        using var response = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId = preview.GetProperty("previewId").GetString(),
            sourceId = "column-1", candidateId = (string?)null, text = "Explain mapping to CUST_ID."
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var payload = JsonDocument.Parse(handler.Body!);
        using var nested = JsonDocument.Parse(payload.RootElement.GetProperty("messages")[1]
            .GetProperty("content").GetString()!);
        var candidates = nested.RootElement.GetProperty("mappingCandidates");
        Assert.Equal(JsonValueKind.Array, candidates.ValueKind);
        Assert.Contains(candidates.EnumerateArray(), item =>
            item.GetProperty("targetColumn").GetString() == "CUST_ID" &&
            item.GetProperty("targetType").GetString() == "string");
        Assert.DoesNotContain("A001", handler.Body!);
    }

    [Fact]
    public async Task Customer_supplied_context_is_separated_from_verified_evidence()
    {
        var handler = new StubModelHandler(HttpStatusCode.OK,
            """{"choices":[{"message":{"content":"Synthetic unverified context explanation"}}]}""");
        await using var factory = new WebApplicationFactory<Program>();
        using var app = factory.WithWebHostBuilder(builder => builder.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(Settings()))
            .ConfigureTestServices(services =>
            {
                services.AddSingleton<TokenCredential>(new SyntheticCredential());
                services.AddHttpClient("maps-openai").ConfigurePrimaryHttpMessageHandler(() => handler);
            }));
        using var client = Client(app);
        var previewId = await CreatePreview(client);
        using var response = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId, sourceId = "column-1", candidateId = (string?)null, text = "Explain the source type.",
            customerMetadata = "Customer description", businessDefinition = "Inbound consultation identifier"
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = JsonDocument.Parse(handler.Body!);
        var context = body.RootElement.GetProperty("messages")[1].GetProperty("content").GetString();
        using var nested = JsonDocument.Parse(context!);
        var uploaded = nested.RootElement.GetProperty("customerProvidedContext");
        Assert.Equal("Customer description", uploaded.GetProperty("metadata").GetString());
        Assert.Equal("Inbound consultation identifier", uploaded.GetProperty("businessDefinition").GetString());
        Assert.False(uploaded.GetProperty("verified").GetBoolean());
        Assert.DoesNotContain("private-row-marker", handler.Body!);
    }

    [Fact]
    public async Task Model_failure_does_not_fall_back_to_a_misleading_success()
    {
        var handler = new StubModelHandler(HttpStatusCode.TooManyRequests, "{}");
        await using var factory = new WebApplicationFactory<Program>();
        using var app = factory.WithWebHostBuilder(builder => builder.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(Settings()))
            .ConfigureTestServices(services =>
            {
                services.AddSingleton<TokenCredential>(new SyntheticCredential());
                services.AddHttpClient("maps-openai").ConfigurePrimaryHttpMessageHandler(() => handler);
            }));
        using var client = Client(app);
        var previewId = await CreatePreview(client);
        using var response = await client.PostAsJsonAsync(Route + "/assistant",
            Question(previewId, "Explain the source type."));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        var error = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("AZURE_OPENAI_UNAVAILABLE", error.GetProperty("code").GetString());
        Assert.Equal(1, handler.RequestCount);
    }

    [Fact]
    public async Task Missing_dictionary_match_generates_separately_labeled_ai_draft()
    {
        var handler = new StubModelHandler(HttpStatusCode.OK,
            """{"choices":[{"message":{"content":"{\"status\":\"suggested\",\"term\":\"상담 식별자\",\"reason\":\"식별자 이름에서 의미를 추정했습니다.\"}"}}]}""");
        await using var factory = new WebApplicationFactory<Program>();
        using var app = factory.WithWebHostBuilder(builder => builder.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(Settings()))
            .ConfigureTestServices(services =>
            {
                services.AddSingleton<TokenCredential>(new SyntheticCredential());
                services.AddHttpClient("maps-openai").ConfigurePrimaryHttpMessageHandler(() => handler);
            }));
        using var client = Client(app);
        var previewId = await CreatePreview(client, "UNLISTED_SYNTH_FIELD\nprivate-row-marker\n");
        using var response = await client.PostAsJsonAsync(Route + "/assistant", Question(previewId, "표준용어 추천해줘"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("ai_new", payload.GetProperty("recommendationSource").GetString());
        Assert.Equal("상담 식별자", payload.GetProperty("suggestedTerm").GetString());
        Assert.True(payload.GetProperty("modelUsed").GetBoolean());
        Assert.Contains("MAPS 표준", payload.GetProperty("answer").GetString());
        Assert.Contains("Azure OpenAI(GPT) 독립 추천", payload.GetProperty("answer").GetString());
        Assert.Contains("AI 신규생성 후보", payload.GetProperty("answer").GetString());
        Assert.False(payload.GetProperty("azureSearchUsed").GetBoolean());
        Assert.Equal(1, handler.RequestCount);
        Assert.DoesNotContain("private-row-marker", handler.Body);
    }

    [Fact]
    public async Task Existing_dictionary_match_also_gets_an_independent_model_suggestion()
    {
        var handler = new StubModelHandler(HttpStatusCode.OK,
            """{"choices":[{"message":{"content":"{\"status\":\"suggested\",\"term\":\"고객 이름\",\"reason\":\"컬럼명의 의미를 독립 추정했습니다.\"}"}}]}""");
        await using var factory = new WebApplicationFactory<Program>();
        using var app = factory.WithWebHostBuilder(builder => builder.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(Settings()))
            .ConfigureTestServices(services =>
            {
                services.AddSingleton<TokenCredential>(new SyntheticCredential());
                services.AddHttpClient("maps-openai").ConfigurePrimaryHttpMessageHandler(() => handler);
            }));
        using var client = Client(app);
        var previewId = await CreatePreview(client, "CUST_NM\nSYNTHETIC_A\n");
        using var response = await client.PostAsJsonAsync(Route + "/assistant", Question(previewId, "기존 표준 후보 추천해줘"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("existing_standard", payload.GetProperty("recommendationSource").GetString());
        Assert.True(payload.GetProperty("modelUsed").GetBoolean());
        Assert.Contains("MAPS 표준", payload.GetProperty("answer").GetString());
        Assert.Contains("고객명", payload.GetProperty("answer").GetString());
        Assert.Contains("Azure OpenAI(GPT) 독립 추천", payload.GetProperty("answer").GetString());
        Assert.Contains("고객 이름", payload.GetProperty("answer").GetString());
        Assert.Equal(1, handler.RequestCount);
        Assert.DoesNotContain("localExactDictionaryCandidates", handler.Body);
        Assert.DoesNotContain("고객명", handler.Body);
        Assert.DoesNotContain("dictionaryRevision", handler.Body);
        Assert.DoesNotContain("verifiedEvidence", handler.Body);
        Assert.DoesNotContain("SYNTHETIC_A", handler.Body);
    }

    [Fact]
    public async Task Ai_uncertainty_returns_review_hold_instead_of_a_made_up_standard()
    {
        var handler = new StubModelHandler(HttpStatusCode.OK,
            """{"choices":[{"message":{"content":"{\"status\":\"held\",\"term\":\"\",\"reason\":\"업무 의미가 불분명합니다.\"}"}}]}""");
        await using var factory = new WebApplicationFactory<Program>();
        using var app = factory.WithWebHostBuilder(builder => builder.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(Settings()))
            .ConfigureTestServices(services =>
            {
                services.AddSingleton<TokenCredential>(new SyntheticCredential());
                services.AddHttpClient("maps-openai").ConfigurePrimaryHttpMessageHandler(() => handler);
            }));
        using var client = Client(app);
        var previewId = await CreatePreview(client, "UNLISTED_SYNTH_FIELD\nprivate-row-marker\n");
        using var response = await client.PostAsJsonAsync(Route + "/assistant", Question(previewId, "표준용어 추천해줘"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("held", payload.GetProperty("recommendationSource").GetString());
        Assert.Equal(JsonValueKind.Null, payload.GetProperty("suggestedTerm").ValueKind);
        Assert.True(payload.GetProperty("modelUsed").GetBoolean());
    }

    private static Dictionary<string, string?> Settings(string endpoint = "https://synthetic-openai.openai.azure.com", string deployment = "test-deployment") => new()
    {
        ["DirectSourceCsv:Enabled"] = "true",
        ["DirectSourceCsv:AllowDevelopmentAuth"] = "true",
        ["Ai:OpenAiEnabled"] = "true",
        ["Ai:OpenAiEndpoint"] = endpoint,
        ["Ai:OpenAiDeployment"] = deployment
    };

    private static object Question(string? previewId, string text) =>
        new { previewId, sourceId = "column-1", candidateId = (string?)null, text };

    private static HttpClient Client(WebApplicationFactory<Program> app)
    {
        var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Role", "admin");
        client.DefaultRequestHeaders.Add("X-Dev-Oid", Guid.NewGuid().ToString());
        return client;
    }

    private static async Task<string?> CreatePreview(HttpClient client, string source = "CUSTOMER_COUNT\nprivate-row-marker\n")
    {
        var csv = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(source));
        using var response = await client.PostAsJsonAsync(Route, new { csv });
        response.EnsureSuccessStatusCode();
        var value = await response.Content.ReadFromJsonAsync<JsonElement>();
        return value.GetProperty("previewId").GetString();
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
        public string? RequestUrl { get; private set; }
        public string? Authorization { get; private set; }
        public string? Body { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            RequestCount++;
            RequestUrl = request.RequestUri?.ToString();
            Authorization = request.Headers.Authorization?.ToString();
            Body = await request.Content!.ReadAsStringAsync(cancellationToken);
            return new HttpResponseMessage(status) { Content = new StringContent(content) };
        }
    }
}
