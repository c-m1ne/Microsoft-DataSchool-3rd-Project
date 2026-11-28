// 2026-11-23(Mon) [DirectCsvNative was split so Fabric Bronze sources can reuse it] pinned the direct CSV responses to the output produced before the split
using System.Net.Http.Json;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Xunit;

namespace Maps.Api.Tests;

public sealed class DirectCsvGoldenTests
{
    static string FixturePath([CallerFilePath] string here = "") =>
        Path.Combine(Path.GetDirectoryName(here)!, "Fixtures", "direct-csv-golden.json");

    [Fact]
    public async Task Direct_csv_responses_are_unchanged()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b.UseEnvironment("Development")
            .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["DirectSourceCsv:Enabled"] = "true",
                ["DirectSourceCsv:AllowDevelopmentAuth"] = "true",
            })));
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Role", "admin");
        client.DefaultRequestHeaders.Add("X-Dev-Oid", Guid.NewGuid().ToString());
        var csv = Convert.ToBase64String("CUST_CNT,CUST_SE_NM,consultation_type,ended_at,score\r\n1,\"group,a\",inbound,2026-11-20T09:00:00,1.5\r\n2,,outbound,2026-11-21T10:00:00,2\r\n"u8);
        var target = Convert.ToBase64String("column_name,data_type,standard_term\nCUST_CNT,integer,\nTYPE,string,\n"u8);

        var plain = await Post(client, new { csv, businessContext = "synthetic" });
        var revision = plain["revision"]!.GetValue<string>();
        var first = plain["standardization"]![0]!["candidates"]![0]!;
        var drafted = await Post(client, new { csv, draft = new { sourceRevision = revision, selections = new object[] {
            new { sourceId = "column-1", candidateId = first["id"]!.GetValue<string>(), name = "CUSTOMER_COUNT", type = "decimal", version = first["version"]!.GetValue<string>() },
            new { sourceId = "column-3", candidateId = (string?)null, name = "CONSULTATION_TYPE", type = "string", version = (string?)null, aiTerm = "상담 유형", reviewAcknowledged = true },
        } } });
        var targeted = await Post(client, new { csv, target, targetFormat = "csv" });
        var actual = new JsonArray(plain, drafted, targeted).ToJsonString(new JsonSerializerOptions { WriteIndented = true });

        if (Environment.GetEnvironmentVariable("MAPS_WRITE_DIRECT_CSV_GOLDEN") == "1")
        {
            Directory.CreateDirectory(Path.GetDirectoryName(FixturePath())!);
            await File.WriteAllTextAsync(FixturePath(), actual);
        }
        Assert.Equal((await File.ReadAllTextAsync(FixturePath())).Replace("\r\n", "\n"), actual.Replace("\r\n", "\n"));
    }

    static async Task<JsonNode> Post(HttpClient client, object body)
    {
        using var response = await client.PostAsJsonAsync("/api/ai-validation/source-csv", body);
        response.EnsureSuccessStatusCode();
        var node = JsonNode.Parse(await response.Content.ReadAsStringAsync())!.AsObject();
        node.Remove("previewId");
        return node;
    }
}
