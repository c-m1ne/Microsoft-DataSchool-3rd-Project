using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;

namespace Maps.Api.Tests;

public sealed class PublicTermSnapshotTests
{
    [Fact]
    public async Task Published_snapshot_search_and_explanation_use_packaged_terms()
    {
        await using var factory = new WebApplicationFactory<Program>();
        using var app = factory.WithWebHostBuilder(builder => builder.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(
                new Dictionary<string, string?> { ["DirectSourceCsv:AllowDevelopmentAuth"] = "true" })));
        using var client = app.CreateClient();
        const string url = "/api/ai/public-standards/snapshot";
        client.DefaultRequestHeaders.Add("X-Dev-Role", "requester");
        using var denied = await client.GetAsync(url);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        client.DefaultRequestHeaders.Remove("X-Dev-Role");
        client.DefaultRequestHeaders.Add("X-Dev-Role", "viewer");
        var all = await client.GetFromJsonAsync<JsonElement>(url);
        Assert.Equal(13159, all.GetProperty("total").GetInt32());
        var page = await client.GetFromJsonAsync<JsonElement>(url + "?query=CUST_CNT");
        Assert.Equal("server_snapshot", page.GetProperty("source").GetString());
        var term = page.GetProperty("terms").EnumerateArray().Single(row =>
            row.GetProperty("aliases").EnumerateArray().Any(alias =>
                string.Equals(alias.GetString(), "CUST_CNT", StringComparison.OrdinalIgnoreCase)));
        Assert.Equal("고객수", term.GetProperty("label").GetString());
        var id = term.GetProperty("id").GetString();
        foreach (var kind in new[] { "overview", "scope" })
        {
            using var response = await client.PostAsJsonAsync(url + "/explain", new { referenceId = id, kind });
            response.EnsureSuccessStatusCode();
            var answer = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.False(answer.GetProperty("modelUsed").GetBoolean());
            Assert.Equal(page.GetProperty("version").GetString(), answer.GetProperty("version").GetString());
            Assert.Contains("고객수", answer.GetProperty("text").GetString());
        }
    }
}
