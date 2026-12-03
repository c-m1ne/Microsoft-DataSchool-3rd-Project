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

public sealed class AiMappingSuggestionTests
{
    private const string Route = "/api/ai-validation/source-csv";

    [Fact]
    public async Task Suggests_only_rule_unmatched_pairs_without_approval_or_row_values()
    {
        var answer = """
            {"recommendations":[{"targetId":"target-2","status":"suggested","sourceId":"column-2","reason":"날짜 의미의 추가 검토 후보입니다."},{"targetId":"target-3","status":"suggested","sourceId":"column-3","reason":"금액 의미의 추가 검토 후보입니다."}]}
            """;
        var handler = new StubModelHandler(HttpStatusCode.OK, Reply(answer));
        using var app = Build(handler);
        using var client = Client(app);
        var id = await Preview(client);
        using var response = await client.PostAsJsonAsync(Route + "/mapping-suggestions", new { previewId = id });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("mapping_ai_suggestions", result.GetProperty("mode").GetString());
        Assert.True(result.GetProperty("modelUsed").GetBoolean());
        Assert.False(result.GetProperty("approvalEligible").GetBoolean());
        Assert.False(result.GetProperty("executionAllowed").GetBoolean());
        Assert.Equal(1, result.GetProperty("existingRuleTargets").GetInt32());
        Assert.Equal(2, result.GetProperty("unmatchedTargetCount").GetInt32());
        Assert.Equal(2, result.GetProperty("suggestedCount").GetInt32());
        var suggestions = result.GetProperty("suggestions").EnumerateArray().ToArray();
        Assert.Equal(2, suggestions.Length);
        Assert.Equal("JOIN_DATE", suggestions[0].GetProperty("targetColumn").GetString());
        Assert.Equal("JOINED_AT", suggestions[0].GetProperty("sourceColumn").GetString());
        Assert.Equal("ORDER_AMT", suggestions[1].GetProperty("targetColumn").GetString());
        Assert.Equal("ORDER_TOTAL", suggestions[1].GetProperty("sourceColumn").GetString());
        Assert.Equal(1, handler.Count);
        Assert.DoesNotContain("SYNTHETIC_PRIVATE_ROW", handler.Body!);
        Assert.Contains("JOINED_AT", handler.Body!);
        Assert.Contains("JOIN_DATE", handler.Body!);
        using var body = JsonDocument.Parse(handler.Body!);
        var prompt = body.RootElement.GetProperty("messages")[0].GetProperty("content").GetString()!;
        Assert.DoesNotContain("If semantic meaning is unclear, return held.", prompt);
        Assert.Contains("Customer metadata and business definitions are optional", prompt);
        Assert.Contains("never force an unrelated pair", prompt);
        using var metadata = JsonDocument.Parse(body.RootElement.GetProperty("messages")[1]
            .GetProperty("content").GetString()!);
        Assert.Equal("column-2", metadata.RootElement.GetProperty("sources")[0].GetProperty("sourceId").GetString());
        Assert.Equal("target-2", metadata.RootElement.GetProperty("targets")[0].GetProperty("targetId").GetString());
        Assert.Equal(JsonValueKind.Null, metadata.RootElement.GetProperty("sources")[0].GetProperty("customerMetadata").ValueKind);
        Assert.Equal(JsonValueKind.Null, metadata.RootElement.GetProperty("sources")[0].GetProperty("businessDefinition").ValueKind);

        // Another account cannot reuse an in-memory preview belonging to this admin.
        using var otherClient = Client(app);
        using var denied = await otherClient.PostAsJsonAsync(Route + "/mapping-suggestions", new { previewId = id });
        Assert.Equal(HttpStatusCode.NotFound, denied.StatusCode);
        Assert.Equal(1, handler.Count);
    }

    [Fact]
    public async Task New_preview_is_available_at_capacity_and_is_scoped_to_its_host()
    {
        using var app = Build(new StubModelHandler(HttpStatusCode.OK,
            Reply("""{"recommendations":[]}""")));
        using var client = Client(app);
        string? latest = null;
        for (var i = 0; i < 66; i++)
            latest = await Preview(client);
        using var answer = await client.PostAsJsonAsync(Route + "/assistant",
            new { previewId = latest, sourceId = "column-1", text = "자료형" });
        Assert.Equal(HttpStatusCode.OK, answer.StatusCode);
        using var otherApp = Build(new StubModelHandler(HttpStatusCode.OK,
            Reply("""{"recommendations":[]}""")));
        using var other = Client(otherApp);
        other.DefaultRequestHeaders.Remove("X-Dev-Oid");
        other.DefaultRequestHeaders.Add("X-Dev-Oid", client.DefaultRequestHeaders.GetValues("X-Dev-Oid").Single());
        using var denied = await other.PostAsJsonAsync(Route + "/assistant",
            new { previewId = latest, sourceId = "column-1", text = "자료형" });
        Assert.Equal(HttpStatusCode.NotFound, denied.StatusCode);
        var independent = await Preview(other);
        using var independentAnswer = await other.PostAsJsonAsync(Route + "/assistant",
            new { previewId = independent, sourceId = "column-1", text = "자료형" });
        Assert.Equal(HttpStatusCode.OK, independentAnswer.StatusCode);
    }

    [Theory]
    [InlineData("""{"recommendations":[{"targetId":"target-2","status":"suggested","sourceId":"column-999","reason":"존재하지 않는 컬럼입니다."}]}""")]
    [InlineData("""{"recommendations":[{"targetId":"target-1","status":"suggested","sourceId":"column-2","reason":"이미 규칙으로 연결됐습니다."}]}""")]
    [InlineData("""{"recommendations":[{"targetId":"target-2","status":"suggested","sourceId":"column-2","reason":"후보입니다."},{"targetId":"target-3","status":"suggested","sourceId":"column-2","reason":"중복 연결입니다."}]}""")]
    public async Task Rejects_invalid_or_duplicate_model_mapping_identifiers(string modelAnswer)
    {
        var handler = new StubModelHandler(HttpStatusCode.OK, Reply(modelAnswer));
        using var app = Build(handler);
        using var client = Client(app);
        var id = await Preview(client);
        using var response = await client.PostAsJsonAsync(Route + "/mapping-suggestions", new { previewId = id });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        var error = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("AZURE_OPENAI_UNAVAILABLE", error.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Held_model_result_does_not_create_a_mapping()
    {
        var responseBody = """
            {"recommendations":[{"targetId":"target-2","status":"held","sourceId":null,"reason":"업무 정의가 부족합니다."}]}
            """;
        var handler = new StubModelHandler(HttpStatusCode.OK, Reply(responseBody));
        using var app = Build(handler);
        using var client = Client(app);
        var id = await Preview(client);
        using var response = await client.PostAsJsonAsync(Route + "/mapping-suggestions", new { previewId = id });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(0, result.GetProperty("suggestedCount").GetInt32());
        Assert.All(result.GetProperty("suggestions").EnumerateArray(),
            item => Assert.Equal("held", item.GetProperty("status").GetString()));
    }

    private static WebApplicationFactory<Program> Build(StubModelHandler handler)
    {
        var factory = new WebApplicationFactory<Program>();
        return factory.WithWebHostBuilder(builder => builder.UseEnvironment("Development")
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

    private static async Task<string> Preview(HttpClient client)
    {
        var csv = Convert.ToBase64String(Encoding.UTF8.GetBytes(
            "CUST_ID,JOINED_AT,ORDER_TOTAL\nSYNTHETIC_PRIVATE_ROW,2026-11-20,100\n"));
        var target = Convert.ToBase64String(Encoding.UTF8.GetBytes(
            "column_name,data_type,standard_term\nCUST_ID,string,\nJOIN_DATE,date,\nORDER_AMT,integer,\n"));
        using var response = await client.PostAsJsonAsync(Route, new { csv, target, targetFormat = "csv" });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        return body.GetProperty("previewId").GetString()!;
    }

    private static string Reply(string content) =>
        JsonSerializer.Serialize(new { choices = new[] { new { message = new { content } } } });

    private sealed class SyntheticCredential : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            new("synthetic-token", DateTimeOffset.UtcNow.AddHours(1));
        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            ValueTask.FromResult(GetToken(requestContext, cancellationToken));
    }

    private sealed class StubModelHandler(HttpStatusCode code, string response) : HttpMessageHandler
    {
        public int Count { get; private set; }
        public string? Body { get; private set; }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Count++;
            Body = await request.Content!.ReadAsStringAsync(token);
            return new HttpResponseMessage(code) { Content = new StringContent(response) };
        }
    }
}
