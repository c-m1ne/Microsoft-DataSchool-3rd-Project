using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Integrations;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Maps.Api.Tests;

public sealed class AiMaterialUploadTests
{
    static readonly Guid Upload = Guid.Parse("33333333-3333-3333-3333-333333333333");
    static AiMaterialRequest Request => new(Upload, "business_concept", "csv", 14);

    public sealed class Storage : IAiMaterialStorage
    {
        public readonly ConcurrentDictionary<string, JsonElement> Values = new();
        public byte[] Data = Encoding.UTF8.GetBytes("arbitrary,001\n");
        public string ETag = "\"original\"";
        public bool Changed, FailWrite;
        public int Verifications, Issues;
        public string FullKey(string key) => "ai-reference/" + key;
        public Task<JsonElement?> ReadAsync(string key, CancellationToken ct) =>
            Task.FromResult(Values.TryGetValue(key, out var value) ? (JsonElement?)value.Clone() : null);
        public Task PutImmutableAsync(string key, JsonElement value, CancellationToken ct)
        {
            if (FailWrite) throw new IOException("synthetic-sensitive-storage-detail");
            var current = Values.GetOrAdd(key, value.Clone());
            if (AiPreviewValidator.Digest(current) != AiPreviewValidator.Digest(value)) throw new AiMaterialConflictException();
            return Task.CompletedTask;
        }
        public Task<(string Url, DateTime ExpiresAt)> IssueAsync(string key, CancellationToken ct)
        {
            Issues++;
            return Task.FromResult(("https://example.invalid/synthetic-upload", DateTime.UtcNow.AddMinutes(15)));
        }
        public Task<AiMaterialObject> VerifyAsync(string key, long expectedSize, CancellationToken ct)
        {
            Verifications++;
            if (Changed || Data.Length != expectedSize) throw new AiMaterialConflictException();
            return Task.FromResult(new AiMaterialObject(ETag, Convert.ToHexStringLower(SHA256.HashData(Data))));
        }
    }

    static AiMaterialUploadService Service(Storage store, AiReviewBinding binding) => new(store,
        new AiPreviewReaderTests.Snapshot(new AiReviewOptions { Bindings = [binding] }));

    [Fact] public async Task Server_receipt_and_fingerprint_match_the_Python_worker_fixture()
    {
        var store = new Storage();
        var binding = AiPreviewReaderTests.Binding();
        binding.CompanyId = Guid.Parse("11111111-1111-1111-1111-111111111111");
        binding.BatchId = Guid.Parse("22222222-2222-2222-2222-222222222222");
        binding.CustomerId = "customer-a"; binding.ProjectId = "project-a";
        var service = Service(store, binding);
        await service.RegisterAsync(binding.CompanyId, binding.BatchId, Request, default);
        var result = await service.CompleteAsync(binding.CompanyId, binding.BatchId, Upload, default);
        using var fixture = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "Fixtures", "ai-material-receipt.json")));
        var receipt = (await service.ReceiptAsync(binding.CompanyId, binding.BatchId, Upload, default))!.Value;
        Assert.Equal(AiPreviewValidator.Digest(fixture.RootElement.GetProperty("receipt")), AiPreviewValidator.Digest(receipt));
        Assert.Equal(fixture.RootElement.GetProperty("receipt_fingerprint").GetString(),
            result.Notification!.Value.GetProperty("receipt_fingerprint").GetString());
    }

    [Fact] public async Task Completed_receipt_preserves_explicit_scope_and_server_fingerprint()
    {
        var store = new Storage();
        var binding = AiPreviewReaderTests.Binding();
        var service = Service(store, binding);
        var pending = await service.RegisterAsync(binding.CompanyId, binding.BatchId, Request, default);
        Assert.Equal("pending", pending.Status);
        Assert.Null(pending.Notification);
        var completed = await service.CompleteAsync(binding.CompanyId, binding.BatchId, Upload, default);
        var receipt = (await service.ReceiptAsync(binding.CompanyId, binding.BatchId, Upload, default))!.Value;
        Assert.Equal(binding.CustomerId, receipt.GetProperty("customer_id").GetString());
        Assert.Equal(binding.ProjectId, receipt.GetProperty("project_id").GetString());
        Assert.Equal(AiPreviewValidator.Digest(receipt), completed.Notification!.Value.GetProperty("receipt_fingerprint").GetString());
        Assert.False(completed.ProcessingStarted);
        Assert.Null(completed.UploadUrl);
        Assert.DoesNotContain("object_key", completed.Notification.Value.GetRawText());
        Assert.Equal(2, store.Values.Count);
    }

    [Fact] public async Task Restarted_service_and_identical_retries_reuse_completed_receipt()
    {
        var store = new Storage(); var binding = AiPreviewReaderTests.Binding();
        await Service(store, binding).RegisterAsync(binding.CompanyId, binding.BatchId, Request, default);
        var first = await Service(store, binding).CompleteAsync(binding.CompanyId, binding.BatchId, Upload, default);
        var retry = await Service(store, binding).CompleteAsync(binding.CompanyId, binding.BatchId, Upload, default);
        var registered = await Service(store, binding).RegisterAsync(binding.CompanyId, binding.BatchId, Request, default);
        Assert.Equal(first.Notification!.Value.GetRawText(), retry.Notification!.Value.GetRawText());
        Assert.Equal("completed", registered.Status);
        Assert.Null(registered.UploadUrl);
        Assert.Equal(1, store.Verifications);
        Assert.Equal(1, store.Issues);
    }

    [Fact] public async Task Changed_request_cannot_replace_ticket_or_completed_receipt()
    {
        var store = new Storage(); var binding = AiPreviewReaderTests.Binding(); var service = Service(store, binding);
        await service.RegisterAsync(binding.CompanyId, binding.BatchId, Request, default);
        await Assert.ThrowsAsync<AiMaterialConflictException>(() => service.RegisterAsync(binding.CompanyId, binding.BatchId,
            Request with { Size = 20 }, default));
        Assert.Single(store.Values);
    }

    [Theory]
    [InlineData("csv")][InlineData("json")][InlineData("xlsx")]
    public async Task Supported_formats_are_registered_without_header_or_template_checks(string format)
    {
        var store = new Storage(); var binding = AiPreviewReaderTests.Binding();
        Assert.Equal("pending", (await Service(store, binding).RegisterAsync(binding.CompanyId, binding.BatchId,
            Request with { Format = format }, default)).Status);
    }

    [Theory]
    [InlineData("raw", "csv", 14)][InlineData("business_concept", "xls", 14)]
    [InlineData("customer_metadata", "json", 0)][InlineData("business_concept", "csv", 5242881)]
    public async Task Unsupported_kind_format_and_size_never_persist(string kind, string format, long size)
    {
        var store = new Storage(); var binding = AiPreviewReaderTests.Binding();
        await Assert.ThrowsAsync<ArgumentException>(() => Service(store, binding).RegisterAsync(binding.CompanyId, binding.BatchId,
            Request with { MaterialKind = kind, Format = format, Size = size }, default));
        Assert.Empty(store.Values);
    }

    [Fact] public async Task Missing_ticket_or_unverified_file_cannot_create_receipt()
    {
        var store = new Storage(); var binding = AiPreviewReaderTests.Binding(); var service = Service(store, binding);
        await Assert.ThrowsAsync<KeyNotFoundException>(() => service.CompleteAsync(binding.CompanyId, binding.BatchId, Upload, default));
        await service.RegisterAsync(binding.CompanyId, binding.BatchId, Request, default);
        store.Changed = true;
        await Assert.ThrowsAsync<AiMaterialConflictException>(() => service.CompleteAsync(binding.CompanyId, binding.BatchId, Upload, default));
        Assert.Single(store.Values);
        Assert.Equal("pending", (await service.StatusAsync(binding.CompanyId, binding.BatchId, Upload, default)).Status);
    }

    [Fact] public async Task Missing_or_changed_scope_binding_fails_before_file_verification()
    {
        var store = new Storage(); var binding = AiPreviewReaderTests.Binding(); var service = Service(store, binding);
        await service.RegisterAsync(binding.CompanyId, binding.BatchId, Request, default);
        binding.ProjectId = "changed-project";
        await Assert.ThrowsAsync<AiMaterialConflictException>(() => service.CompleteAsync(binding.CompanyId, binding.BatchId, Upload, default));
        await Assert.ThrowsAsync<AiMaterialNotConfiguredException>(() => service.CompleteAsync(binding.CompanyId, Guid.NewGuid(), Upload, default));
        Assert.Equal(0, store.Verifications);
    }

    [Fact] public async Task Default_storage_is_disabled_and_missing_scope_is_not_inferred()
    {
        var binding = AiPreviewReaderTests.Binding();
        var configured = new AiPreviewReaderTests.Snapshot(new AiReviewOptions { Bindings = [binding] });
        await Assert.ThrowsAsync<AiMaterialNotConfiguredException>(() =>
            new AiMaterialUploadService(new UnconfiguredAiMaterialStorage(), configured)
                .RegisterAsync(binding.CompanyId, binding.BatchId, Request, default));
        var store = new Storage();
        await Assert.ThrowsAsync<AiMaterialNotConfiguredException>(() =>
            new AiMaterialUploadService(store, new AiPreviewReaderTests.Snapshot(new AiReviewOptions()))
                .RegisterAsync(binding.CompanyId, binding.BatchId, Request, default));
        Assert.Empty(store.Values);
    }

    sealed class Factory : Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program>
    {
        public readonly AiReviewBinding Binding = AiPreviewReaderTests.Binding();
        public readonly Storage Store = new();
        protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder builder)
        {
            builder.UseEnvironment("Development");
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            { ["ConnectionStrings:Maps"] = "", ["Entra:TenantId"] = "", ["Entra:ClientId"] = "", ["AiMaterials:Enabled"] = "false" }));
            builder.ConfigureServices(services =>
            {
                foreach (var descriptor in services.Where(d => d.ServiceType.FullName!.Contains("DbContextOptions")).ToArray()) services.Remove(descriptor);
                services.AddDbContext<MapsDbContext>(o => o.UseInMemoryDatabase("materials-" + Binding.BatchId));
                services.AddSingleton<IAiMaterialStorage>(Store);
                services.AddSingleton<Microsoft.Extensions.Options.IOptionsSnapshot<AiReviewOptions>>(
                    new AiPreviewReaderTests.Snapshot(new AiReviewOptions { Bindings = [Binding] }));
            });
        }
        public async Task InitializeAsync(string owner = "dev-requester")
        {
            using var scope = Services.CreateScope(); var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            db.Batches.Add(new Maps.Api.Domain.Batch { Id = Binding.BatchId, CompanyId = Binding.CompanyId, RunId = "SYNTHETIC-MATERIAL", CreatedBy = owner });
            await db.SaveChangesAsync();
        }
        public HttpClient Client(string? role)
        {
            var client = CreateClient(); if (role is not null) client.DefaultRequestHeaders.Add("X-Dev-Role", role); return client;
        }
        public string Url => $"/api/batches/{Binding.BatchId}/ai-materials";
    }

    [Fact] public async Task Owner_can_upload_complete_and_read_status_but_receipt_is_admin_only()
    {
        await using var factory = new Factory(); await factory.InitializeAsync();
        var requester = factory.Client("requester");
        var registered = await requester.PostAsJsonAsync(factory.Url, Request);
        Assert.Equal(HttpStatusCode.OK, registered.StatusCode);
        Assert.True(registered.Headers.CacheControl!.NoStore);
        var complete = await requester.PostAsync(factory.Url + $"/{Upload}/complete", null);
        Assert.Equal(HttpStatusCode.OK, complete.StatusCode);
        var read = await requester.GetFromJsonAsync<AiMaterialUploadResult>(factory.Url + $"/{Upload}");
        Assert.Equal("completed", read!.Status);
        Assert.False(read.ProcessingStarted);
        Assert.Equal(HttpStatusCode.Forbidden, (await requester.GetAsync(factory.Url + $"/{Upload}/receipt")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await factory.Client("admin").GetAsync(factory.Url + $"/{Upload}/receipt")).StatusCode);
    }

    [Theory]
    [InlineData(null, HttpStatusCode.Unauthorized)][InlineData("viewer", HttpStatusCode.Forbidden)]
    public async Task Unauthorized_roles_never_write_storage(string? role, HttpStatusCode expected)
    {
        await using var factory = new Factory(); await factory.InitializeAsync();
        Assert.Equal(expected, (await factory.Client(role).PostAsJsonAsync(factory.Url, Request)).StatusCode);
        Assert.Empty(factory.Store.Values);
    }

    [Fact] public async Task Another_requester_cannot_write_an_unowned_batch()
    {
        await using var factory = new Factory(); await factory.InitializeAsync("different-owner");
        Assert.Equal(HttpStatusCode.Forbidden, (await factory.Client("requester").PostAsJsonAsync(factory.Url, Request)).StatusCode);
        Assert.Empty(factory.Store.Values);
    }

    [Fact] public async Task Storage_failure_is_sanitized()
    {
        await using var factory = new Factory(); await factory.InitializeAsync(); factory.Store.FailWrite = true;
        var response = await factory.Client("admin").PostAsJsonAsync(factory.Url, Request);
        Assert.Equal(HttpStatusCode.BadGateway, response.StatusCode);
        Assert.DoesNotContain("synthetic-sensitive-storage-detail", await response.Content.ReadAsStringAsync());
    }

    [Fact] public async Task Batch_picker_returns_only_the_selected_company_and_requester_owned_batches()
    {
        await using var factory = new Factory(); await factory.InitializeAsync();
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<MapsDbContext>();
            db.Batches.Add(new Maps.Api.Domain.Batch { CompanyId = factory.Binding.CompanyId, RunId = "OTHER-OWNER", CreatedBy = "different-owner" });
            db.Batches.Add(new Maps.Api.Domain.Batch { CompanyId = Guid.NewGuid(), RunId = "OTHER-COMPANY", CreatedBy = "dev-requester" });
            await db.SaveChangesAsync();
        }
        var url = $"/api/ai-materials/batches?companyId={factory.Binding.CompanyId}";
        var response = await factory.Client("requester").GetAsync(url);
        Assert.True(response.Headers.CacheControl!.NoStore);
        var rows = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, rows.GetArrayLength());
        Assert.Equal(factory.Binding.BatchId.ToString(), rows[0].GetProperty("id").GetString());
        var admin = await factory.Client("admin").GetFromJsonAsync<JsonElement>(url);
        Assert.Equal(2, admin.GetArrayLength());
        Assert.Empty(factory.Store.Values);
    }

    [Theory]
    [InlineData(null, HttpStatusCode.Unauthorized)][InlineData("viewer", HttpStatusCode.Forbidden)]
    public async Task Batch_picker_requires_upload_role(string? role, HttpStatusCode expected)
    {
        await using var factory = new Factory(); await factory.InitializeAsync();
        Assert.Equal(expected, (await factory.Client(role).GetAsync($"/api/ai-materials/batches?companyId={factory.Binding.CompanyId}")).StatusCode);
    }
}
