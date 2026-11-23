using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;

namespace Maps.Api.Tests;

public sealed class AiManualTargetDraftTests
{
    private const string Route = "/api/ai-validation/source-csv";

    [Fact]
    public async Task Reviewed_unregistered_logical_name_keeps_an_unapproved_source_bound_preview()
    {
        await using var factory = new WebApplicationFactory<Program>();
        using var app = factory.WithWebHostBuilder(builder => builder.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["DirectSourceCsv:Enabled"] = "true", ["DirectSourceCsv:AllowDevelopmentAuth"] = "true"
            })));
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Role", "admin");
        client.DefaultRequestHeaders.Add("X-Dev-Oid", Guid.NewGuid().ToString());
        var csv = Convert.ToBase64String(Encoding.UTF8.GetBytes("SYNTHETIC_UNREGISTERED_FIELD\nsynthetic_value\n"));
        using var previewResponse = await client.PostAsJsonAsync(Route, new { csv });
        previewResponse.EnsureSuccessStatusCode();
        var preview = await previewResponse.Content.ReadFromJsonAsync<JsonElement>();
        var revision = preview.GetProperty("revision").GetString();
        Assert.Equal(0, preview.GetProperty("standardization")[0].GetProperty("candidates").GetArrayLength());

        object Draft(bool acknowledged, string? candidate = null, string term = "상담 시도 횟수") => new
        {
            csv, draft = new
            {
                sourceRevision = revision,
                selections = new[] { new
                {
                    sourceId = "column-1", candidateId = candidate, name = "TARGET_ATTEMPTS", type = "string",
                    version = (string?)null, aiTerm = term, reviewAcknowledged = acknowledged
                } }
            }
        };

        using var response = await client.PostAsJsonAsync(Route, Draft(true));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(result.GetProperty("approvalEligible").GetBoolean());
        Assert.False(result.GetProperty("executionAllowed").GetBoolean());
        var targetDraft = result.GetProperty("targetDraft");
        Assert.False(targetDraft.GetProperty("confirmed").GetBoolean());
        var column = targetDraft.GetProperty("columns")[0];
        Assert.Equal("상담 시도 횟수", column.GetProperty("logicalName").GetString());
        Assert.Equal(JsonValueKind.Null, column.GetProperty("standardCandidateId").ValueKind);
        Assert.False(column.GetProperty("standardVerified").GetBoolean());
        var mapped = result.GetProperty("mapping").GetProperty("targets")[0];
        Assert.Equal("candidate", mapped.GetProperty("status").GetString());
        var candidateLink = Assert.Single(mapped.GetProperty("candidates").EnumerateArray());
        Assert.Equal("column-1", candidateLink.GetProperty("sourceId").GetString());
        Assert.Equal("reviewed_source_binding", candidateLink.GetProperty("evidence").GetString());
        Assert.Equal("identity", candidateLink.GetProperty("transform").GetString());
        Assert.Equal(0, result.GetProperty("mapping").GetProperty("unmappedSourceIds").GetArrayLength());

        using var unreviewed = await client.PostAsJsonAsync(Route, Draft(false));
        Assert.Equal(HttpStatusCode.BadRequest, unreviewed.StatusCode);
        using var falseStandard = await client.PostAsJsonAsync(Route, Draft(true, "public-synthetic"));
        Assert.Equal(HttpStatusCode.BadRequest, falseStandard.StatusCode);
        using var invalidTerm = await client.PostAsJsonAsync(Route, Draft(true, null, "<script>"));
        Assert.Equal(HttpStatusCode.BadRequest, invalidTerm.StatusCode);
    }
}
