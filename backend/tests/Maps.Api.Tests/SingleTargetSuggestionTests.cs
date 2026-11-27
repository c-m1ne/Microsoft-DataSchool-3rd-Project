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

    [Fact]
    public async Task Generic_recommendation_uses_bounded_context_and_returns_one_candidate()
    {
        var handler = new ModelHandler(Reply("""
            {"status":"suggested","sourceId":"column-2","term":"상담 인입 유형","reason":"미사용 원본 컬럼을 기준으로 제안했습니다.","answer":null}
            """));
        using var app = App(handler);
        using var client = Client(app);
        var previewId = await Prepare(client);
        using var response = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId, sourceId = "__single__", candidateId = (string?)null, text = "추천해줘",
            excludedSourceIds = new[] { "column-1" }, preferredSourceId = (string?)null,
            recentTurns = new[]
            {
                new { role = "user", text = "인바운드 스키마를 살펴봐줘" },
                new { role = "assistant", text = "원본 컬럼 정보를 검토했습니다." }
            }
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("ai_new", result.GetProperty("recommendationSource").GetString());
        Assert.Equal("column-2", result.GetProperty("singleSourceId").GetString());
        Assert.Equal("상담 인입 유형", result.GetProperty("suggestedTerm").GetString());
        Assert.False(result.TryGetProperty("bulkRecommendations", out _));
        using var request = JsonDocument.Parse(handler.Body!);
        var messages = request.RootElement.GetProperty("messages");
        Assert.Contains("meaning is partly ambiguous, prefer status suggested", messages[0].GetProperty("content").GetString()!);
        Assert.Contains("state the assumption and review needs", messages[0].GetProperty("content").GetString()!);
        Assert.DoesNotContain("return held", messages[0].GetProperty("content").GetString()!,
            StringComparison.OrdinalIgnoreCase);
        using var user = JsonDocument.Parse(messages[1].GetProperty("content").GetString()!);
        Assert.Equal("column-1", user.RootElement.GetProperty("excludedSourceIds")[0].GetString());
        var turns = user.RootElement.GetProperty("recentTurns");
        Assert.Equal("user", turns.EnumerateArray().Single().GetProperty("role").GetString());
        Assert.DoesNotContain("원본 컬럼 정보를 검토했습니다.", handler.Body);
        Assert.DoesNotContain("SYNTHETIC_PRIVATE_ROW", handler.Body!);
    }

    [Fact]
    public async Task Followup_explanation_returns_answer_without_target_proposal()
    {
        var handler = new ModelHandler(Reply("""
            {"status":"answered","sourceId":null,"term":null,"reason":"기존 질문의 설명을 요청했습니다.","answer":"현재 Source 자료형은 추정값입니다. 실제 업무 정의를 확인해 주세요."}
            """));
        using var app = App(handler);
        using var client = Client(app);
        var previewId = await Prepare(client);
        using var response = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId, sourceId = "__single__", candidateId = (string?)null, text = "왜 그렇게 추천했어?",
            preferredSourceId = "column-2",
            recentTurns = new[] { new { role = "assistant", text = "상담 인입 유형 추천 · 검토 전 후보" } }
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("not_applicable", result.GetProperty("recommendationSource").GetString());
        Assert.Equal("answer", result.GetProperty("kind").GetString());
        Assert.Equal(JsonValueKind.Null, result.GetProperty("singleSourceId").ValueKind);
        Assert.Equal(JsonValueKind.Null, result.GetProperty("suggestedTerm").ValueKind);
        Assert.Contains("추정값", result.GetProperty("answer").GetString());
        using var sent = JsonDocument.Parse(handler.Body!);
        using var content = JsonDocument.Parse(sent.RootElement.GetProperty("messages")[1].GetProperty("content").GetString()!);
        Assert.Equal("column-2", content.RootElement.GetProperty("preferredSourceId").GetString());
    }

    [Fact]
    public async Task Model_selection_of_an_already_used_source_is_held_for_review()
    {
        var handler = new ModelHandler(Reply("""
            {"status":"suggested","sourceId":"column-2","term":"상담 인입 유형","reason":"다시 추천했습니다.","answer":null}
            """));
        using var app = App(handler);
        using var client = Client(app);
        var previewId = await Prepare(client);
        using var response = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId, sourceId = "__single__", candidateId = (string?)null, text = "다른 거 추천해줘",
            excludedSourceIds = new[] { "column-2" }
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("held", result.GetProperty("recommendationSource").GetString());
        Assert.Equal(JsonValueKind.Null, result.GetProperty("singleSourceId").ValueKind);
    }

    [Fact]
    public async Task Unknown_preferred_source_is_rejected_without_model_call()
    {
        var handler = new ModelHandler(Reply("""
            {"status":"held","sourceId":null,"term":null,"reason":"판단 보류","answer":null}
            """));
        using var app = App(handler);
        using var client = Client(app);
        var previewId = await Prepare(client);
        using var response = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId, sourceId = "__single__", candidateId = (string?)null, text = "추천해줘",
            preferredSourceId = "column-not-in-current-schema"
        });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(0, handler.RequestCount);
    }

    [Fact]
    public async Task Explicit_source_recommendation_retries_an_abstention_and_returns_model_fields()
    {
        var handler = new ModelHandler(Reply("""
            {"status":"held","term":null,"reason":"업무 의미를 확인할 수 없습니다."}
            """), Reply("""
            {"status":"suggested","term":"분류명","physicalName":"MODEL_CATEGORY_NAME","dataType":"VARCHAR(73)","reason":"문자열 분류 명칭으로 추정했으며 검토가 필요합니다."}
            """));
        using var app = App(handler);
        using var client = Client(app);
        var previewId = await Prepare(client);
        using var response = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId, sourceId = "__single__", candidateId = (string?)null,
            text = "inbound_type 추천해줘", preferredSourceId = "column-2"
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("ai_new", result.GetProperty("recommendationSource").GetString());
        Assert.Equal("column-2", result.GetProperty("singleSourceId").GetString());
        Assert.Equal("분류명", result.GetProperty("suggestedTerm").GetString());
        var target = result.GetProperty("independentTarget");
        Assert.Equal("MODEL_CATEGORY_NAME", target.GetProperty("physicalName").GetString());
        Assert.Equal("VARCHAR(73)", target.GetProperty("dataType").GetString());
        Assert.Equal(2, handler.RequestCount);
        Assert.DoesNotContain("SYNTHETIC_PRIVATE_ROW", handler.Body!);
        using var sent = JsonDocument.Parse(handler.Body!);
        Assert.Contains("Do not ask for clarification or respond with held", sent.RootElement.GetProperty("messages")[0].GetProperty("content").GetString()!);
    }

    [Fact]
    public async Task Repeated_abstention_is_an_explicit_error_without_fabricated_candidate()
    {
        var handler = new ModelHandler(Reply("""
            {"status":"held","term":null,"reason":"업무 의미 미확인"}
            """));
        using var app = App(handler);
        using var client = Client(app);
        var previewId = await Prepare(client);
        using var response = await client.PostAsJsonAsync(Route + "/assistant", new
        {
            previewId, sourceId = "__single__", candidateId = (string?)null,
            text = "inbound_type 추천해줘", preferredSourceId = "column-2"
        });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal(2, handler.RequestCount);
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

    private sealed class ModelHandler(string response, string? retryResponse = null) : HttpMessageHandler
    {
        public int RequestCount { get; private set; }
        public string? Body { get; private set; }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            RequestCount++;
            Body = await request.Content!.ReadAsStringAsync(token);
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(RequestCount > 1 && retryResponse is not null ? retryResponse : response) };
        }
    }
}
