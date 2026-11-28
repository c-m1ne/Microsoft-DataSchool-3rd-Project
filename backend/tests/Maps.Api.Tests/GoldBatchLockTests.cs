using Maps.Api.Domain;
using Maps.Api.Endpoints;
using Maps.Api.Data;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;
using Xunit;
using static Maps.Api.Endpoints.MappingExecutionEndpoints;

namespace Maps.Api.Tests;

public sealed class GoldBatchLockTests
{
    static readonly DateTime Now = new(2026, 11, 28, 0, 0, 0, DateTimeKind.Utc);

    static MappingExecutionRelease Candidate(string mappingStatus = "CANDIDATE_READY")
    {
        var batch = Guid.NewGuid();
        return new MappingExecutionRelease
        {
            Id = Guid.NewGuid(), BatchId = batch, CustomerId = Guid.NewGuid(), FileId = Guid.NewGuid(),
            InputDigest = new string('a', 64), InputJson = "{}", Version = Guid.NewGuid(),
            ApprovedAt = Now.AddMinutes(-5), ApprovedBy = Guid.NewGuid(),
            ActivatedAt = Now.AddMinutes(-4), ActivatedBy = Guid.NewGuid(), ActiveBatchId = batch,
            DispatchId = Guid.NewGuid(), ClaimId = Guid.NewGuid(), CompletedAt = Now.AddMinutes(-2),
            ExecutionStatus = mappingStatus, GoldMappingRunId = Guid.NewGuid(),
            GoldDispatchId = Guid.NewGuid(), GoldClaimId = Guid.NewGuid(), GoldStatus = "RUNNING",
        };
    }

    static GoldCompletion Completion(MappingExecutionRelease row, string status, string? code = null) =>
        new(row.GoldDispatchId!.Value, row.GoldClaimId!.Value, row.GoldMappingRunId!.Value, status, code);

    [Theory]
    [InlineData("CANDIDATE_READY", "GOLD_LOADED")]
    [InlineData("CANDIDATE_READY", "NOTHING_TO_LOAD")]
    [InlineData("CANDIDATE_READY_WITH_QUARANTINE", "GOLD_LOADED")]
    [InlineData("CANDIDATE_READY_WITH_QUARANTINE", "NOTHING_TO_LOAD")]
    public void Verified_gold_completion_releases_only_the_lock_and_preserves_history(string mappingStatus, string goldStatus)
    {
        var row = Candidate(mappingStatus);
        var identity = (row.Id, row.BatchId, row.FileId, row.ApprovedAt, row.ApprovedBy,
            row.ActivatedAt, row.ActivatedBy, row.DispatchId, row.ClaimId, row.CompletedAt,
            row.GoldMappingRunId, row.GoldDispatchId, row.GoldClaimId, row.RevokedAt);
        Assert.Equal(GoldCompletionTransition.Changed, ApplyGoldCompletion(row, Completion(row, goldStatus), Now));
        Assert.Null(row.ActiveBatchId);
        Assert.Equal(goldStatus, row.GoldStatus);
        Assert.Equal(Now, row.GoldCompletedAt);
        Assert.Null(row.GoldCode);
        Assert.Equal(mappingStatus, row.ExecutionStatus);
        Assert.Equal(identity, (row.Id, row.BatchId, row.FileId, row.ApprovedAt, row.ApprovedBy,
            row.ActivatedAt, row.ActivatedBy, row.DispatchId, row.ClaimId, row.CompletedAt,
            row.GoldMappingRunId, row.GoldDispatchId, row.GoldClaimId, row.RevokedAt));
    }

    [Theory]
    [InlineData("gold_load_unavailable")]
    [InlineData("gold_rollback_pending")]
    [InlineData("rollback_failed")]
    public void Failed_or_unrecovered_gold_retains_the_lock(string code)
    {
        var row = Candidate();
        Assert.Equal(GoldCompletionTransition.Changed, ApplyGoldCompletion(row, Completion(row, "FAILED", code), Now));
        Assert.Equal(row.BatchId, row.ActiveBatchId);
        Assert.Equal("FAILED", row.GoldStatus);
        Assert.Equal(code, row.GoldCode);
        Assert.False(CanReleaseBatchOnRevocation(row));
    }

    [Theory]
    [InlineData("DISPATCH_RESERVED")]
    [InlineData("ROLLBACK_REQUIRED")]
    [InlineData("UNKNOWN")]
    [InlineData(null)]
    public void Unconfirmed_gold_cannot_complete_or_release_the_lock(string? status)
    {
        var row = Candidate();
        row.GoldStatus = status;
        Assert.Equal(GoldCompletionTransition.Invalid, ApplyGoldCompletion(row, Completion(row, "GOLD_LOADED"), Now));
        Assert.Equal(row.BatchId, row.ActiveBatchId);
        Assert.Null(row.GoldCompletedAt);
        Assert.False(CanReleaseBatchOnRevocation(row));
    }

    [Fact]
    public void Wrong_identity_invalid_status_or_success_with_error_cannot_release_lock()
    {
        var row = Candidate();
        var good = Completion(row, "GOLD_LOADED");
        foreach (var result in new[] { good with { DispatchId = Guid.NewGuid() }, good with { ClaimId = Guid.NewGuid() },
            good with { MappingRunId = Guid.NewGuid() }, good with { MappingRunId = Guid.Empty },
            good with { Status = "SUCCEEDED" }, good with { Code = "unexpected_error" }, good with { Status = "FAILED" } })
            Assert.Equal(GoldCompletionTransition.Invalid, ApplyGoldCompletion(row, result, Now));
        Assert.Equal(row.BatchId, row.ActiveBatchId);
        Assert.Equal("RUNNING", row.GoldStatus);
        Assert.Null(row.GoldCompletedAt);
    }

    [Fact]
    public void Completion_without_candidate_or_own_lock_is_rejected()
    {
        var row = Candidate();
        row.CompletedAt = null;
        Assert.Equal(GoldCompletionTransition.Invalid, ApplyGoldCompletion(row, Completion(row, "GOLD_LOADED"), Now));
        row.CompletedAt = Now;
        row.ActiveBatchId = null;
        Assert.Equal(GoldCompletionTransition.Invalid, ApplyGoldCompletion(row, Completion(row, "GOLD_LOADED"), Now));
        row.ActiveBatchId = Guid.NewGuid();
        Assert.Equal(GoldCompletionTransition.Invalid, ApplyGoldCompletion(row, Completion(row, "GOLD_LOADED"), Now));
        Assert.NotNull(row.ActiveBatchId);
        Assert.Null(row.GoldCompletedAt);
    }

    [Fact]
    public void Duplicate_callback_does_not_touch_history_or_next_releases_lock()
    {
        var a = Candidate();
        var result = Completion(a, "GOLD_LOADED");
        Assert.Equal(GoldCompletionTransition.Changed, ApplyGoldCompletion(a, result, Now));
        var b = Candidate();
        b.BatchId = a.BatchId;
        b.ActiveBatchId = a.BatchId;
        Assert.Equal(GoldCompletionTransition.Unchanged, ApplyGoldCompletion(a, result, Now.AddHours(1)));
        Assert.Equal(GoldCompletionTransition.Conflict, ApplyGoldCompletion(a, result with { Status = "NOTHING_TO_LOAD" }, Now));
        Assert.Equal(Now, a.GoldCompletedAt);
        Assert.Null(a.ActiveBatchId);
        Assert.Equal(a.BatchId, b.ActiveBatchId);
    }

    [Fact]
    public void Revocation_preserves_pending_candidate_and_running_mapping_locks()
    {
        var row = Candidate();
        row.GoldDispatchId = null;
        row.GoldClaimId = null;
        row.GoldStatus = null;
        Assert.False(CanReleaseBatchOnRevocation(row));
        row.ExecutionStatus = "RUNNING";
        row.CompletedAt = null;
        Assert.False(CanReleaseBatchOnRevocation(row));
        row.ExecutionStatus = "FAILED";
        row.CompletedAt = Now;
        Assert.False(CanReleaseBatchOnRevocation(row));
        row.DispatchId = null;
        row.ClaimId = null;
        row.ExecutionStatus = null;
        row.CompletedAt = null;
        row.GoldMappingRunId = null;
        Assert.True(CanReleaseBatchOnRevocation(row));
    }

    [Theory]
    [InlineData("SUCCEEDED")]
    [InlineData("COMPLETED_WITH_QUARANTINE")]
    public void Legacy_direct_gold_terminal_revocation_remains_compatible(string status)
    {
        var row = Candidate(status);
        row.GoldDispatchId = null;
        row.GoldClaimId = null;
        row.GoldMappingRunId = null;
        row.GoldStatus = null;
        Assert.True(LegacyGoldCompletedSuccessfully(row));
        Assert.True(CanReleaseBatchOnRevocation(row));
    }

    [Fact]
    public void Revoked_release_can_record_an_already_claimed_success_without_erasing_revocation()
    {
        var row = Candidate();
        row.RevokedAt = Now.AddSeconds(-1);
        row.RevokedBy = Guid.NewGuid();
        var revoked = (row.RevokedAt, row.RevokedBy);
        Assert.Equal(GoldCompletionTransition.Changed, ApplyGoldCompletion(row, Completion(row, "GOLD_LOADED"), Now));
        Assert.Null(row.ActiveBatchId);
        Assert.Equal(revoked, (row.RevokedAt, row.RevokedBy));
    }

    [Fact]
    public async Task Gold_result_and_unlock_persist_together_and_stale_updates_are_rejected()
    {
        var options = new DbContextOptionsBuilder<MapsDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        await using var first = new MapsDbContext(options);
        await using var second = new MapsDbContext(options);
        var a = Candidate();
        first.Add(a);
        await first.SaveChangesAsync();
        var stale = await second.MappingExecutionReleases.SingleAsync();
        var store = new ExecutionReleaseStore(first, null!);
        Assert.Equal(GoldCompletionTransition.Changed, ApplyGoldCompletion(a, Completion(a, "GOLD_LOADED"), Now));
        Assert.True(await store.SaveAsync(a, default));
        var otherStore = new ExecutionReleaseStore(second, null!);
        stale.ActiveBatchId = stale.BatchId;
        stale.GoldStatus = "FAILED";
        Assert.False(await otherStore.SaveAsync(stale, default));
        var saved = await second.MappingExecutionReleases.SingleAsync();
        Assert.Null(saved.ActiveBatchId);
        Assert.Equal("GOLD_LOADED", saved.GoldStatus);
        Assert.Equal(Now, saved.GoldCompletedAt);
        Assert.Equal(a.GoldMappingRunId, saved.GoldMappingRunId);
    }

    [Fact]
    public void Sql_model_retains_filtered_unique_batch_lock()
    {
        var options = new DbContextOptionsBuilder<MapsDbContext>()
            .UseSqlServer("Server=localhost;Database=MapsLockFixture;Integrated Security=true").Options;
        using var db = new MapsDbContext(options);
        var entity = db.Model.FindEntityType(typeof(MappingExecutionRelease))!;
        var index = Assert.Single(entity.GetIndexes().Where(i => i.Properties.Count == 1 && i.Properties[0].Name == nameof(MappingExecutionRelease.ActiveBatchId)));
        Assert.True(index.IsUnique);
        Assert.Equal("[ActiveBatchId] IS NOT NULL", index.GetFilter());
    }
}
