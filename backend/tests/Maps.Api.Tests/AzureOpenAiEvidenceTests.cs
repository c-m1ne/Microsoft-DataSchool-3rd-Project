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

    private static async Task<string?> CreatePreview(HttpClient client)
    {
        var csv = Convert.ToBase64String("CUSTOMER_COUNT\nprivate-row-marker\n"u8);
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
