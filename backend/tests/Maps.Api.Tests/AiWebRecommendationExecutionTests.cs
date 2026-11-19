using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Maps.Api.Tests;

public sealed class AiWebRecommendationExecutionTests
{
    [Theory]
    [InlineData(null)]
    [InlineData("different-prefix")]
    public async Task Cloud_jobs_stay_unconfigured_without_an_exact_approved_prefix(string? approved)
    {
        var workspace = Guid.NewGuid();
        var prefix = $"{Guid.NewGuid():D}/Files/recommendation";
        await using var factory = new AiReviewEndpointTests.Factory();
        await factory.SeedAsync();
        using var host = factory.WithWebHostBuilder(builder =>
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(
                new Dictionary<string, string?>
                {
                    ["AiReview:Enabled"] = "true",
                    ["AiReview:Backend"] = "azure",
                    ["AiReview:BlobContainerUri"] = $"https://onelake.blob.fabric.microsoft.com/{workspace:D}",
                    ["AiReview:Prefix"] = prefix,
                    ["Fabric:WorkspaceId"] = workspace.ToString("D"),
                    ["AiRecommendationJobs:Enabled"] = "true",
                    ["AiRecommendationJobs:CloudWorkerRegistered"] = "true",
                    ["AiRecommendationJobs:FabricNotebookId"] = Guid.NewGuid().ToString("D"),
                    ["AiRecommendationJobs:ApprovedOneLakePrefix"] = approved,
                })));
        using var client = host.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Role", "admin");
        var response = await client.GetFromJsonAsync<AiRecommendationJobState>(
            $"/api/batches/{factory.Binding.BatchId}/ai-recommendations/jobs");
        Assert.Equal("not_configured", response?.State);
    }

    [Fact]
    public async Task Dev_queues_real_Python_runs_and_reloads_two_isolated_results()
    {
        var worker = Environment.GetEnvironmentVariable("MAPS_RECOMMENDATION_WORKER");
        if (worker is null) return;
        var output = Environment.GetEnvironmentVariable("MAPS_RECOMMENDATION_TEST_OUTPUT")!;
        var browser = Environment.GetEnvironmentVariable("MAPS_RECOMMENDATION_BROWSER") == "1";
        var webPort = int.Parse(Environment.GetEnvironmentVariable("MAPS_RECOMMENDATION_WEB_PORT") ?? "5360");
        var apiPort = int.Parse(Environment.GetEnvironmentVariable("MAPS_RECOMMENDATION_API_PORT") ?? "5361");
        var root = Path.Combine(output,
            Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var batches = new[] { (Company: Guid.NewGuid(), Batch: Guid.NewGuid()), (Company: Guid.NewGuid(), Batch: Guid.NewGuid()) };
        await using var factory = new AiReviewEndpointTests.Factory();
        factory.Options.Bindings = [];
        using var host = factory.WithWebHostBuilder(builder =>
        {
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?> {
                ["AiReview:Enabled"] = "true", ["AiReview:Backend"] = "local", ["AiReview:LocalRoot"] = root,
                ["AiRecommendationJobs:Enabled"] = "true",
                ["Cors:Origins:0"] = $"http://127.0.0.1:{webPort}",
            }));
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<IAiPreviewObjectReader>();
                services.AddSingleton<IAiPreviewObjectReader>(new LocalAiPreviewObjectReader(root));
            });
        });
        if (browser) host.UseKestrel(options => options.ListenLocalhost(apiPort));
        using (var scope = host.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            for (var index = 0; index < batches.Length; index++)
            {
                var (company, batch) = batches[index];
                db.Companies.Add(new Company { Id = company, Name = $"Synthetic recommendation {(index == 0 ? "orders" : "items")}" });
                db.Batches.Add(new Batch { Id = batch, CompanyId = company, RunId = $"test-{batch:N}", SubmittedAt = DateTime.UtcNow });
            }
            await db.SaveChangesAsync();
        }
        using var client = host.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Role", "admin");
        string Job(Guid batch) => $"/api/batches/{batch}/ai-recommendations/jobs";
        async Task<AiRecommendationJobState> Status(Guid batch, Guid? request = null) =>
            (await client.GetFromJsonAsync<AiRecommendationJobState>(Job(batch) + (request is null ? "" : $"?requestId={request}")))!;
        Assert.Equal("waiting_source", (await Status(batches[0].Batch)).State);
        var a = WriteSource(root, batches[0], "ORDER_CD", "Order Code");
        var b = WriteSource(root, batches[1], "ITEM_NO", "Item Number");
        if (browser)
        {
            for (var tick = 0; tick < 240 && !File.Exists(Path.Combine(root, "stop")); tick++)
            {
                await RunWorker(worker, root);
                await Task.Delay(1000);
            }
            return;
        }
        var requests = new[] { Guid.NewGuid(), Guid.NewGuid() };
        for (var index = 0; index < batches.Length; index++)
        {
            var path = Job(batches[index].Batch);
            var input = new { requestId = requests[index], sourceRevision = index == 0 ? a.Revision : b.Revision };
            Assert.Equal(HttpStatusCode.Accepted, (await client.PostAsJsonAsync(path, input)).StatusCode);
            Assert.Equal(HttpStatusCode.Accepted, (await client.PostAsJsonAsync(path, input)).StatusCode);
            Assert.Equal("queued", (await Status(batches[index].Batch)).State);
        }
        await RunWorker(worker, root);
        await RunWorker(worker, root);
        using var reconnected = host.CreateClient();
        reconnected.DefaultRequestHeaders.Add("X-Dev-Role", "admin");
        var revisions = new List<string>();
        for (var index = 0; index < batches.Length; index++)
        {
            var batch = batches[index].Batch;
            var done = await Status(batch);
            Assert.Equal("completed", done.State);
            revisions.Add(done.Revision!);
            using var response = await reconnected.GetAsync($"/api/batches/{batch}/ai-review");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("\"" + done.Revision + "\"", response.Headers.ETag!.Tag);
            using var result = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var row = Assert.Single(result.RootElement.GetProperty("standardization").EnumerateArray());
            Assert.Equal(index == 0 ? "ORDER_CD" : "ITEM_NO", row.GetProperty("sourceName").GetString());
            Assert.Equal(index == 0 ? "Order Code" : "Item Number",
                Assert.Single(row.GetProperty("candidates").EnumerateArray()).GetProperty("logicalName").GetString());
        }
        Assert.NotEqual(revisions[0], revisions[1]);
        Assert.Equal("ready", (await Status(batches[1].Batch, requests[0])).State);
        using var requester = host.CreateClient();
        requester.DefaultRequestHeaders.Add("X-Dev-Role", "requester");
        Assert.Equal(HttpStatusCode.Forbidden, (await requester.GetAsync(Job(batches[1].Batch))).StatusCode);

        var failure = Guid.NewGuid();
        // An existing immutable object blocks publication without affecting the previous result.
        Write(root, $"ai/recommendation-previews/customers/{b.Customer}/projects/project/batches/{b.Source}/requests/{failure:N}.json", "{}"u8.ToArray());
        Assert.Equal(HttpStatusCode.Accepted, (await client.PostAsJsonAsync(Job(batches[1].Batch),
            new { requestId = failure, sourceRevision = b.Revision })).StatusCode);
        await RunWorker(worker, root);
        var failed = await Status(batches[1].Batch, failure);
        Assert.Equal("failed", failed.State);
        Assert.Equal("RECOMMENDATION_STORAGE_UNAVAILABLE", failed.Code);
        using var old = await reconnected.GetAsync($"/api/batches/{batches[1].Batch}/ai-review");
        Assert.Equal("\"" + revisions[1] + "\"", old.Headers.ETag!.Tag);

        var changed = WriteSource(root, batches[0], "CHANGED_CD", "Changed Code");
        Assert.NotEqual(a.Revision, changed.Revision);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync(Job(batches[0].Batch),
            new { requestId = requests[0], sourceRevision = changed.Revision })).StatusCode);
    }

    static (string Revision, string Customer, string Source) WriteSource(string root,
        (Guid Company, Guid Batch) binding, string name, string logical)
    {
        var batch = binding.Batch.ToString("N");
        var company = binding.Company.ToString("N");
        var physical = new { column_position = 1, column_name = name, source_data_type = "string" };
        var hash = AiPreviewValidator.Digest(JsonSerializer.SerializeToElement(new[] { physical }));
        var fingerprint = AiPreviewValidator.Digest(JsonSerializer.SerializeToElement(new {
            schema_id = "schema", schema_hash = hash, column_count = 1,
            columns = new[] { new { physical.column_position, physical.column_name, physical.source_data_type, nullable = true } },
        }));
        var schema = JsonSerializer.SerializeToUtf8Bytes(new {
            batch_id = batch, file_id = "file", schema_id = "schema", schema_hash = hash, metadata_version = "1.0",
            column_count = 1, columns = new[] { new { physical.column_position, physical.column_name,
                physical.source_data_type, nullable = true, inferred_data_type = "STRING", inference_status = "SUCCESS",
                inference_reason = "fixture", sample_count = 0, inference_method = "fixture" } },
        });
        var contentHash = Convert.ToHexStringLower(SHA256.HashData(schema));
        Write(root, $"source/schemas/{batch}/file.json", schema);
        var manifest = JsonSerializer.SerializeToUtf8Bytes(new {
            company_id = company, web_batch_id = batch, source_snapshot_fingerprint = fingerprint,
            scope = new { customer_id = company, project_id = "project", system_id = "system", table_id = "table",
                source_batch_id = batch, schema_snapshot_id = "schema" },
            reference = new { batch_id = batch, file_id = "file", schema_id = "schema", schema_hash = hash,
                content_sha256 = contentHash, etag = "sha256:" + contentHash },
            column_ids = new Dictionary<string, string> { [name] = "column-one" },
            public_reference = (object?)null,
            project_reference = new { version = "dictionary-v1", words = new[] { new { name = logical, aliases = new[] { name } } },
                terms = new[] { new { name = logical, aliases = new[] { name }, domain = "TEXT" } },
                domains = new[] { new { name = "TEXT", physical_type = "VARCHAR(20)" } } },
        });
        Write(root, $"source/manifests/{company}/{batch}.json", manifest);
        return (Convert.ToHexStringLower(SHA256.HashData(manifest)), company, batch);
    }

    static void Write(string root, string key, byte[] bytes)
    {
        var path = Path.Combine(root, key);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllBytes(path, bytes);
    }

    static async Task RunWorker(string worker, string root)
    {
        var start = new ProcessStartInfo("python") { WorkingDirectory = worker, UseShellExecute = false };
        foreach (var argument in new[] { "-B", "-m", "maps_ai_pipeline.web_recommendation_worker", "--root", root })
            start.ArgumentList.Add(argument);
        using var process = Process.Start(start)!;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        await process.WaitForExitAsync(timeout.Token);
        Assert.Equal(0, process.ExitCode);
    }
}
