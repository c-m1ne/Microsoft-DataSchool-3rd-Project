using System.Net;
using Azure.Core;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Xunit;

namespace Maps.Api.Tests;

public sealed class MappingExecutionReleaseTests
{
    static readonly Guid Customer = Guid.Parse("10000000-0000-4000-8000-000000000001");
    static readonly Guid Batch = Guid.Parse("20000000-0000-4000-8000-000000000001");
    static readonly Guid Release = Guid.Parse("30000000-0000-4000-8000-000000000001");
    static readonly Guid Target = Guid.Parse("40000000-0000-4000-8000-000000000001");
    static readonly Guid File = Guid.Parse("50000000-0000-4000-8000-000000000001");
    static readonly string Hash = new('a', 64);
    static readonly string Fingerprint = new('b', 64);

    static MappingExecutionInput Input() => new(
        new(Customer, Batch, File.ToString("D"), "target-1", Target, Fingerprint, Hash, Hash, "result-1", Hash,
            "target-1.json", Hash, "mapping-1.json", Hash, "receipt-1.json", Hash, "schema-1", Hash, Hash),
        new(Batch.ToString("D"), File.ToString("D"), "profile-1", "schema-1", Hash, Hash, "dq-1",
            1, "rules-1", 10, Guid.NewGuid(), "load-1", 1, "snapshot-1", "silver_table", 2, 3, 3, 20));

    [Fact]
    public async Task Customer_scope_uses_active_sql_companies_and_matching_batches()
    {
        var opts = new DbContextOptionsBuilder<MapsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        await using var db = new MapsDbContext(opts);
        var secondCustomer = Guid.NewGuid();
        var secondBatch = Guid.NewGuid();
        var inactiveCustomer = Guid.NewGuid();
        var inactiveBatch = Guid.NewGuid();
        var archivedCustomer = Guid.NewGuid();
        var archivedBatch = Guid.NewGuid();
        db.Companies.AddRange(
            new Company { Id = Customer, Name = "Synthetic A", Status = "활성" },
            new Company { Id = secondCustomer, Name = "Synthetic B", Status = "활성" },
            new Company { Id = inactiveCustomer, Name = "Synthetic C", Status = "비활성" },
            new Company { Id = archivedCustomer, Name = "Synthetic D", Status = "활성", Archived = true });
        db.Batches.AddRange(
            new Batch { Id = Batch, CompanyId = Customer, RunId = "synthetic-a" },
            new Batch { Id = secondBatch, CompanyId = secondCustomer, RunId = "synthetic-b" },
            new Batch { Id = inactiveBatch, CompanyId = inactiveCustomer, RunId = "synthetic-c" },
            new Batch { Id = archivedBatch, CompanyId = archivedCustomer, RunId = "synthetic-d" });
        await db.SaveChangesAsync();

        Task<bool> Allowed(Guid batch, Guid customer) =>
            Maps.Api.Endpoints.MappingExecutionEndpoints.AllowsCustomerAsync(db, batch, customer, default);

        Assert.True(await Allowed(Batch, Customer));
        Assert.True(await Allowed(secondBatch, secondCustomer));
        Assert.False(await Allowed(Batch, secondCustomer));
        Assert.False(await Allowed(secondBatch, Customer));
        Assert.False(await Allowed(inactiveBatch, inactiveCustomer));
        Assert.False(await Allowed(archivedBatch, archivedCustomer));
        Assert.False(await Allowed(Guid.NewGuid(), Customer));
        Assert.False(await Allowed(Batch, Guid.NewGuid()));
        Assert.False(await Allowed(Guid.Empty, Customer));
        Assert.False(await Allowed(Batch, Guid.Empty));

        (await db.Companies.SingleAsync(c => c.Id == Customer)).Archived = true;
        await db.SaveChangesAsync();
        Assert.False(await Allowed(Batch, Customer));
    }

    [Fact]
    public void Request_stays_within_the_engine_wire_contract()
    {
        var request = Input().Request(Release);
        Assert.Equal(13, request.Count);
        Assert.Equal(Batch.ToString("D"), request["batch_id"]);
        Assert.Equal(File.ToString("D"), request["file_id"]);
        Assert.Equal("snapshot-1", request["silver_snapshot_id"]);
        Assert.Equal("dq-1", request["dq_run_id"]);
        Assert.Equal("rules-1", request["dq_rule_revision"]);
        Assert.Equal(Target.ToString("D"), request["target_model_id"]);
        Assert.Equal(Fingerprint, request["target_model_revision"]);
        Assert.Equal(Release.ToString("D"), request["idempotency_key"]);
        Assert.False(request.ContainsKey("package_uri"));
        Assert.False(request.ContainsKey("silver_delta_version"));
    }

    [Fact]
    public void Claim_requires_exact_pinned_execution_request()
    {
        var expected = Input().Request(Release);
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.MatchesRequest(expected, new(expected)));
        foreach (var key in expected.Keys)
        {
            var changed = new Dictionary<string, string>(expected) { [key] = "different" };
            Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.MatchesRequest(expected, changed));
        }
        var extra = new Dictionary<string, string>(expected) { ["approved"] = "true" };
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.MatchesRequest(expected, extra));
        var missing = new Dictionary<string, string>(expected);
        missing.Remove("idempotency_key");
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.MatchesRequest(expected, missing));
    }

    [Fact]
    public async Task Pipeline_execution_passes_only_existing_request_json_and_reads_pipeline_status()
    {
        var handler = new MappingJobHandler(Batch, Target, Release);
        using var http = new HttpClient(handler) { BaseAddress = new Uri("https://api.fabric.microsoft.com/") };
        var jobs = new FabricMappingJobs(http, new SyntheticCredential(), Batch, File, Target);
        var expected = Input().Request(Release);
        Assert.Equal(Release.ToString("D"), await jobs.StartExecutionAsync(expected, default));
        Assert.Equal($"/v1/workspaces/{Batch:D}/items/{Target:D}/jobs/instances?jobType=Pipeline", handler.Path);
        using var doc = JsonDocument.Parse(handler.Body!);
        var parameters = doc.RootElement.GetProperty("executionData").GetProperty("parameters");
        Assert.Single(parameters.EnumerateObject());
        var actual = JsonSerializer.Deserialize<Dictionary<string, string>>(parameters.GetProperty("request_json").GetString()!);
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.MatchesRequest(expected, actual));
        Assert.Equal("Completed", await jobs.ReadStatusAsync(Release, default));
        Assert.Equal($"/v1/workspaces/{Batch:D}/items/{Target:D}/jobs/instances/{Release:D}", handler.Path);
    }

    [Fact]
    public async Task Preparation_uses_notebook_without_execution_dispatch()
    {
        var handler = new MappingJobHandler(Batch, File, Release);
        using var http = new HttpClient(handler) { BaseAddress = new Uri("https://api.fabric.microsoft.com/") };
        var jobs = new FabricMappingJobs(http, new SyntheticCredential(), Batch, File, Target);
        var expected = Input().Request(Release);
        Assert.Equal(Release.ToString("D"), await jobs.StartPreparationAsync(expected, default));
        Assert.Equal($"/v1/workspaces/{Batch:D}/notebooks/{File:D}/jobs/execute/instances?beta=false", handler.Path);
        using var doc = JsonDocument.Parse(handler.Body!);
        var parameters = doc.RootElement.GetProperty("parameters").EnumerateArray().ToDictionary(
            item => item.GetProperty("name").GetString()!, item => item.GetProperty("value").GetString()!);
        Assert.Equal(2, parameters.Count);
        Assert.Equal("SQL_PREPARE", parameters["authorization_mode"]);
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.MatchesRequest(expected,
            JsonSerializer.Deserialize<Dictionary<string, string>>(parameters["request_json"])));
        Assert.Equal("Completed", await jobs.ReadStatusAsync(Release, default, preparation: true));
        Assert.Equal($"/v1/workspaces/{Batch:D}/items/{File:D}/jobs/instances/{Release:D}", handler.Path);
    }

    [Theory]
    [InlineData(HttpStatusCode.BadRequest, true)]
    [InlineData(HttpStatusCode.Unauthorized, true)]
    [InlineData(HttpStatusCode.Forbidden, true)]
    [InlineData(HttpStatusCode.NotFound, true)]
    [InlineData(HttpStatusCode.TooManyRequests, true)]
    [InlineData(HttpStatusCode.InternalServerError, false)]
    [InlineData(HttpStatusCode.RequestTimeout, false)]
    public async Task Preparation_distinguishes_explicit_rejection_from_unknown_dispatch(HttpStatusCode status, bool definite)
    {
        var handler = new MappingJobHandler(Batch, File, Release) { ResponseStatus = status };
        using var http = new HttpClient(handler) { BaseAddress = new Uri("https://api.fabric.microsoft.com/") };
        var jobs = new FabricMappingJobs(http, new SyntheticCredential(), Batch, File, Target);
        var error = await Assert.ThrowsAsync<HttpRequestException>(() => jobs.StartPreparationAsync(Input().Request(Release), default));
        Assert.Equal(status, error.StatusCode);
        Assert.Equal(definite, FabricMappingJobs.IsDefinitePreparationRejection(error));
    }

    [Fact]
    public void Ambiguous_preparation_failure_must_not_release_reservation()
    {
        Assert.False(FabricMappingJobs.IsDefinitePreparationRejection(new HttpRequestException("Unverified acceptance")));
        Assert.False(FabricMappingJobs.IsDefinitePreparationRejection(new TaskCanceledException()));
    }

    [Theory]
    [InlineData("Failed", true)]
    [InlineData("Cancelled", true)]
    [InlineData("Deduped", false)]
    [InlineData("Completed", false)]
    [InlineData("InProgress", false)]
    [InlineData("NotStarted", false)]
    [InlineData("Unavailable", false)]
    [InlineData(null, false)]
    public void Only_terminal_failed_preparation_with_registered_job_can_be_retried(string? status, bool allowed)
    {
        var row = new MappingExecutionRelease { PreparationCode = "preparation.pending.v1", FabricJobId = Release.ToString("D") };
        Assert.Equal(allowed, Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryPreparation(row, status));
        row.FabricJobId = null;
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryPreparation(row, status));
    }

    [Fact]
    public void Retry_preserves_prepared_approved_dispatched_and_blocked_releases()
    {
        var row = new MappingExecutionRelease { PreparationCode = "preparation.failed.v1", FabricJobId = Release.ToString("D") };
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryPreparation(row, "Failed"));
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryPreparation(row, "Cancelled"));
        row.ApprovedAt = DateTime.UtcNow;
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryPreparation(row, "Failed"));
        row.ApprovedAt = null;
        row.DispatchId = Guid.NewGuid();
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryPreparation(row, "Failed"));
        row.DispatchId = null;
        row.PreparedAt = DateTime.UtcNow;
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryPreparation(row, "Failed"));
        row.PreparedAt = null;
        row.PreparationCode = "TRANSFORM_ARGUMENTS_UNRESOLVED";
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryPreparation(row, "Failed"));
    }

    sealed class SyntheticCredential : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            new("synthetic", DateTimeOffset.UtcNow.AddMinutes(5));
        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            ValueTask.FromResult(GetToken(requestContext, cancellationToken));
    }

    sealed class MappingJobHandler(Guid workspace, Guid item, Guid job) : HttpMessageHandler
    {
        public string? Path { get; private set; }
        public string? Body { get; private set; }
        public HttpStatusCode ResponseStatus { get; init; } = HttpStatusCode.Accepted;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Path = request.RequestUri!.PathAndQuery;
            Body = request.Content is null ? null : await request.Content.ReadAsStringAsync(cancellationToken);
            if (request.Method == HttpMethod.Get)
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"status\":\"Completed\"}") };
            var response = new HttpResponseMessage(ResponseStatus);
            response.Headers.Location = new Uri($"https://api.fabric.microsoft.com/v1/workspaces/{workspace:D}/items/{item:D}/jobs/instances/{job:D}");
            return response;
        }
    }

    // 2026-11-26(목) [골드 적재 파이프라인 연결]을 검증하려고 골드 시작 요청과 상태 조회 경로 테스트 추가
    [Fact]
    public async Task Gold_load_passes_request_json_and_mapping_run_id_and_reads_gold_pipeline_status()
    {
        var gold = Guid.Parse("60000000-0000-4000-8000-000000000001");
        var handler = new MappingJobHandler(Batch, gold, Release);
        using var http = new HttpClient(handler) { BaseAddress = new Uri("https://api.fabric.microsoft.com/") };
        var jobs = new FabricMappingJobs(http, new SyntheticCredential(), Batch, File, Target, gold);
        Assert.True(jobs.GoldConfigured);
        var expected = Input().Request(Release);
        Assert.Equal(Release.ToString("D"), await jobs.StartGoldLoadAsync(expected, "run-1", default));
        Assert.Equal($"/v1/workspaces/{Batch:D}/items/{gold:D}/jobs/instances?jobType=Pipeline", handler.Path);
        using var doc = JsonDocument.Parse(handler.Body!);
        var parameters = doc.RootElement.GetProperty("executionData").GetProperty("parameters");
        Assert.Equal(2, parameters.EnumerateObject().Count());
        Assert.Equal("run-1", parameters.GetProperty("mapping_run_id").GetString());
        var actual = JsonSerializer.Deserialize<Dictionary<string, string>>(parameters.GetProperty("request_json").GetString()!);
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.MatchesRequest(expected, actual));
        Assert.Equal("Completed", await jobs.ReadGoldStatusAsync(Release, default));
        Assert.Equal($"/v1/workspaces/{Batch:D}/items/{gold:D}/jobs/instances/{Release:D}", handler.Path);
    }

    [Fact]
    public async Task Gold_load_is_not_configured_without_a_gold_pipeline()
    {
        using var http = new HttpClient { BaseAddress = new Uri("https://api.fabric.microsoft.com/") };
        Assert.False(new FabricMappingJobs(http, new SyntheticCredential(), Batch, File, Target).GoldConfigured);
        // 2026-11-27(금) [mapping.mapping_run에서 매핑 실행 ID를 읽게 되어서] 읽기를 비동기로 바꾼 것에 맞춰 수정
        Assert.Equal(GoldMappingRunOutcome.NotConfigured, (await new NotConfirmedGoldMappingRunResolver().ResolveAsync(new MappingExecutionRelease(), default)).Outcome);
    }

    [Fact]
    public void Migration_generates_sql_server_ddl_without_connecting_and_snapshot_is_current()
    {
        var opts = new DbContextOptionsBuilder<MapsDbContext>()
            .UseSqlServer("Server=localhost;Database=synthetic;Integrated Security=true").Options;
        using var db = new MapsDbContext(opts);
        var migrator = db.GetService<IMigrator>();
        var sql = migrator.GenerateScript("20261125020527_AddBronzeDelete",
            "20261125230000_AddMappingExecutionRelease");
        Assert.Contains("CREATE TABLE [MappingExecutionReleases]", sql);
        Assert.Contains("CREATE UNIQUE INDEX [IX_MappingExecutionReleases_BatchId_InputDigest]", sql);
        Assert.Contains("WHERE [ActiveBatchId] IS NOT NULL", sql);
        Assert.False(db.Database.HasPendingModelChanges());
    }

    [Fact]
    public async Task Another_active_release_blocks_the_batch_even_after_mapping_completion()
    {
        var options = new DbContextOptionsBuilder<MapsDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        await using var db = new MapsDbContext(options);
        var nextId = Guid.NewGuid();
        var otherBatch = Guid.NewGuid();
        var first = new MappingExecutionRelease
        {
            Id = Release, BatchId = Batch, CustomerId = Customer, FileId = File,
            InputDigest = Hash, InputJson = "{}", Version = Guid.NewGuid(),
            ActiveBatchId = Batch, CompletedAt = DateTime.UtcNow,
            ExecutionStatus = "CANDIDATE_READY",
        };
        db.MappingExecutionReleases.AddRange(first, new MappingExecutionRelease
        {
            Id = nextId, BatchId = Batch, CustomerId = Customer, FileId = Guid.NewGuid(),
            InputDigest = Fingerprint, InputJson = "{}", Version = Guid.NewGuid(),
        }, new MappingExecutionRelease
        {
            Id = Guid.NewGuid(), BatchId = otherBatch, CustomerId = Customer, FileId = Guid.NewGuid(),
            InputDigest = Hash, InputJson = "{}", Version = Guid.NewGuid(), ActiveBatchId = otherBatch,
        });
        await db.SaveChangesAsync();
        var store = new ExecutionReleaseStore(db, null!);
        Assert.True(await store.HasOtherActiveReleaseAsync(Batch, nextId, default));
        Assert.False(await store.HasOtherActiveReleaseAsync(Batch, Release, default));

        // Emulate a separately authorized handoff after the prior release has been settled.
        // This test does not implement or invoke Gold completion.
        first.ActiveBatchId = null;
        await db.SaveChangesAsync();
        Assert.False(await store.HasOtherActiveReleaseAsync(Batch, nextId, default));
        Assert.Null(first.RevokedAt);
        Assert.Equal("CANDIDATE_READY", first.ExecutionStatus);
    }

    [Fact]
    public async Task Stale_updates_cannot_reactivate_a_revoked_release()
    {
        var opts = new DbContextOptionsBuilder<MapsDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        await using var first = new MapsDbContext(opts);
        await using var second = new MapsDbContext(opts);
        var seed = new MappingExecutionRelease
        {
            Id = Release, BatchId = Batch, CustomerId = Customer, FileId = File, InputDigest = Hash,
            InputJson = "{}", Version = Guid.NewGuid(),
        };
        first.Add(seed);
        await first.SaveChangesAsync();
        var stale = await second.MappingExecutionReleases.SingleAsync();
        var store1 = new ExecutionReleaseStore(first, null!);
        var store2 = new ExecutionReleaseStore(second, null!);
        seed.RevokedAt = DateTime.UtcNow;
        Assert.True(await store1.SaveAsync(seed, default));
        stale.ActiveBatchId = Batch;
        Assert.False(await store2.SaveAsync(stale, default));
        var current = await second.MappingExecutionReleases.SingleAsync();
        Assert.NotNull(current.RevokedAt);
        Assert.Null(current.ActiveBatchId);
        Assert.False(store2.IsSqlBacked);
    }

    static MappingExecutionRelease UnclaimedFailedDispatch() => new()
    {
        Id = Release, CustomerId = Customer, BatchId = Batch, FileId = File, ActiveBatchId = Batch,
        PreparedAt = DateTime.UtcNow, PreparationCode = "package.content.verified.v1",
        PackageUri = "synthetic-package", PackageSha256 = Hash, InputDigest = Hash,
        ApprovedAt = DateTime.UtcNow, ActivatedAt = DateTime.UtcNow,
        DispatchId = Guid.NewGuid(), DispatchedBy = Guid.NewGuid(), DispatchedAt = DateTime.UtcNow,
        FabricJobId = Guid.NewGuid().ToString("D"), ExecutionStatus = "DISPATCH_RESERVED",
        InputJson = "{}", Version = Guid.NewGuid(),
    };

    [Theory]
    [InlineData("Failed", true)]
    [InlineData("Cancelled", false)]
    [InlineData("InProgress", false)]
    [InlineData("Completed", false)]
    [InlineData("Unavailable", false)]
    [InlineData(null, false)]
    public void Execution_retry_requires_verified_failed_job_before_claim(string? status, bool allowed)
    {
        Assert.Equal(allowed, Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryExecution(UnclaimedFailedDispatch(), status));
    }

    [Fact]
    public void Execution_retry_rejects_unsafe_or_ambiguous_reservations()
    {
        Action<MappingExecutionRelease>[] changes =
        [
            row => row.ClaimId = Guid.NewGuid(), row => row.ClaimedAt = DateTime.UtcNow,
            row => row.CompletedAt = DateTime.UtcNow, row => row.RevokedAt = DateTime.UtcNow,
            row => row.ActiveBatchId = null, row => row.ApprovedAt = null, row => row.PackageSha256 = null,
            row => row.DispatchId = null, row => row.FabricJobId = null, row => row.FabricJobId = "invalid",
            row => row.ExecutionStatus = "RUNNING", row => row.ExecutionStatus = "FAILED",
            row => row.GoldMappingRunId = Guid.NewGuid(), row => row.GoldDispatchId = Guid.NewGuid(),
        ];
        foreach (var change in changes)
        {
            var row = UnclaimedFailedDispatch();
            change(row);
            Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryExecution(row, "Failed"));
        }
    }

    [Fact]
    public void Deferred_preparation_requires_an_active_matching_claim()
    {
        var row = UnclaimedFailedDispatch();
        row.PreparationCode = "preparation.deferred.v1";
        row.PreparedAt = null;
        row.PackageUri = null;
        row.PackageSha256 = null;
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryExecution(row, "Failed"));
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanPrepareClaim(row, row.DispatchId, Guid.NewGuid()));

        row.ClaimId = Guid.NewGuid();
        row.ClaimedAt = DateTime.UtcNow;
        row.ExecutionStatus = "RUNNING";
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.CanPrepareClaim(row, row.DispatchId, row.ClaimId));
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanPrepareClaim(row, Guid.NewGuid(), row.ClaimId));
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanPrepareClaim(row, row.DispatchId, null));
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryExecution(row, "Failed"));

        row.RevokedAt = DateTime.UtcNow;
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanPrepareClaim(row, row.DispatchId, row.ClaimId));
    }

    [Fact]
    public void Deferred_replacement_cannot_retire_an_existing_release_before_package_verification()
    {
        var old = UnclaimedFailedDispatch();
        var next = ReplacementRelease();
        next.PreparedAt = null;
        next.PackageUri = null;
        next.PackageSha256 = null;
        next.PreparationCode = "preparation.deferred.v1";
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanReplaceBlocker(old, next, Target, Target));
    }

    [Fact]
    public void Completed_pre_package_failure_requires_terminal_fabric_and_no_output_for_retry()
    {
        var row = UnclaimedFailedDispatch();
        row.PreparationCode = "preparation.claim_failed.v1";
        row.PreparedAt = null;
        row.PackageUri = null;
        row.PackageSha256 = null;
        row.ClaimId = Guid.NewGuid();
        row.ClaimedAt = DateTime.UtcNow;
        row.CompletedAt = DateTime.UtcNow;
        row.ExecutionStatus = "FAILED";
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.FailedBeforePackage(row));
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryExecution(row, "Failed"));
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryExecution(row, "InProgress"));
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryExecution(row, "Unavailable"));
        row.GoldMappingRunId = Guid.NewGuid();
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryExecution(row, "Failed"));
        row.GoldMappingRunId = null;
        row.RevokedAt = DateTime.UtcNow;
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryExecution(row, "Failed"));
    }

    static MappingExecutionRelease ReplacementRelease()
    {
        var row = UnclaimedFailedDispatch();
        row.Id = Guid.NewGuid();
        row.InputDigest = Fingerprint;
        row.ActiveBatchId = null;
        row.ActivatedAt = null;
        row.ActivatedBy = null;
        row.DispatchId = null;
        row.DispatchedAt = null;
        row.DispatchedBy = null;
        row.ExecutionStatus = null;
        row.FabricJobId = Guid.NewGuid().ToString("D");
        return row;
    }

    [Fact]
    public void Blocker_replacement_preserves_other_sources_of_the_same_target()
    {
        var old = UnclaimedFailedDispatch();
        var next = ReplacementRelease();
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.CanReplaceBlocker(old, next, Target, Target));
        next.FileId = Guid.NewGuid();
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanReplaceBlocker(old, next, Target, Target));
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanReplaceBlocker(old, next, null, Target));
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.CanReplaceBlocker(old, next, Target, Guid.NewGuid()));
        next.CustomerId = Guid.NewGuid();
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanReplaceBlocker(old, next, Target, Guid.NewGuid()));
        next.CustomerId = Customer;
        next.BatchId = Guid.NewGuid();
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanReplaceBlocker(old, next, Target, Guid.NewGuid()));
    }

    [Theory]
    [InlineData("Failed", true)]
    [InlineData("Cancelled", true)]
    [InlineData("Completed", false)]
    [InlineData("InProgress", false)]
    [InlineData("Deduped", false)]
    [InlineData("Unavailable", false)]
    [InlineData(null, false)]
    public void Only_unclaimed_terminal_registered_execution_can_be_retired(string? status, bool allowed)
    {
        var row = UnclaimedFailedDispatch();
        Assert.Equal(allowed, Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetireUnclaimedBlocker(row, status));
        row.ClaimId = Guid.NewGuid();
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetireUnclaimedBlocker(row, status));
    }

    [Fact]
    public void Retirement_retains_the_old_job_and_never_reports_mapping_or_gold_success()
    {
        var row = UnclaimedFailedDispatch();
        var dispatch = row.DispatchId;
        var job = row.FabricJobId;
        var approval = row.ApprovedAt;
        var actor = Guid.NewGuid();
        var now = DateTime.UtcNow;
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.ApplyBlockerRetirement(row, "Failed", actor, now));
        Assert.Equal(dispatch, row.DispatchId);
        Assert.Equal(job, row.FabricJobId);
        Assert.Equal(approval, row.ApprovedAt);
        Assert.Equal(now, row.RevokedAt);
        Assert.Equal(actor, row.RevokedBy);
        Assert.Equal("RETIRED_UNCLAIMED", row.ExecutionStatus);
        Assert.Null(row.ActiveBatchId);
        Assert.Null(row.GoldMappingRunId);
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.CanRetryExecution(row, "Failed"));
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.GoldCompletedSuccessfully(row));
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.ApplyBlockerRetirement(row, "Failed", actor, now));
    }

    [Fact]
    public void Claimed_ambiguous_or_gold_work_cannot_be_retired()
    {
        Action<MappingExecutionRelease>[] changes =
        [
            row => row.ClaimedAt = DateTime.UtcNow,
            row => row.CompletedAt = DateTime.UtcNow,
            row => row.FabricJobId = null,
            row => row.ExecutionStatus = "RUNNING",
            row => row.ExecutionStatus = "CANDIDATE_READY",
            row => row.GoldMappingRunId = Guid.NewGuid(),
            row => row.GoldDispatchId = Guid.NewGuid(),
            row => row.GoldStatus = "FAILED",
            row => row.GoldClaimId = Guid.NewGuid(),
        ];
        foreach (var change in changes)
        {
            var row = UnclaimedFailedDispatch();
            change(row);
            Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.ApplyBlockerRetirement(row, "Failed", Guid.NewGuid(), DateTime.UtcNow));
            Assert.Equal(Batch, row.ActiveBatchId);
        }
    }

    [Fact]
    public void Undispatched_and_previously_revoked_unclaimed_locks_can_be_retired_without_losing_history()
    {
        var row = ReplacementRelease();
        row.ActiveBatchId = Batch;
        row.ActivatedAt = DateTime.UtcNow;
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.ApplyBlockerRetirement(row, null, Guid.NewGuid(), DateTime.UtcNow));
        Assert.Null(row.ActiveBatchId);
        Assert.Equal("mapping_execution_undispatched_retired", row.ExecutionCode);
        row = UnclaimedFailedDispatch();
        var previousActor = Guid.NewGuid();
        var previousTime = DateTime.UtcNow.AddMinutes(-1);
        row.RevokedBy = previousActor;
        row.RevokedAt = previousTime;
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.ApplyBlockerRetirement(row, "Failed", Guid.NewGuid(), DateTime.UtcNow));
        Assert.Equal(previousActor, row.RevokedBy);
        Assert.Equal(previousTime, row.RevokedAt);
    }

    [Fact]
    public async Task Blocker_lookup_is_batch_scoped_and_concurrent_claim_blocks_retirement()
    {
        var opts = new DbContextOptionsBuilder<MapsDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        await using var first = new MapsDbContext(opts);
        await using var second = new MapsDbContext(opts);
        var old = UnclaimedFailedDispatch();
        var replacement = ReplacementRelease();
        first.AddRange(old, replacement);
        await first.SaveChangesAsync();
        var store = new ExecutionReleaseStore(second, null!);
        Assert.Null(await store.FindOtherActiveReleaseAsync(Guid.NewGuid(), replacement.Id, default));
        var stale = await store.FindOtherActiveReleaseAsync(Batch, replacement.Id, default);
        Assert.NotNull(stale);
        var next = await store.FindAsync(Batch, replacement.Id, default);
        Assert.NotNull(next);
        old.ClaimId = Guid.NewGuid();
        old.ClaimedAt = DateTime.UtcNow;
        old.ExecutionStatus = "RUNNING";
        Assert.True(await new ExecutionReleaseStore(first, null!).SaveAsync(old, default));
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.ApplyBlockerRetirement(stale!, "Failed", Guid.NewGuid(), DateTime.UtcNow));
        Assert.False(await store.SaveBlockerRetirementAsync(stale!, next!, default));
        Assert.Equal(Batch, (await first.MappingExecutionReleases.AsNoTracking().SingleAsync(x => x.Id == old.Id)).ActiveBatchId);
    }

    [Fact]
    public async Task A_concurrent_claim_prevents_replacing_the_reserved_dispatch()
    {
        var opts = new DbContextOptionsBuilder<MapsDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        await using var first = new MapsDbContext(opts);
        await using var second = new MapsDbContext(opts);
        var seed = UnclaimedFailedDispatch();
        first.Add(seed);
        await first.SaveChangesAsync();
        var stale = await second.MappingExecutionReleases.SingleAsync();
        var oldDispatch = seed.DispatchId;
        seed.ClaimId = Guid.NewGuid();
        seed.ClaimedAt = DateTime.UtcNow;
        seed.ExecutionStatus = "RUNNING";
        Assert.True(await new ExecutionReleaseStore(first, null!).SaveAsync(seed, default));
        stale.DispatchId = Guid.NewGuid();
        Assert.False(await new ExecutionReleaseStore(second, null!).SaveAsync(stale, default));
        var current = await second.MappingExecutionReleases.SingleAsync();
        Assert.Equal(oldDispatch, current.DispatchId);
        Assert.Equal(seed.ClaimId, current.ClaimId);
    }

    [Fact]
    public async Task Two_retry_reservations_cannot_both_replace_the_same_dispatch()
    {
        var opts = new DbContextOptionsBuilder<MapsDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        await using var first = new MapsDbContext(opts);
        await using var second = new MapsDbContext(opts);
        var seed = UnclaimedFailedDispatch();
        first.Add(seed);
        await first.SaveChangesAsync();
        var stale = await second.MappingExecutionReleases.SingleAsync();
        seed.DispatchId = Guid.NewGuid();
        seed.FabricJobId = null;
        Assert.True(await new ExecutionReleaseStore(first, null!).SaveAsync(seed, default));
        stale.DispatchId = Guid.NewGuid();
        stale.FabricJobId = null;
        Assert.False(await new ExecutionReleaseStore(second, null!).SaveAsync(stale, default));
        var current = await second.MappingExecutionReleases.SingleAsync();
        Assert.Equal(seed.DispatchId, current.DispatchId);
        Assert.Equal(Batch, current.ActiveBatchId);
        Assert.NotNull(current.ApprovedAt);
    }

    [Fact]
    public async Task Failed_dispatch_archive_is_repeat_safe_and_preserves_old_identity()
    {
        var storage = new FakeStorage();
        var store = new ExecutionPackageStore(storage, storage, "abfss://synthetic/Files/pipeline");
        var row = UnclaimedFailedDispatch();
        var key = $"customers/{Customer:D}/projects/{Batch:D}/mapping_execution_attempts/{Release:D}/{row.DispatchId:D}.json";
        Assert.True(await store.ArchiveUnclaimedDispatchAsync(row, default));
        Assert.True(await store.ArchiveUnclaimedDispatchAsync(row, default));
        var bytes = await storage.GetAsync(key, default);
        Assert.NotNull(bytes);
        using var json = JsonDocument.Parse(bytes!);
        Assert.Equal(row.DispatchId, json.RootElement.GetProperty("dispatchId").GetGuid());
        Assert.Equal(row.FabricJobId, json.RootElement.GetProperty("fabricJobId").GetString());
        Assert.Equal("Failed", json.RootElement.GetProperty("fabricStatus").GetString());
        row.FabricJobId = Guid.NewGuid().ToString("D");
        Assert.False(await store.ArchiveUnclaimedDispatchAsync(row, default));
        row.ClaimId = Guid.NewGuid();
        Assert.False(await store.ArchiveUnclaimedDispatchAsync(row, default));
    }

    [Fact]
    public async Task Retry_requires_the_exact_prepared_package_bytes_and_uri()
    {
        var storage = new FakeStorage();
        const string root = "abfss://synthetic/Files/pipeline";
        var store = new ExecutionPackageStore(storage, storage, root);
        var row = UnclaimedFailedDispatch();
        var content = new { synthetic = true };
        var sha = MappingExecutionInput.Sha256(JsonSerializer.SerializeToUtf8Bytes(content));
        var key = $"customers/{Customer:D}/projects/{Batch:D}/mapping_release/{Release:D}/{sha}.json";
        row.PackageSha256 = sha;
        row.PackageUri = $"{root}/{key}";
        Assert.False(await store.VerifyPreparedPackageAsync(row, default));
        Assert.Equal(sha, storage.Seed(key, content));
        Assert.True(await store.VerifyPreparedPackageAsync(row, default));
        row.PackageUri += ".other";
        Assert.False(await store.VerifyPreparedPackageAsync(row, default));
        row.PackageUri = $"{root}/{key}";
        storage.CorruptReadback = true;
        Assert.False(await store.VerifyPreparedPackageAsync(row, default));
        Assert.Equal(0, storage.Writes);
    }

    [Fact]
    public async Task Preparation_delivery_verification_requires_all_pinned_objects_without_writing()
    {
        var storage = new FakeStorage();
        var store = new ExecutionPackageStore(storage, storage, "abfss://synthetic/Files/pipeline");
        var delivery = Input().Delivery;
        Assert.False(await store.VerifyDeliveryAsync(delivery, default));
        delivery = delivery with { TargetModelSha256 = storage.Seed(delivery.TargetModelObjectKey, new { kind = "target" }) };
        delivery = delivery with { ColumnMappingSha256 = storage.Seed(delivery.ColumnMappingObjectKey, new { kind = "mapping" }) };
        Assert.False(await store.VerifyDeliveryAsync(delivery, default));
        delivery = delivery with { ColumnMappingReceiptSha256 = storage.Seed(delivery.ColumnMappingReceiptObjectKey, new { kind = "receipt" }) };
        Assert.True(await store.VerifyDeliveryAsync(delivery, default));
        Assert.False(await store.VerifyDeliveryAsync(delivery with { ColumnMappingSha256 = Hash }, default));
        Assert.Equal(0, storage.Writes);
    }

    [Fact]
    public async Task Package_write_pins_bytes_and_returns_only_a_verified_content_addressed_uri()
    {
        var storage = new FakeStorage();
        var store = new ExecutionPackageStore(storage, storage, "abfss://synthetic/Files/pipeline");
        var input = Input();
        var delivery = input.Delivery;
        var targetHash = storage.Seed(delivery.TargetModelObjectKey, new
        {
            customerId = Customer, batchId = Batch, targetVersion = delivery.TargetVersion, targetDecisionId = Target,
            targetFingerprint = Fingerprint, structureFingerprint = Hash, mappingRevision = Hash,
            mappingResultVersion = delivery.MappingResultVersion, mappingResultFingerprint = Hash,
            tables = new[] { new { tableName = "T", columns = new[] { new { columnName = "C", dataType = "VARCHAR(8)", nullable = "N", key = "PK" } } } },
        });
        var mappingHash = storage.Seed(delivery.ColumnMappingObjectKey, new
        {
            customerId = Customer, batchId = Batch,
            mappingRef = new { mappingRevision = Hash, mappingResultVersion = delivery.MappingResultVersion, mappingResultFingerprint = Hash },
            source = new { fileId = File, sourceSchemaId = delivery.SourceSchemaId, sourceSchemaSha256 = Hash, sourceSchemaRevision = Hash, typeProfileSha256 = Hash },
            mappings = new[] { new { targetTable = "T", targetColumn = "C", sourceColumn = "S",
                transform = new { operation = "identity", argumentState = "provided", args = new { } } } },
        });
        var receiptHash = storage.Seed(delivery.ColumnMappingReceiptObjectKey, new
        {
            objectKey = delivery.ColumnMappingObjectKey, sha256 = mappingHash,
            targetModelObjectKey = delivery.TargetModelObjectKey, targetModelSha256 = targetHash,
        });
        input = input with { Delivery = delivery with
        {
            TargetModelSha256 = targetHash, ColumnMappingSha256 = mappingHash, ColumnMappingReceiptSha256 = receiptHash,
        } };
        string text = JsonSerializer.Serialize(new
        {
            package_type = "mapping_release_package", mapping_release_id = Release, mapping_revision = Hash,
            plan_schema_version = "1.0", engine = new { min_engine_version = "0.1.0", transform_registry_version = "0.1.0" },
            target_model = new { target_model_id = Target, revision = Fingerprint,
                tables = new[] { new { name = "T", columns = new[] { new { name = "C", type = "STRING", nullable = false, key_role = "PK" } } } } },
            mapping_plan = new
            {
                source_schema_ref = new { schema_id = "schema-1", sha256 = Hash },
                type_inference_ref = new { type_profile_sha256 = Hash },
                source_to_target = new[] { new { target_table = "T", target_column = "C", source_column = "S",
                    transform = new { op = "identity", args = new { } } } },
                validations = new[] { new { target = "T.C", rule = "max_length", args = new { max = 8 }, on_fail = "QUARANTINE_ROW" } },
            },
        });
        var sha = MappingExecutionInput.Sha256(Encoding.UTF8.GetBytes(text));
        Assert.Null(await store.WriteAsync(Release, input, text, Hash, default));
        Assert.Equal(0, storage.Writes);
        Assert.Null(await store.WriteAsync(Guid.NewGuid(), input, text, sha, default));
        foreach (var changed in new[]
        {
            text.Replace("\"source_column\":\"S\"", "\"source_column\":\"OTHER\"", StringComparison.Ordinal),
            text.Replace("\"max\":8", "\"max\":9", StringComparison.Ordinal),
            text.Replace("\"nullable\":false", "\"nullable\":true", StringComparison.Ordinal),
            text.Replace("\"op\":\"identity\"", "\"op\":\"identity\",\"op\":\"cast\"", StringComparison.Ordinal),
        })
        {
            Assert.NotEqual(text, changed);
            Assert.Null(await store.WriteAsync(Release, input, changed, MappingExecutionInput.Sha256(Encoding.UTF8.GetBytes(changed)), default));
        }
        Assert.Null(await store.WriteAsync(Release, input with { Silver = input.Silver with { BatchId = Guid.NewGuid().ToString("D") } }, text, sha, default));
        Assert.Equal(0, storage.Writes);
        Assert.Equal($"abfss://synthetic/Files/pipeline/customers/{Customer:D}/projects/{Batch:D}/mapping_release/{Release:D}/{sha}.json",
            await store.WriteAsync(Release, input, text, sha, default));
        storage.CorruptReadback = true;
        Assert.Null(await store.WriteAsync(Release, input, text, sha, default));
    }

    sealed class FakeStorage : IJsonObjectReader, IJsonObjectStore
    {
        readonly Dictionary<string, byte[]> files = [];
        public int Writes { get; private set; }
        public string Seed(string key, object value)
        {
            var bytes = JsonSerializer.SerializeToUtf8Bytes(value);
            files.Add(key, bytes);
            return MappingExecutionInput.Sha256(bytes);
        }
        public bool CorruptReadback { get; set; }
        public Task<bool> PutAsync(string key, byte[] content, CancellationToken ct)
        {
            Writes++;
            return Task.FromResult(files.TryAdd(key, content));
        }
        public Task<byte[]?> GetAsync(string key, CancellationToken ct) =>
            Task.FromResult(CorruptReadback && key.Contains("/mapping_release/", StringComparison.Ordinal) ? [0] : files.GetValueOrDefault(key));
    }

    [Fact]
    public async Task AcceptsTheSharedJoinPackageAndRejectsChangedSourceAndPins()
    {
        var fixture = JsonNode.Parse(System.IO.File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", "join_execution.json")))!;
        var payload = fixture["payload"]!;
        var delivery = payload["delivery"]!;
        var release = Guid.Parse(payload["releaseId"]!.GetValue<string>());
        var storage = new FakeStorage();
        var packages = new ExecutionPackageStore(storage, storage, "abfss://synthetic/Files/pipeline");
        var modelHash = storage.Seed(delivery["targetModelObjectKey"]!.GetValue<string>(), fixture["model"]!);
        fixture["mapping"]!["targetModelSha256"] = modelHash;
        var mappingHash = storage.Seed(delivery["columnMappingObjectKey"]!.GetValue<string>(), fixture["mapping"]!);
        fixture["receipt"]!["targetModelSha256"] = modelHash;
        fixture["receipt"]!["sha256"] = mappingHash;
        delivery["columnMappingReceiptSha256"] = storage.Seed(delivery["columnMappingReceiptObjectKey"]!.GetValue<string>(), fixture["receipt"]!);
        delivery["targetModelSha256"] = modelHash;
        delivery["columnMappingSha256"] = mappingHash;
        var input = MappingExecutionEvidence.Deserialize(payload.ToJsonString());
        var text = fixture["package"]!.ToJsonString();
        var sha = MappingExecutionInput.Sha256(Encoding.UTF8.GetBytes(text));
        var changedVersion = text.Replace("\"plan_schema_version\":\"1.1\"", "\"plan_schema_version\":\"9.0\"", StringComparison.Ordinal);
        Assert.Null(await packages.WriteAsync(release, input, changedVersion, MappingExecutionInput.Sha256(Encoding.UTF8.GetBytes(changedVersion)), default));
        var changedSource = text.Replace("source_00000000000040008000000000000002_2", "source_00000000000040008000000000000001_2", StringComparison.Ordinal);
        Assert.NotEqual(text, changedSource);
        Assert.Null(await packages.WriteAsync(release, input, changedSource, MappingExecutionInput.Sha256(Encoding.UTF8.GetBytes(changedSource)), default));
        Assert.Null(await packages.WriteAsync(release, input with { Silver = input.Silver with { SilverDeltaVersion = 9 } }, text, sha, default));
        Assert.Equal(0, storage.Writes);
        Assert.NotNull(await packages.WriteAsync(release, input, text, sha, default));
    }

    [Fact]
    public void GoldAuthorizationBindsTheDispatchClaimAndCandidateRunIndependently()
    {
        var row = new MappingExecutionRelease
        {
            DispatchId = Guid.NewGuid(), ClaimId = Guid.NewGuid(),
            GoldDispatchId = Guid.NewGuid(), GoldClaimId = Guid.NewGuid(), GoldMappingRunId = Guid.NewGuid(),
        };
        Assert.True(Maps.Api.Endpoints.MappingExecutionEndpoints.GoldClaimMatches(
            row, row.GoldDispatchId.Value, row.GoldClaimId.Value, row.GoldMappingRunId.Value));
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.GoldClaimMatches(
            row, row.DispatchId.Value, row.ClaimId.Value, row.GoldMappingRunId.Value));
        Assert.False(Maps.Api.Endpoints.MappingExecutionEndpoints.GoldClaimMatches(
            row, row.GoldDispatchId.Value, row.GoldClaimId.Value, Guid.NewGuid()));
    }

    [Fact]
    public void GoldDispatchMigrationAddsNullableColumnsForPriorReleases()
    {
        var options = new DbContextOptionsBuilder<MapsDbContext>().UseSqlServer(
            "Server=localhost;Database=MapsMigrationFixture;Integrated Security=true;TrustServerCertificate=true").Options;
        using var db = new MapsDbContext(options);
        var sql = db.GetService<IMigrator>().GenerateScript(
            "20261125230000_AddMappingExecutionRelease", "20261128160000_AddGoldLoadDispatch");
        Assert.Contains("[GoldDispatchId] uniqueidentifier NULL", sql);
        Assert.Contains("[GoldCompletedAt] datetime2 NULL", sql);
        Assert.Contains("[JoinOutputRows] bigint NULL", sql);
        Assert.DoesNotContain("DROP TABLE", sql);
    }

    // 2026-11-27(금) [mapping.mapping_run에서 매핑 실행 ID를 읽게 되어서] 조회 조건(릴리스 ID · 후보 완료 상태 · 최신순) 테스트 추가
    [Fact]
    public void Gold_mapping_run_lookup_uses_release_id_candidate_status_and_latest_run()
    {
        var sql = FabricGoldMappingRunResolver.Sql;
        Assert.Contains("FROM mapping.mapping_run", sql);
        Assert.Contains("mapping_release_id = @release", sql);
        Assert.Contains("'CANDIDATE_READY'", sql);
        Assert.Contains("'CANDIDATE_READY_WITH_QUARANTINE'", sql);
        Assert.Contains("ORDER BY finished_at DESC", sql);
        Assert.DoesNotContain("idempotency_key", sql.Replace("idempotency_key는", ""));
    }
}
