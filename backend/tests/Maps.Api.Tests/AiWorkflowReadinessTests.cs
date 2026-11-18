using System.Net;
using System.Text.Json;
using Maps.Api.Integrations;

namespace Maps.Api.Tests;

public class AiWorkflowReadinessTests
{
    public static AiWorkflowState State()
    {
        var expected = Enumerable.Range(1, 10).Select(i => new AiExpectedSchema(
            "source-" + i, "schema-" + i, new string('a', 64))).ToArray();
        var state = new AiWorkflowState(Guid.NewGuid(), Guid.NewGuid(), "batch-1", "manifest-v1",
            expected, expected.Select(s => new AiObservedSchema(s.SourceId, s.SchemaId,
                s.SnapshotFingerprint, "batch-1", "complete")).ToArray(),
            "passed", null, [], null);
        var source = AiWorkflowChecks.SourceFingerprint(state);
        state = state with { DqSourceSetFingerprint = source, Targets = [
            new("counsel", "design-v1", "T_COUNSEL", "saved", source,
                [new("channel", "CHNL_CD", "VARCHAR(10)")]),
            new("complaint", "design-v1", "T_COMPLAINT", "saved", source,
                [new("amount", "AMOUNT", "DECIMAL(18,2)")]),
        ] };
        return state with { CompletedTargetSetFingerprint = AiWorkflowChecks.TargetFingerprint(state) };
    }

    public sealed class Provider : IAiWorkflowStateProvider
    {
        public AiWorkflowState? State { get; set; }
        public int Calls { get; private set; }
        public Task<AiWorkflowState?> ReadAsync(Guid batchId, Guid companyId, CancellationToken ct)
        {
            Calls++;
            return Task.FromResult(State);
        }
    }

    [Fact] public void Complete_sources_and_all_saved_targets_satisfy_checks_without_granting_execution()
    {
        var result = AiWorkflowChecks.Evaluate(State(), "counsel");
        Assert.Equal(10, result.CompletedSchemaCount);
        Assert.True(result.StandardizationChecksSatisfied);
        Assert.True(result.MappingChecksSatisfied);
        Assert.Equal(2, result.Targets.Length);
        Assert.False(result.RemoteStateVerified);
        Assert.False(result.ExecutionAllowed);
    }

    [Fact] public void Nine_of_ten_schemas_cannot_enable_standardization()
    {
        var state = State();
        state = state with { ObservedSchemas = state.ObservedSchemas[..9] };
        var result = AiWorkflowChecks.Evaluate(state);
        Assert.Equal(9, result.CompletedSchemaCount);
        Assert.False(result.StandardizationChecksSatisfied);
        Assert.False(result.MappingChecksSatisfied);
    }

    [Theory]
    [InlineData("pending")]
    [InlineData("failed")]
    public void Incomplete_delivery_status_blocks_the_batch(string status)
    {
        var state = State();
        state.ObservedSchemas[0] = state.ObservedSchemas[0] with { Status = status };
        Assert.False(AiWorkflowChecks.Evaluate(state).StandardizationChecksSatisfied);
    }

    [Fact] public void Empty_or_unexpected_schema_sets_are_not_complete()
    {
        var state = State();
        Assert.False(AiWorkflowChecks.Evaluate(state with { ExpectedSchemas = [], ObservedSchemas = [] }).StandardizationChecksSatisfied);
        state = State();
        state = state with { ObservedSchemas = [..state.ObservedSchemas,
            new("outside", "outside", new string('a', 64), "batch-1", "complete")] };
        Assert.False(AiWorkflowChecks.Evaluate(state).StandardizationChecksSatisfied);
    }

    [Theory]
    [InlineData("batch")]
    [InlineData("schema")]
    [InlineData("nullable-fingerprint")]
    public void Matching_counts_do_not_override_changed_scope_or_snapshot(string change)
    {
        var state = State();
        var first = state.ObservedSchemas[0];
        state.ObservedSchemas[0] = change switch {
            "batch" => first with { SourceBatchId = "other" },
            "schema" => first with { SchemaId = "other" },
            _ => first with { SnapshotFingerprint = new string('b', 64) },
        };
        Assert.False(AiWorkflowChecks.Evaluate(state).StandardizationChecksSatisfied);
    }

    [Fact] public void Duplicate_source_receipts_are_rejected()
    {
        var state = State();
        state.ObservedSchemas[1] = state.ObservedSchemas[0];
        Assert.Throws<AiPreviewInvalidException>(() => AiWorkflowChecks.Evaluate(state));
        state = State();
        state.ExpectedSchemas[1] = state.ExpectedSchemas[0];
        Assert.Throws<AiPreviewInvalidException>(() => AiWorkflowChecks.Evaluate(state));
    }

    [Fact] public void Dq_is_not_a_standardization_dependency_but_is_a_mapping_dependency()
    {
        var state = State() with { DqStatus = "pending" };
        var result = AiWorkflowChecks.Evaluate(state);
        Assert.True(result.StandardizationChecksSatisfied);
        Assert.False(result.MappingChecksSatisfied);
        Assert.False(AiWorkflowChecks.Evaluate(State() with {
            DqSourceSetFingerprint = new string('b', 64) }).MappingChecksSatisfied);
    }

    [Fact] public void A_single_saved_target_cannot_complete_an_unsaved_target_batch()
    {
        var state = State();
        state.Targets[1] = state.Targets[1] with { Status = "draft" };
        var result = AiWorkflowChecks.Evaluate(state, "counsel");
        Assert.False(result.TargetDesignChecksSatisfied);
        Assert.False(result.MappingChecksSatisfied);
    }

    [Fact] public void Adding_or_editing_a_target_invalidates_prior_batch_completion()
    {
        var state = State();
        var changed = state with { Targets = [..state.Targets, state.Targets[0] with {
            TargetId = "extra", PhysicalName = "T_EXTRA" }] };
        Assert.False(AiWorkflowChecks.Evaluate(changed).MappingChecksSatisfied);
        state.Targets[0] = state.Targets[0] with { Version = "design-v2" };
        Assert.False(AiWorkflowChecks.Evaluate(state).MappingChecksSatisfied);
    }

    [Theory]
    [InlineData("VARCHAR(0)")]
    [InlineData("VARCHAR(10);DROP TABLE T")]
    [InlineData("DECIMAL(10,20)")]
    [InlineData("DECIMAL(39,0)")]
    [InlineData("UNKNOWN")]
    public void Invalid_target_types_block_mapping_even_with_a_current_completion_marker(string physicalType)
    {
        var state = State();
        state.Targets[0].Columns[0] = state.Targets[0].Columns[0] with { PhysicalType = physicalType };
        state = state with { CompletedTargetSetFingerprint = AiWorkflowChecks.TargetFingerprint(state) };
        Assert.False(AiWorkflowChecks.Evaluate(state).MappingChecksSatisfied);
    }

    [Fact] public async Task Provider_scope_cannot_cross_web_batches_or_companies()
    {
        var state = State();
        var service = new AiWorkflowReadinessService(new Provider { State = state });
        await Assert.ThrowsAsync<AiPreviewInvalidException>(() => service.ReadAsync(
            Guid.NewGuid(), state.CompanyId, null, default));
        await Assert.ThrowsAsync<AiPreviewInvalidException>(() => service.ReadAsync(
            state.BatchId, Guid.NewGuid(), null, default));
    }

    [Fact] public void Unknown_target_selection_cannot_fall_back_to_another_target()
    {
        Assert.Throws<AiWorkflowTargetMissingException>(() => AiWorkflowChecks.Evaluate(State(), "not-a-target"));
    }

    [Fact] public void Changed_source_manifest_invalidates_dq_and_target_completion()
    {
        var state = State() with { SchemaManifestVersion = "manifest-v2" };
        var result = AiWorkflowChecks.Evaluate(state);
        Assert.True(result.StandardizationChecksSatisfied);
        Assert.False(result.DqChecksSatisfied);
        Assert.False(result.TargetDesignChecksSatisfied);
    }

    [Theory]
    [InlineData("VARCHAR(10)", true)]
    [InlineData("DECIMAL(18,2)", true)]
    [InlineData("DECIMAL(2,18)", false)]
    [InlineData("VARCHAR(0)", false)]
    [InlineData("VARCHAR(10);DROP TABLE X", false)]
    public void Target_type_parameters_are_validated_without_executing_ddl(string type, bool valid)
    {
        var state = State();
        state.Targets[0].Columns[0] = state.Targets[0].Columns[0] with { PhysicalType = type };
        state = state with { CompletedTargetSetFingerprint = AiWorkflowChecks.TargetFingerprint(state) };
        Assert.Equal(valid, AiWorkflowChecks.Evaluate(state).MappingChecksSatisfied);
    }

    [Fact] public void Target_selection_must_refer_to_a_declared_target()
    {
        Assert.Throws<AiWorkflowTargetMissingException>(() => AiWorkflowChecks.Evaluate(State(), "outside"));
    }

    [Fact] public async Task Default_provider_remains_unconfigured_and_cross_company_state_is_rejected()
    {
        var state = State();
        var service = new AiWorkflowReadinessService(new UnconfiguredAiWorkflowStateProvider());
        Assert.Equal("unconfigured", (await service.ReadAsync(state.BatchId, state.CompanyId, null, default)).Mode);
        service = new(new Provider { State = state });
        await Assert.ThrowsAsync<AiPreviewInvalidException>(() => service.ReadAsync(state.BatchId, Guid.NewGuid(), null, default));
    }

    [Fact] public async Task Workflow_endpoint_is_read_only_and_returns_target_specific_checks()
    {
        await using var factory = new AiReviewEndpointTests.Factory();
        await factory.SeedAsync();
        factory.Workflow.State = State() with { BatchId = factory.Binding.BatchId, CompanyId = factory.Binding.CompanyId };
        var response = await factory.Client("viewer").GetAsync($"/api/batches/{factory.Binding.BatchId}/ai-workflow-readiness?targetId=complaint");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl!.NoStore);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("complaint", doc.RootElement.GetProperty("selectedTargetId").GetString());
        Assert.True(doc.RootElement.GetProperty("mappingChecksSatisfied").GetBoolean());
        Assert.False(doc.RootElement.GetProperty("executionAllowed").GetBoolean());
        Assert.Equal(0, factory.Reader.Calls);
    }

    [Fact] public async Task Workflow_endpoint_defaults_to_unconfigured_without_invented_counts()
    {
        await using var factory = new AiReviewEndpointTests.Factory();
        await factory.SeedAsync();
        var text = await factory.Client("admin").GetStringAsync($"/api/batches/{factory.Binding.BatchId}/ai-workflow-readiness");
        using var doc = JsonDocument.Parse(text);
        Assert.Equal("unconfigured", doc.RootElement.GetProperty("mode").GetString());
        Assert.False(doc.RootElement.GetProperty("standardizationChecksSatisfied").GetBoolean());
    }

    [Theory]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    [InlineData("requester", HttpStatusCode.Forbidden)]
    public async Task Workflow_endpoint_retains_existing_role_authorization(string? role, HttpStatusCode expected)
    {
        await using var factory = new AiReviewEndpointTests.Factory();
        var response = await factory.Client(role).GetAsync($"/api/batches/{factory.Binding.BatchId}/ai-workflow-readiness");
        Assert.Equal(expected, response.StatusCode);
        Assert.Equal(0, factory.Workflow.Calls);
    }

    [Fact] public async Task Invalid_target_query_is_rejected_before_provider_access()
    {
        await using var factory = new AiReviewEndpointTests.Factory();
        await factory.SeedAsync();
        var response = await factory.Client("admin").GetAsync($"/api/batches/{factory.Binding.BatchId}/ai-workflow-readiness?targetId=..%2Foutside");
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(0, factory.Workflow.Calls);
    }
}
