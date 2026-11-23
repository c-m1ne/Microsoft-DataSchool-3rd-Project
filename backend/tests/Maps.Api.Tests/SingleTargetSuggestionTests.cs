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

namespace Maps.Api.Tests;

public sealed class SingleTargetSuggestionTests
{
    private const string Route = "/api/ai-validation/source-csv";

    [Fact]
    public async Task A_business_concept_returns_only_one_source_bound_target_proposal()
    {
        const string aiResponse = """
            {"status":"suggested","sourceId":"column-2","term":"상담 인입 유형","reason":"인입 방식 항목으로 해석됩니다."}
            """;
        var handler = new ModelHandler(Reply(aiResponse));
        using var app = App(handler);
        using var client = Client(app);
        var previewId = await Prepare(client);

        using var response = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId, sourceId = "__single__", candidateId = (string?)null,
            text = "인바운드 추천해줘"
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("ai_new", result.GetProperty("recommendationSource").GetString());
        Assert.Equal("column-2", result.GetProperty("singleSourceId").GetString());
        Assert.Equal("inbound_type", result.GetProperty("singleSourceName").GetString());
        Assert.Equal("상담 인입 유형", result.GetProperty("suggestedTerm").GetString());
        Assert.True(result.GetProperty("modelUsed").GetBoolean());
        Assert.False(result.TryGetProperty("bulkRecommendations", out _));
        Assert.Equal(1, handler.RequestCount);
        Assert.NotNull(handler.Body);
        Assert.DoesNotContain("SYNTHETIC_PRIVATE_ROW", handler.Body);
        using var sent = JsonDocument.Parse(handler.Body!);
        using var context = JsonDocument.Parse(sent.RootElement.GetProperty("messages")[1]
            .GetProperty("content").GetString()!);
        Assert.Equal("인바운드 추천해줘", context.RootElement.GetProperty("requestedConcept").GetString());
        Assert.Equal(3, context.RootElement.GetProperty("sourceColumns").GetArrayLength());
    }

    [Fact]
    public async Task An_ambiguous_single_request_is_held_without_a_candidate()
    {
        const string aiResponse = """
            {"status":"held","sourceId":null,"term":null,"reason":"원본 컬럼을 특정할 단서가 없습니다."}
            """;
        var handler = new ModelHandler(Reply(aiResponse));
        using var app = App(handler);
        using var client = Client(app);
        var previewId = await Prepare(client);

        using var response = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId, sourceId = "__single__", candidateId = (string?)null,
            text = "추천해줘"
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("held", result.GetProperty("recommendationSource").GetString());
        Assert.Equal(JsonValueKind.Null, result.GetProperty("singleSourceId").ValueKind);
        Assert.Equal(JsonValueKind.Null, result.GetProperty("suggestedTerm").ValueKind);
        Assert.True(result.GetProperty("modelUsed").GetBoolean());
    }

    [Theory]
    [InlineData("""{"status":"suggested","sourceId":"column-99","term":"허위 항목","reason":"존재하지 않는 원본입니다."}""")]
    [InlineData("""{"status":"suggested","sourceId":"column-2","term":"테스트 후보","reason":""}""")]
    [InlineData("""{"status":"suggested","sourceId":"column-2","term":"테스트 후보","reason":"후보입니다.","other":"ignored"}""")]
    public async Task Rejects_nonexistent_source_or_invalid_reason_and_never_auto_approves(string aiResponse)
    {
        var handler = new ModelHandler(Reply(aiResponse));
        using var app = App(handler);
        using var client = Client(app);
        var previewId = await Prepare(client);
        using var response = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId, sourceId = "__single__", candidateId = (string?)null,
            text = "인바운드 추천해줘"
        });
        if (aiResponse.Contains("\"other\""))
        {
            // Extra benign fields cannot grant approval; only the validated schema is returned.
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var accepted = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.False(accepted.TryGetProperty("approved", out _));
            Assert.False(accepted.TryGetProperty("other", out _));
            return;
        }
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
    }

    [Fact]
    public async Task Other_session_cannot_reuse_source_preview()
    {
        var handler = new ModelHandler(Reply("""
            {"status":"held","sourceId":null,"term":null,"reason":"판단 보류"}
            """));
        using var app = App(handler);
        using var creator = Client(app);
        var previewId = await Prepare(creator);
        using var otherUser = Client(app);
        using var response = await otherUser.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId, sourceId = "__single__", candidateId = (string?)null, text = "추천해줘"
        });
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Equal(0, handler.RequestCount);
    }

    private static WebApplicationFactory<Program> App(ModelHandler handler)
    {
        var app = new WebApplicationFactory<Program>();
        return app.WithWebHostBuilder(builder => builder.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["DirectSourceCsv:Enabled"] = "true",
                ["DirectSourceCsv:AllowDevelopmentAuth"] = "true",
                ["Ai:OpenAiEnabled"] = "true",
                ["Ai:OpenAiEndpoint"] = "https://synthetic-openai.openai.azure.com",
                ["Ai:OpenAiDeployment"] = "synthetic-deployment"
            }))
            .ConfigureTestServices(services =>
            {
                services.AddSingleton<TokenCredential>(new SyntheticCredential());
                services.AddHttpClient("maps-openai").ConfigurePrimaryHttpMessageHandler(() => handler);
            }));
    }

    private static HttpClient Client(WebApplicationFactory<Program> app)
    {
        var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Role", "admin");
        client.DefaultRequestHeaders.Add("X-Dev-Oid", Guid.NewGuid().ToString());
        return client;
    }

    private static async Task<string> Prepare(HttpClient client)
    {
        const string sample = "consultation_id,inbound_type,agent_id\nSYNTHETIC_PRIVATE_ROW,phone,emp\n";
        var csv = Convert.ToBase64String(Encoding.UTF8.GetBytes(sample));
        using var response = await client.PostAsJsonAsync(Route, new { csv });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var preview = await response.Content.ReadFromJsonAsync<JsonElement>();
        return preview.GetProperty("previewId").GetString()!;
    }

    private static string Reply(string content) =>
        JsonSerializer.Serialize(new { choices = new[] { new { message = new { content } } } });

    private sealed class SyntheticCredential : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext context, CancellationToken token) =>
            new("synthetic-token", DateTimeOffset.UtcNow.AddHours(1));
        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext context, CancellationToken token) =>
            ValueTask.FromResult(GetToken(context, token));
    }

    private sealed class ModelHandler(string response) : HttpMessageHandler
    {
        public int RequestCount { get; private set; }
        public string? Body { get; private set; }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            RequestCount++;
            Body = await request.Content!.ReadAsStringAsync(token);
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(response) };
        }
    }
}
