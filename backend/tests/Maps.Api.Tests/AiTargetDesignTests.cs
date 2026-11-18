using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Maps.Api.Integrations;

namespace Maps.Api.Tests;

public sealed class AiTargetDesignTests : IDisposable
{
    readonly string root = Path.Combine(Path.GetTempPath(), "maps-target-test-" + Guid.NewGuid().ToString("N"));
    readonly AiWorkflowState source = AiWorkflowReadinessTests.State();
    LocalAiTargetDesignStore Store() => new(root);
    AiTargetDesignService Service() => new(new AiWorkflowReadinessTests.Provider { State = source }, Store());
    AiSaveTargetRequest Request(string id = "save-1", string? revision = null, string target = "target-a") => new(
        id, revision, AiWorkflowChecks.SourceFingerprint(source), target, "T_" + target.Replace('-', '_').ToUpperInvariant(),
        [new("channel", "CHNL_CD", "VARCHAR(10)", "Channel", "Synthetic channel definition")], "Synthetic Target");

    public void Dispose()
    {
        var full = Path.GetFullPath(root);
        Assert.StartsWith(Path.GetFullPath(Path.GetTempPath()), full);
        Assert.StartsWith("maps-target-test-", Path.GetFileName(full));
        if (Directory.Exists(full)) Directory.Delete(full, recursive: true);
    }

    [Fact] public async Task Saved_design_survives_new_store_and_service_instances()
    {
        var saved = await Service().SaveAsync(source.BatchId, source.CompanyId, Request(), default);
        var read = await Service().ReadAsync(source.BatchId, source.CompanyId, default);
        Assert.Equal(saved.Revision, read.Revision);
        Assert.Equal("Synthetic Target", read.Targets[0].LogicalName);
        Assert.Equal("VARCHAR(10)", read.Targets[0].Columns[0].PhysicalType);
        Assert.Null(read.CompletedTargetSetFingerprint);
        Assert.False(read.ApprovalEligible);
        Assert.False(read.ExecutionAllowed);
    }

    [Fact] public async Task Exact_retry_reuses_immutable_snapshot()
    {
        var first = await Service().SaveAsync(source.BatchId, source.CompanyId, Request(), default);
        var retry = await Service().SaveAsync(source.BatchId, source.CompanyId, Request(), default);
        Assert.True(retry.Reused);
        Assert.Equal(first.Revision, retry.Revision);
        Assert.Single(Directory.GetFiles(root, "*.json", SearchOption.AllDirectories));
    }

    [Fact] public async Task Stale_revision_or_reused_request_with_changed_content_cannot_overwrite()
    {
        var service = Service();
        var first = await service.SaveAsync(source.BatchId, source.CompanyId, Request(), default);
        await Assert.ThrowsAsync<AiDesignConflictException>(() => service.SaveAsync(source.BatchId,
            source.CompanyId, Request("save-2"), default));
        await Assert.ThrowsAsync<AiDesignConflictException>(() => service.SaveAsync(source.BatchId,
            source.CompanyId, Request() with { PhysicalName = "OTHER" }, default));
        Assert.Equal(first.Revision, (await service.ReadAsync(source.BatchId, source.CompanyId, default)).Revision);
    }

    [Fact] public async Task Concurrent_new_writers_have_only_one_winner()
    {
        async Task<bool> Try(string id)
        {
            try { await Service().SaveAsync(source.BatchId, source.CompanyId, Request(id), default); return true; }
            catch (AiDesignConflictException) { return false; }
        }
        var results = await Task.WhenAll(Try("first"), Try("second"));
        Assert.Equal(1, results.Count(value => value));
        Assert.Single(Directory.GetFiles(root, "*.json", SearchOption.AllDirectories));
    }

    [Fact] public async Task Completion_is_separate_from_save_and_edits_invalidate_it()
    {
        var service = Service();
        var saved = await service.SaveAsync(source.BatchId, source.CompanyId, Request(), default);
        var readiness = new AiWorkflowReadinessService(new AiWorkflowReadinessTests.Provider { State = source }, Store());
        Assert.False((await readiness.ReadAsync(source.BatchId, source.CompanyId, null, default)).MappingChecksSatisfied);
        var completed = await service.CompleteAsync(source.BatchId, source.CompanyId,
            new("complete-1", saved.Revision, saved.SourceSetFingerprint!, saved.TargetSetFingerprint!), default);
        Assert.True((await readiness.ReadAsync(source.BatchId, source.CompanyId, "target-a", default)).MappingChecksSatisfied);
        var edited = await service.SaveAsync(source.BatchId, source.CompanyId, Request("edit-1", completed.Revision), default);
        Assert.Null(edited.CompletedTargetSetFingerprint);
        Assert.False((await readiness.ReadAsync(source.BatchId, source.CompanyId, null, default)).MappingChecksSatisfied);
        Assert.Equal(3, Directory.GetFiles(root, "*.json", SearchOption.AllDirectories).Length);
    }

    [Fact] public async Task Adding_another_target_preserves_the_first_and_invalidates_completion()
    {
        var service = Service();
        var first = await service.SaveAsync(source.BatchId, source.CompanyId, Request(), default);
        var complete = await service.CompleteAsync(source.BatchId, source.CompanyId,
            new("complete", first.Revision, first.SourceSetFingerprint!, first.TargetSetFingerprint!), default);
        var second = await service.SaveAsync(source.BatchId, source.CompanyId,
            Request("save-b", complete.Revision, "target-b"), default);
        Assert.Equal(2, second.Targets.Length);
        Assert.Null(second.CompletedTargetSetFingerprint);
    }

    [Fact] public async Task Incomplete_bronze_delivery_and_changed_source_block_saving()
    {
        var partial = source with { ObservedSchemas = source.ObservedSchemas[..9] };
        var service = new AiTargetDesignService(new AiWorkflowReadinessTests.Provider { State = partial }, Store());
        await Assert.ThrowsAsync<AiDesignConflictException>(() => service.SaveAsync(source.BatchId, source.CompanyId, Request(), default));
        await Assert.ThrowsAsync<AiDesignConflictException>(() => Service().SaveAsync(source.BatchId, source.CompanyId,
            Request() with { SourceSetFingerprint = new string('0', 64) }, default));
        Assert.False(Directory.Exists(root));
    }

    [Fact] public async Task Unconfigured_source_provider_never_writes_a_design()
    {
        var service = new AiTargetDesignService(new UnconfiguredAiWorkflowStateProvider(), Store());
        await Assert.ThrowsAsync<AiDesignNotConfiguredException>(() => service.SaveAsync(source.BatchId, source.CompanyId, Request(), default));
        Assert.False(Directory.Exists(root));
    }

    [Fact] public async Task Invalid_columns_and_duplicate_target_names_are_rejected()
    {
        var service = Service();
        await Assert.ThrowsAsync<AiPreviewInvalidException>(() => service.SaveAsync(source.BatchId, source.CompanyId,
            Request() with { Columns = [new("bad", "BAD", "VARCHAR(0)")] }, default));
        var first = await service.SaveAsync(source.BatchId, source.CompanyId, Request(), default);
        await Assert.ThrowsAsync<AiPreviewInvalidException>(() => service.SaveAsync(source.BatchId, source.CompanyId,
            Request("save-b", first.Revision, "target-b") with { PhysicalName = first.Targets[0].PhysicalName }, default));
    }

    [Fact] public async Task Company_scope_and_corrupted_history_fail_closed()
    {
        await Service().SaveAsync(source.BatchId, source.CompanyId, Request(), default);
        Assert.Null(await Store().ReadAsync(source.BatchId, Guid.NewGuid(), default));
        var file = Assert.Single(Directory.GetFiles(root, "*.json", SearchOption.AllDirectories));
        await File.WriteAllTextAsync(file, "{}");
        await Assert.ThrowsAsync<AiPreviewInvalidException>(() => Store().ReadAsync(source.BatchId, source.CompanyId, default));
    }

    [Fact] public async Task Admin_can_save_once_and_viewer_can_reload_the_design()
    {
        await using var factory = new AiReviewEndpointTests.Factory();
        factory.Designs = Store();
        factory.Workflow.State = source with { BatchId = factory.Binding.BatchId, CompanyId = factory.Binding.CompanyId };
        await factory.SeedAsync();
        var url = $"/api/batches/{factory.Binding.BatchId}/ai-target-designs";
        var response = await factory.Client("admin").PostAsJsonAsync(url, Request());
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl!.NoStore);
        Assert.NotNull(response.Headers.ETag);
        var read = await factory.Client("viewer").GetFromJsonAsync<AiTargetDesignResponse>(url);
        Assert.Single(read!.Targets);
        Assert.Equal("Synthetic Target", read.Targets[0].LogicalName);
    }

    [Theory]
    [InlineData("viewer")]
    [InlineData("requester")]
    public async Task Non_admin_roles_cannot_save_or_finalize(string role)
    {
        await using var factory = new AiReviewEndpointTests.Factory();
        var url = $"/api/batches/{factory.Binding.BatchId}/ai-target-designs";
        Assert.Equal(HttpStatusCode.Forbidden, (await factory.Client(role).PostAsJsonAsync(url, Request())).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await factory.Client(role).PostAsJsonAsync(url + "/complete",
            new AiCompleteTargetsRequest("complete", null, new string('a', 64), new string('a', 64)))).StatusCode);
    }

    [Fact] public async Task Pinned_file_provider_supports_offline_end_to_end_design_testing()
    {
        Directory.CreateDirectory(root);
        var path = Path.Combine(root, "synthetic-workflow.json");
        var json = JsonSerializer.Serialize(source, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        await File.WriteAllTextAsync(path, json);
        using var document = JsonDocument.Parse(json);
        var provider = new PinnedLocalAiWorkflowStateProvider(path, AiPreviewValidator.Digest(document.RootElement));
        var service = new AiTargetDesignService(provider, Store());
        var saved = await service.SaveAsync(source.BatchId, source.CompanyId, Request(), default);
        Assert.Single(saved.Targets);
        Assert.Null(await provider.ReadAsync(Guid.NewGuid(), source.CompanyId, default));
        await File.WriteAllTextAsync(path, json.Replace("manifest-v1", "manifest-v2"));
        await Assert.ThrowsAsync<AiPreviewInvalidException>(() => provider.ReadAsync(source.BatchId, source.CompanyId, default));
    }
}
