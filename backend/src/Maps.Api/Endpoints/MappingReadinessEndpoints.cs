using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public static class MappingReadinessEndpoints
{
    internal const string Unknown = "unknown";
    internal const string Incomplete = "incomplete";
    internal const string Complete = "complete";
    internal record Check(string State, string Reason);
    internal record Readiness(Guid BatchId, Check Standardization, Check Dq)
    {
        [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
        public string? MappingBlocker { get; init; }
        public bool CanEnter => Standardization.State == Complete && Dq.State == Complete && MappingBlocker is null;
    }

    public static void MapMappingReadiness(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/batches/{batchId:guid}/ai-mapping-readiness", ReadAsync)
            .RequireAuthorization(Policies.AdminOrViewer);
        app.MapGet("/api/batches/{batchId:guid}/mapping/delivery-readiness", ReadDeliveryAsync)
            .RequireAuthorization(Policies.AdminOnly).ExcludeFromDescription();
        app.MapPost("/api/batches/{batchId:guid}/mapping/ask", MappingReviewEndpoints.AskAsync)
            .RequireAuthorization(Policies.AdminOnly).ExcludeFromDescription();
        app.MapPost("/api/batches/{batchId:guid}/mapping/start", MappingStartEndpoints.StartAsync)
            .RequireAuthorization(Policies.AdminOnly).ExcludeFromDescription();
    }

    static async Task<IResult> ReadAsync(Guid batchId, MapsDbContext db, IFabricGateway fabric,
        IBronzeReader bronze, IMetaReader meta, ISilverLoadReader silver, ITargetDocumentReader targets,
        ISourceSchemaReader schemas, MappingReviewEvidenceReader evidence, HttpResponse response, CancellationToken ct,
        string? targetVersion = null)
    {
        response.Headers.CacheControl = "no-store";
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(x => x.Id == batchId, ct);
        if (batch is null || batch.RejectedAt is not null || batch.FinishedAt is not null) return Results.NotFound();

        // The existing standardization field represents the confirmed Target for API compatibility.
        var standardization = new Check(Incomplete, "target_not_confirmed");
        Check? selectedDq = null;
        string[]? selectedFiles = null;
        string? mappingBlocker = null;
        try
        {
            var active = targetVersion is null ? await TargetEndpoints.ActiveAsync(db, batchId, ct)
                : await db.Decisions.AsNoTracking().SingleOrDefaultAsync(d => d.BatchId == batchId &&
                    d.Stage == TargetEndpoints.StageTarget && d.Action == TargetEndpoints.Confirm &&
                    d.RevertedByDecisionId == null && d.Target == targetVersion, ct);
            if (active is not null)
            {
                var target = await ConfirmedTargetReader.ReadAsync(batch, active, targets, ct);
                standardization = target is not null ? new(Complete, "target_confirmed") : new(Unknown, "target_document_unverified");
                if (target is not null && TargetDesignSelectionStore.IsSelectionDecision(active.Id))
                {
                    var design = await TargetDesignSelectionStore.ReadDesignAsync(batch, active, target, targets, ct);
                    if (design?.Policy?.Sources is { Length: 1 } single) selectedFiles = [single[0].FileId];
                    if (TargetSourceBinding.IsIndependentMapping(design))
                        selectedFiles = design!.Policy!.Sources!.Select(source => source.FileId).ToArray();
                    if (design?.Policy?.DesignColumnSources is not null)
                    {
                        mappingBlocker = "multi_source_review_panel";
                        selectedDq = await MultiSourceMapping.ReadPinsAsync(batch, design.Policy, schemas, evidence, ct) is not null
                            ? new(Complete, "silver_evidence_verified") : new(Incomplete, "dq_evidence_unavailable");
                    }
                }
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException && !ct.IsCancellationRequested)
        {
            standardization = new(Unknown, "target_document_unverified");
        }
        return Results.Ok(new Readiness(batchId, standardization,
            selectedDq ?? await CheckDqAsync(batch, db, fabric, bronze, meta, silver, ct, selectedFiles, allowProgressFallback: true)) { MappingBlocker = mappingBlocker });
    }

    // Shared read-only readiness check. This does not grant operational approval authority.
    internal static async Task<Check> CheckDqAsync(Batch batch, MapsDbContext db, IFabricGateway fabric,
        IBronzeReader bronze, IMetaReader meta, ISilverLoadReader silver, CancellationToken ct, string[]? selectedFiles = null, bool allowProgressFallback = false)
    {
        var batchId = batch.Id;
        if (batch.ReviewedAt is null || string.IsNullOrEmpty(batch.ProfilingRunId))
            return new(Incomplete, "dq_not_started");

        try
        {
            var run = await fabric.GetProfilingRunAsync(batch.ProfilingRunId, ct);
            if (run is null) return new(Unknown, "dq_run_unavailable");
            if (run.Status?.ToLowerInvariant() is "running" or "queued" or "failed" or "cancelled")
                return new(Incomplete, "dq_not_completed");
            if (!string.Equals(run.Status, "succeeded", StringComparison.OrdinalIgnoreCase) || run.StartedAt is null || run.EndedAt is null)
                return new(Unknown, "dq_run_unavailable");

            // Read the sources directly. The Results view can refresh SQL metadata and caches by batch.
            var sources = await bronze.GetTablesAsync(batchId, ct);
            if (selectedFiles is not null)
            {
                sources = sources?.Where(source => selectedFiles.Contains(source.FileId, StringComparer.Ordinal)).ToArray();
                if (sources?.Count != selectedFiles.Length) return new(Unknown, "dq_evidence_unavailable");
            }
            var runs = await meta.GetRunsAsync(batchId, ct);
            var silverRows = await silver.GetAsync(batchId, ct);
            var decisions = await db.Decisions.AsNoTracking()
                .Where(row => row.BatchId == batchId && row.Stage == "DQ 리뷰" &&
                    row.Action != "되돌림" && row.RevertedByDecisionId == null).ToListAsync(ct);
            var check = EvaluateDq(run, sources, runs is null ? null : new MetaResults([], runs, []), decisions, silverRows, batchId);
            // Entry only: a completed current Silver job can cover temporarily invisible SQL history.
            // Never substitute job status for pinned review evidence or execution authorization.
            if (allowProgressFallback && sources is not null && runs is not null &&
                (check.Reason is "silver_history_unavailable" or "dq_source_revision_unverified"))
                check = await CheckEntrySilverProgressAsync(batchId, sources, runs, decisions, silverRows, fabric, check, ct);
            var sameRun = await db.Batches.AsNoTracking().AnyAsync(row => row.Id == batchId &&
                row.ProfilingRunId == batch.ProfilingRunId && row.FabricRunId == batch.FabricRunId &&
                row.FinishedAt == null && row.RejectedAt == null, ct);
            return sameRun ? check : new(Unknown, "batch_revision_changed");
        }
        catch (Exception) when (!ct.IsCancellationRequested)
        {
            return new(Unknown, "dq_lookup_failed");
        }
    }

    static async Task<Check> CheckEntrySilverProgressAsync(Guid batchId, IReadOnlyList<BronzeTableInfo> sources,
        IReadOnlyList<DqRunRow> runs, IReadOnlyList<Decision> decisions, IReadOnlyList<SilverLoadRow>? rows,
        IFabricGateway fabric, Check unavailable, CancellationToken ct)
    {
        // EvaluateDq already verified the current profiling interval, DQ and approval for every source.
        // Check each file independently: an absent row must not hide an invalid row for a sibling file.
        var completedRuns = new Dictionary<string, bool>(StringComparer.Ordinal);
        foreach (var source in sources)
        {
            if (source.FileId is not { } id) return unavailable;
            var dq = runs.Where(row => row.FileId == id).OrderByDescending(row => row.StartedAt)
                .ThenByDescending(row => row.AttemptNo).FirstOrDefault();
            if (dq?.CompletedAt is not { } completedAt) return unavailable;
            if (rows is not null)
            {
                var strict = SilverEvidence.Evaluate(batchId, [id], rows,
                    new Dictionary<string, string> { [id] = dq.DqRunId });
                if (strict.State == Complete) continue;
                if (strict.Reason != "silver_history_unavailable") return strict;
            }
            var approval = decisions.Where(row => row.Target == id && row.At >= completedAt &&
                (SilverLoad.IsApprove(row.Action) || row.Action == "\uBC18\uB824"))
                .OrderByDescending(row => row.At).Take(2).ToArray();
            if (approval.Length == 0 || !SilverLoad.IsApprove(approval[0].Action) ||
                (approval.Length > 1 && approval[0].At == approval[1].At)) return unavailable;
            var starts = decisions.Where(row => row.Target == id && row.Action == SilverLoad.StartAction)
                .OrderByDescending(row => row.At).Take(2).ToArray();
            if (starts.Length == 0 || starts[0].At < approval[0].At ||
                (starts.Length > 1 && starts[0].At == starts[1].At) ||
                string.IsNullOrWhiteSpace(starts[0].Note)) return unavailable;
            var runId = starts[0].Note!;
            if (!completedRuns.TryGetValue(runId, out var succeeded))
            {
                var run = await fabric.GetSilverRunAsync(runId, ct);
                succeeded = string.Equals(run?.Status, "succeeded", StringComparison.OrdinalIgnoreCase);
                completedRuns[runId] = succeeded;
            }
            if (!succeeded) return unavailable;
        }
        return sources.Count > 0 ? new(Complete, "silver_progress_completed") : unavailable;
    }

    static async Task<IResult> ReadDeliveryAsync(Guid batchId, MapsDbContext db, IFabricGateway fabric,
        IBronzeReader bronze, IMetaReader meta, ISilverLoadReader silver, ISourceSchemaReader schemas,
        ITargetDocumentReader targets, IMappingResultReader results, IMappingAuthority authority,
        MappingReviewEvidenceReader evidence, IConfiguration settings, HttpResponse response, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId &&
            b.FinishedAt == null && b.RejectedAt == null, ct);
        if (batch is null) return Results.NotFound();
        Check targetCheck = new(Incomplete, "target_not_confirmed");
        Check sourceCheck = new(Unknown, "target_required");
        Check resultCheck = new(Unknown, "source_required");
        Check? dq = null;
        Check? multiApproval = null;
        try
        {
            var active = await TargetEndpoints.ActiveAsync(db, batchId, ct);
            var target = active is null ? null : await ConfirmedTargetReader.ReadAsync(batch, active, targets, ct);
            if (active is not null && target is null) targetCheck = new(Unknown, "target_document_unverified");
            if (active is not null && target is not null)
            {
                var design = await TargetDesignSelectionStore.ReadDesignAsync(batch, active, target, targets, ct);
                targetCheck = design is not null && design.Tables.All(t => t.PrimaryKeyColumnId is not null && t.Columns is not null)
                    ? new(Complete, "physical_target_verified") : new(Incomplete, "physical_target_metadata_required");
                var bindings = design?.Policy?.Sources;
                sourceCheck = new(Incomplete, "target_source_binding_required");
                if (bindings is { Length: > 1 })
                {
                    var pins = await MultiSourceMapping.ReadPinsAsync(batch, design!.Policy!, schemas, evidence, ct);
                    dq = pins is not null ? new(Complete, "silver_evidence_verified") : new(Incomplete, "dq_evidence_unavailable");
                    sourceCheck = design.Policy?.Join is not null && pins is not null
                        ? new(Complete, "multi_source_pins_verified") : new(Incomplete, "multi_source_join_or_silver_required");
                    var approved = pins is not null && design.Policy?.Mapping?.EvidenceDigest == MultiSourceMapping.Digest(pins);
                    resultCheck = approved ? new(Complete, "multi_source_mapping_verified") : new(Incomplete, "multi_source_mapping_review_required");
                    multiApproval = approved && settings.GetValue<bool>("MappingExecution:MultiSourceEnabled")
                        ? new(Complete, "multi_source_mapping_review_approved") : new(Incomplete, "multi_source_delivery_not_ready");
                }
                if (bindings is { Length: 1 })
                {
                    var resolved = await TargetSourceBinding.ResolveAsync(batchId,
                        bindings.Select(b => new TargetSourceReference(b.FileId, b.SchemaRevision)).ToArray(),
                        db, bronze, schemas, ct);
                    dq = await CheckDqAsync(batch, db, fabric, bronze, meta, silver, ct, [bindings[0].FileId]);
                    sourceCheck = resolved is { Length: 1 } && resolved[0] == bindings[0]
                        ? new(Complete, "current_source_binding_verified")
                        : new(Incomplete, "target_source_binding_unverified");
                    if (sourceCheck.State == Complete)
                    {
                        var others = TargetEndpoints.OtherConfirmedRevisions(db, batchId, target.Version);
                        var record = await db.MappingResultRecords.AsNoTracking().Where(r => r.BatchId == batchId && !others.Contains(r.TargetVersion))
                            .OrderByDescending(r => r.Sequence).FirstOrDefaultAsync(ct);
                        resultCheck = new(Incomplete, "registered_web_result_required");
                        if (record is not null && record.ObjectKey.StartsWith(MappingResultRegistrar.KeyPrefix, StringComparison.Ordinal) &&
                            record.TargetVersion == target.Version && record.TargetFingerprint == target.DocumentFingerprint &&
                            record.StructureFingerprint == target.StructureFingerprint)
                        {
                            using var verified = await WebResultVerifier.VerifyAsync(batch, active, record, results, targets, schemas, ct);
                            resultCheck = new(Incomplete, "registered_result_unverified");
                            if (verified.Failure == ResultFailure.None)
                            {
                                var envelope = verified.Envelope;
                                var source = envelope.GetProperty("source");
                                var kind = envelope.GetProperty("kind").GetString();
                                var bound = envelope.GetProperty("target_binding").EnumerateArray().Select(row =>
                                    (row.GetProperty("table_id").GetString()!, row.GetProperty("column_id").GetString()!)).ToArray();
                                var expected = target.Columns.Select(c => (c.TableId, c.ColumnId)).ToHashSet();
                                resultCheck = source.GetProperty("file_id").GetString() == bindings[0].FileId &&
                                    source.GetProperty("revision").GetString() == bindings[0].SchemaRevision &&
                                    (kind == MappingResultRegistrar.RuleKind || kind == MappingResultRegistrar.AiKind) &&
                                    bound.Length == expected.Count && expected.SetEquals(bound)
                                    ? new(Complete, "registered_result_verified")
                                    : new(Incomplete, "registered_result_coverage_mismatch");
                            }
                        }
                    }
                }
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Never expose storage keys, raw documents, or exception details to this endpoint.
            targetCheck = new(Unknown, "delivery_evidence_lookup_failed");
            sourceCheck = new(Unknown, "delivery_evidence_lookup_failed");
            resultCheck = new(Unknown, "delivery_evidence_lookup_failed");
        }
        var approval = multiApproval ?? new Check(Incomplete, "operational_approval_not_connected");
        try
        {
            if (multiApproval is null && (await authority.CheckAsync(batchId, ct)).Allowed)
                approval = new(Complete, "mapping_authority_allowed");
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            approval = new(Unknown, "mapping_authority_lookup_failed");
        }
        // These observations are not a pinned DQ/approval snapshot and cannot authorize execution.
        return Results.Ok(new { batchId, target = targetCheck, source = sourceCheck, result = resultCheck,
            dq = dq ?? await CheckDqAsync(batch, db, fabric, bronze, meta, silver, ct), approval, executionAllowed = false });
    }

    internal static Check EvaluateDq(FabricRunInfo run, IReadOnlyList<BronzeTableInfo>? sources,
        MetaResults? results, IReadOnlyList<Decision> decisions,
        // 2026-11-23(월) [Silver 반영 근거를 데이터 팀 이력으로 확인하려고] Silver 적재 이력과 배치 ID 인자 추가 (없으면 이전처럼 판본 미확인)
        IReadOnlyList<SilverLoadRow>? silverRows = null, Guid? batchId = null)
    {
        if (sources is not { Count: > 0 } || results is null || run.StartedAt is null || run.EndedAt is null)
            return new(Unknown, "dq_evidence_unavailable");
        var ids = sources.Select(source => source.FileId).ToArray();
        if (ids.Any(string.IsNullOrWhiteSpace) || ids.Distinct().Count() != ids.Length)
            return new(Unknown, "dq_evidence_unavailable");

        var latestDqRunIds = new Dictionary<string, string>();
        foreach (var id in ids)
        {
            var latest = results.Runs.Where(row => row.FileId == id)
                .OrderByDescending(row => row.StartedAt).ThenByDescending(row => row.AttemptNo).FirstOrDefault();
            if (latest is null || latest.StartedAt is null || latest.StartedAt < run.StartedAt || latest.StartedAt > run.EndedAt)
                return new(Unknown, "dq_run_revision_unverified");
            if (latest.RunStatus?.ToLowerInvariant() is "failed" or "cancelled" || !string.IsNullOrEmpty(latest.ErrorCode) ||
                !string.IsNullOrEmpty(latest.FailedStage) || latest.CompletedAt is null)
                return new(Incomplete, "dq_not_completed");
            if (!string.Equals(latest.RunStatus, "SUCCEEDED", StringComparison.OrdinalIgnoreCase) || latest.CompletedAt < latest.StartedAt || latest.CompletedAt > run.EndedAt)
                return new(Unknown, "dq_run_revision_unverified");
            // 2026-11-23(월) [승인과 반영을 나눈 뒤에는 "Silver 반영" 결정이 새로 생기지 않아서] 승인(이전 방식 포함) 또는 반려 중 가장 최근 결정으로 판단하도록 수정
            var decision = decisions.Where(row => row.Target == id && row.At >= latest.CompletedAt &&
                    (SilverLoad.IsApprove(row.Action) || row.Action == "반려"))
                .OrderByDescending(row => row.At).FirstOrDefault();
            if (decision is null || !SilverLoad.IsApprove(decision.Action))
                return new(Incomplete, "dq_review_not_completed");
            latestDqRunIds[id!] = latest.DqRunId;
        }
        // Timestamps and file IDs alone do not attest a schema or content fingerprint.
        if (silverRows is null || batchId is null) return new(Unknown, "dq_source_revision_unverified");
        return SilverEvidence.Evaluate(batchId.Value, ids.Select(x => x!).ToArray(), silverRows, latestDqRunIds);
    }
}
