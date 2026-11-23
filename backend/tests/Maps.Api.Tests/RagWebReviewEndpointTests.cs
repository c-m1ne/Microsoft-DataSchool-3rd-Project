using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Maps.Api.Data;
using Maps.Api.Domain;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Maps.Api.Tests;

public sealed class RagWebReviewEndpointTests
{
    [Fact]
    public async Task Reviewer_can_read_pinned_standardization_review_without_write_authority()
    {
        await using var fixture = await Fixture.CreateAsync();
        using var admin = fixture.Client("admin");
        using var viewer = fixture.Client("viewer");
        foreach (var client in new[] { admin, viewer })
        {
            using var response = await client.GetAsync(fixture.Route);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("no-store", response.Headers.CacheControl?.ToString());
            var result = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.True(result.GetProperty("retrieval").GetProperty("embeddingUsed").GetBoolean());
            Assert.False(result.GetProperty("approvalEligible").GetBoolean());
            Assert.False(result.GetProperty("executionAllowed").GetBoolean());
            Assert.Single(result.GetProperty("candidates").EnumerateArray());
            Assert.False(result.TryGetProperty("customerMetadata", out _));
        }
        using var requester = fixture.Client("requester");
        using var denied = await requester.GetAsync(fixture.Route);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        using var anonymous = fixture.App.CreateClient();
        using var missing = await anonymous.GetAsync(fixture.Route);
        Assert.Equal(HttpStatusCode.Unauthorized, missing.StatusCode);
    }

    [Fact]
    public async Task Bytes_changed_after_pin_are_rejected()
    {
        await using var fixture = await Fixture.CreateAsync();
        await File.AppendAllTextAsync(fixture.FilePath, " ");
        using var client = fixture.Client("admin");
        using var response = await client.GetAsync(fixture.Route);
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
    }

    [Fact]
    public async Task Recomputed_checksum_cannot_override_approval_or_scoped_Source()
    {
        var approved = Preview();
        approved["approvalEligible"] = true;
        await using var first = await Fixture.CreateAsync(approved);
        using var firstClient = first.Client("admin");
        using var firstResponse = await firstClient.GetAsync(first.Route);
        Assert.Equal(HttpStatusCode.Conflict, firstResponse.StatusCode);

        var wrongColumn = Preview();
        wrongColumn["source"]!["columnId"] = "other-column";
        await using var second = await Fixture.CreateAsync(wrongColumn);
        using var secondClient = second.Client("admin");
        using var secondResponse = await secondClient.GetAsync(second.Route);
        Assert.Equal(HttpStatusCode.Conflict, secondResponse.StatusCode);
    }

    [Fact]
    public async Task Extra_fields_and_forged_model_claims_are_rejected()
    {
        var raw = Preview();
        raw["customerRecords"] = "synthetic-private";
        await using var first = await Fixture.CreateAsync(raw);
        using var admin = first.Client("admin");
        using var response = await admin.GetAsync(first.Route);
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);

        var forged = Preview();
        forged["retrieval"]!["method"] = "not_executed";
        await using var second = await Fixture.CreateAsync(forged);
        using var other = second.Client("admin");
        using var secondResponse = await other.GetAsync(second.Route);
        Assert.Equal(HttpStatusCode.Conflict, secondResponse.StatusCode);
    }

    [Fact]
    public async Task Disabled_unbound_or_missing_artifact_never_invents_a_candidate()
    {
        await using var disabled = await Fixture.CreateAsync(enabled: false);
        using var first = disabled.Client("admin");
        using var firstResponse = await first.GetAsync(disabled.Route);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, firstResponse.StatusCode);

        await using var mismatch = await Fixture.CreateAsync(wrongCompany: true);
        using var second = mismatch.Client("admin");
        using var secondResponse = await second.GetAsync(mismatch.Route);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, secondResponse.StatusCode);

        await using var absent = await Fixture.CreateAsync(writeArtifact: false);
        using var third = absent.Client("admin");
        using var thirdResponse = await third.GetAsync(absent.Route);
        Assert.Equal(HttpStatusCode.NoContent, thirdResponse.StatusCode);
    }

    private static JsonNode Preview() => JsonNode.Parse("""
        {
          "schemaVersion":"maps-rag-web-review-1",
          "status":"review_only",
          "scope":{"customerId":"synthetic-customer","projectId":"synthetic-project",
            "batchId":"synthetic-source-batch","requestId":"synthetic-request"},
          "source":{"systemId":"synthetic-system","tableId":"synthetic-table",
            "columnId":"synthetic-column","columnName":"CUSTOMER_LABEL","dataType":"string"},
          "versions":{"snapshot":"synthetic-snapshot","metadata":"synthetic-metadata",
            "business":"synthetic-business"},
          "retrieval":{"method":"hybrid_keyword_vector","embeddingUsed":true,
            "modelUsed":true,"azureSearchUsed":true},
          "reviewRequired":true,"approvalEligible":false,"executionAllowed":false,
          "accuracyMeasured":false,
          "candidates":[{"origin":"public_standard","referenceId":"reference-1",
            "referenceVersion":"reference-v1","catalogVersion":"catalog-v1",
            "referenceType":"standard_term","selectionMethod":"retrieved_reference_review"}],
          "holdReasons":["independent_business_review_required"]
        }
        """)!;

    private sealed class Fixture : IAsyncDisposable
    {
        public required WebApplicationFactory<Program> App { get; init; }
        public required string Root { get; init; }
        public required string FilePath { get; init; }
        public required Guid BatchId { get; init; }
        public string Route => $"/api/batches/{BatchId:D}/ai-rag-review";

        public HttpClient Client(string role)
        {
            var client = App.CreateClient();
            client.DefaultRequestHeaders.Add("X-Dev-Role", role);
            return client;
        }

        public static async Task<Fixture> CreateAsync(JsonNode? source = null, bool enabled = true,
            bool wrongCompany = false, bool writeArtifact = true)
        {
            var root = Path.Combine(Path.GetTempPath(), "maps-rag-web-test-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            var batchId = Guid.NewGuid();
            var companyId = Guid.NewGuid();
            var bytes = Encoding.UTF8.GetBytes((source ?? Preview()).ToJsonString());
            var pin = Convert.ToHexStringLower(SHA256.HashData(bytes));
            var path = Path.Combine(root, batchId.ToString("N") + ".json");
            if (writeArtifact) await File.WriteAllBytesAsync(path, bytes);
            var prefix = $"RagWebReview:Bindings:{batchId:N}:";
            var settings = new Dictionary<string, string?>
            {
                ["RagWebReview:Enabled"] = enabled.ToString(),
                ["RagWebReview:LocalRoot"] = root,
                [prefix + "CompanyId"] = (wrongCompany ? Guid.NewGuid() : companyId).ToString("D"),
                [prefix + "CustomerId"] = "synthetic-customer",
                [prefix + "ProjectId"] = "synthetic-project",
                [prefix + "SourceBatchId"] = "synthetic-source-batch",
                [prefix + "RequestId"] = "synthetic-request",
                [prefix + "SnapshotVersion"] = "synthetic-snapshot",
                [prefix + "MetadataVersion"] = "synthetic-metadata",
                [prefix + "BusinessVersion"] = "synthetic-business",
                [prefix + "SystemId"] = "synthetic-system",
                [prefix + "TableId"] = "synthetic-table",
                [prefix + "ColumnId"] = "synthetic-column",
                [prefix + "ArtifactSha256"] = pin,
            };
            var app = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
                builder.UseEnvironment("Development")
                    .ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(settings)));
            using (var scope = app.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
                db.Batches.Add(new Batch { Id = batchId, CompanyId = companyId,
                    RunId = "run-" + Guid.NewGuid().ToString("N")[..20],
                    IngestDate = DateOnly.FromDateTime(DateTime.UtcNow) });
                await db.SaveChangesAsync();
            }
            return new Fixture { App = app, Root = root, FilePath = path, BatchId = batchId };
        }

        public ValueTask DisposeAsync()
        {
            App.Dispose();
            Directory.Delete(Root, recursive: true);
            return ValueTask.CompletedTask;
        }
    }
}
