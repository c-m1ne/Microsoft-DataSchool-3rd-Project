using System.Net;
using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Logging;

namespace Maps.Api.Tests;

public class AiReviewEndpointTests
{
    public sealed class Factory : WebApplicationFactory<Program>
    {
        public AiReviewBinding Binding { get; } = AiPreviewReaderTests.Binding();
        public AiPreviewReaderTests.Reader Reader { get; } = new();
        public AiReviewOptions Options { get; } = new() { Enabled = true };
        public AiWorkflowReadinessTests.Provider Workflow { get; } = new();
        public IAiTargetDesignStore Designs { get; set; } = new UnconfiguredAiTargetDesignStore();

        public Factory() => Options.Bindings = [Binding];

        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Development");
            builder.ConfigureLogging(logging => logging.ClearProviders());
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?> {
                ["ConnectionStrings:Maps"] = "", ["Entra:TenantId"] = "", ["Entra:ClientId"] = "",
                ["Fabric:WorkspaceId"] = "", ["Fabric:PipelineId"] = "", ["Fabric:SqlEndpointId"] = "",
                ["Fabric:SqlEndpoint"] = "", ["Fabric:BronzeDatabase"] = "", ["Storage:AccountName"] = "",
                ["Teams:AdminWebhookUrl"] = "", ["Teams:RequesterWebhookUrl"] = "",
            }));
            builder.ConfigureServices(services => {
                foreach (var item in services.Where(d => d.ServiceType.FullName!.Contains("DbContextOptions")).ToArray())
                    services.Remove(item);
                services.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("ai-review-" + Binding.BatchId));
                services.AddSingleton<IAiPreviewObjectReader>(Reader);
                services.AddSingleton<IOptionsSnapshot<AiReviewOptions>>(new AiPreviewReaderTests.Snapshot(Options));
                services.AddSingleton<IAiWorkflowStateProvider>(Workflow);
                services.AddSingleton<IAiTargetDesignStore>(_ => Designs);
            });
        }

        public HttpClient Client(string? role)
        {
            var client = CreateClient();
            if (role is not null) client.DefaultRequestHeaders.Add("X-Dev-Role", role);
            return client;
        }

        public async Task SeedAsync()
        {
            using var scope = Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            db.Companies.Add(new Company { Id = Binding.CompanyId, Name = "Synthetic Company" });
            db.Batches.Add(new Batch { Id = Binding.BatchId, CompanyId = Binding.CompanyId, RunId = "SYNTHETIC-1" });
            await db.SaveChangesAsync();
        }
    }

    [Theory]
    [InlineData("admin")]
    [InlineData("viewer")]
    public async Task Authorized_roles_read_a_pinned_review_only_snapshot(string role)
    {
        await using var factory = new Factory();
        await factory.SeedAsync();
        var response = await factory.Client(role).GetAsync($"/api/batches/{factory.Binding.BatchId}/ai-review");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl!.NoStore);
        Assert.Equal("\"" + factory.Binding.Revision + "\"", response.Headers.ETag!.ToString());
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("1.0", doc.RootElement.GetProperty("schemaVersion").GetString());
        Assert.False(doc.RootElement.GetProperty("capabilities").GetProperty("decisions").GetBoolean());
        Assert.False(doc.RootElement.GetProperty("capabilities").GetProperty("publish").GetBoolean());
        Assert.Equal(2, doc.RootElement.GetProperty("standardization").GetArrayLength());
    }

    [Theory]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    [InlineData("requester", HttpStatusCode.Forbidden)]
    public async Task Unauthorized_roles_cannot_read_results(string? role, HttpStatusCode expected)
    {
        await using var factory = new Factory();
        var response = await factory.Client(role).GetAsync($"/api/batches/{factory.Binding.BatchId}/ai-review");
        Assert.Equal(expected, response.StatusCode);
        Assert.Equal(0, factory.Reader.Calls);
    }

    [Fact] public async Task Unknown_batch_does_not_query_storage()
    {
        await using var factory = new Factory();
        var response = await factory.Client("admin").GetAsync($"/api/batches/{Guid.NewGuid()}/ai-review");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Equal(0, factory.Reader.Calls);
    }

    [Fact] public async Task Missing_binding_returns_unconfigured_capabilities()
    {
        await using var factory = new Factory();
        factory.Options.Bindings = [];
        await factory.SeedAsync();
        var text = await factory.Client("viewer").GetStringAsync($"/api/batches/{factory.Binding.BatchId}/ai-review");
        using var doc = JsonDocument.Parse(text);
        Assert.Equal("unconfigured", doc.RootElement.GetProperty("mode").GetString());
        Assert.False(doc.RootElement.GetProperty("capabilities").GetProperty("recommendations").GetBoolean());
        Assert.Equal(0, factory.Reader.Calls);
    }

    [Fact] public async Task Read_failures_do_not_expose_storage_errors()
    {
        await using var factory = new Factory();
        factory.Reader.Fail = true;
        await factory.SeedAsync();
        var response = await factory.Client("admin").GetAsync($"/api/batches/{factory.Binding.BatchId}/ai-review");
        Assert.Equal(HttpStatusCode.BadGateway, response.StatusCode);
        var text = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain("synthetic-private-storage-error", text);
        Assert.Contains("AI_PREVIEW_UNAVAILABLE", text);
    }
}
