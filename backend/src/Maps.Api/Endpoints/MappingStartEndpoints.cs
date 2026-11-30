using Maps.Api.Data;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Maps.Api.Endpoints;

public static class MappingStartEndpoints
{
    static IResult Blocked(string code) => Results.Conflict(new { code });

    // Entry prepares a rule result. Explicit recommendation requests may add Azure AI candidates.
    // Neither path approves mappings or executes Fabric/Gold.
    public static async Task<IResult> StartAsync(Guid batchId, MapsDbContext db, IFabricGateway fabric,
        IBronzeReader bronze, IMetaReader meta, ISilverLoadReader silver, ISourceSchemaReader schemas,
        ITargetDocumentReader targets, IMappingAuthority authority, MappingReviewEvidenceReader evidence,
        HttpContext context, ILogger<Program> log, IMetaSqlEndpointRefresher refresher, IMemoryCache cache, CancellationToken ct, bool? recommend = null,
        string? expectedTargetVersion = null, Guid? fileId = null)
    {
        context.Response.Headers.CacheControl = "no-store";
        try
        {
            var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId &&
                b.FinishedAt == null && b.RejectedAt == null, ct);
            if (batch is null) return Results.NotFound();
            var active = await TargetEndpoints.ActiveAsync(db, batchId, ct);
            if (active is null) return Blocked("MAPPING_START_TARGET_NOT_CONFIRMED");
            if (expectedTargetVersion is not null && active.Target != expectedTargetVersion)
                return Blocked("MAPPING_START_TARGET_CHANGED");
            var target = await ConfirmedTargetReader.ReadAsync(batch, active, targets, ct);
            if (target is null) return Blocked("MAPPING_START_TARGET_UNVERIFIED");
            var design = await TargetDesignSelectionStore.ReadDesignAsync(batch, active, target, targets, ct);
            if (design?.Policy?.DesignColumnSources is not null)
                return Blocked("MULTI_SOURCE_MAPPING_NOT_CONNECTED");
            var entryProgressFallback = false;
            if (fileId is null)
            {
                var selectedFiles = design?.Policy?.Sources is { Length: 1 } single ? new[] { single[0].FileId } : null;
                var dq = await MappingReadinessEndpoints.CheckDqAsync(batch, db, fabric, bronze, meta, silver, ct, selectedFiles, allowProgressFallback: true);
                if (dq.State != MappingReadinessEndpoints.Complete) return Blocked("MAPPING_START_DQ_SILVER_REQUIRED");
                entryProgressFallback = dq.Reason == "silver_progress_completed";
            }
            else if (expectedTargetVersion is null)
                return Blocked("MAPPING_START_FILE_REQUIRES_RULE_REVIEW");

            // Reuse the current authorized result without changing its revision or decisions.
            var current = await authority.CheckAsync(batchId, fileId, ct);
            if (current.Allowed && current.Binding is not null && current.Scope is not null &&
                (recommend != true || current.Scope.RecommendationKind == MappingResultRegistrar.AiKind))
                return Results.NoContent();

            if (design is not null && design.Tables.Any(t => t.PrimaryKeyColumnId is null || t.Columns is null))
                return Blocked("MAPPING_START_PHYSICAL_TARGET_REQUIRED");
            if (TargetSourceBinding.SelectForMapping(design, fileId) is not { } source)
                return Blocked("MAPPING_START_SOURCE_BINDING_REQUIRED");
            var resolved = await TargetSourceBinding.ResolveAsync(batchId,
                [new TargetSourceReference(source.FileId, source.SchemaRevision)], db, bronze, schemas, ct);
            if (resolved is not { Length: 1 } || resolved[0] != source)
                return Blocked("MAPPING_START_SOURCE_CHANGED");
            var view = await BronzeSourceEndpoints.CurrentViewAsync(batchId, source.FileId, schemas, ct);
            if (view is null || view.State != SourceSchemaEvaluator.Ready || view.Revision != source.SchemaRevision)
                return Blocked("MAPPING_START_SOURCE_CHANGED");
            var pin = await evidence.ReadAsync(batch, source.FileId, view, ct);
            if (pin is null && entryProgressFallback)
            {
                // Recover the real SQL evidence, without manufacturing a snapshot or relaxing authority.
                var refreshKey = $"mapping-entry-silver-refresh:{batchId}";
                if (!cache.TryGetValue(refreshKey, out _))
                {
                    cache.Set(refreshKey, true, TimeSpan.FromSeconds(30));
                    await refresher.RefreshAsync(ct);
                    pin = await evidence.ReadAsync(batch, source.FileId, view, ct);
                }
            }
            if (pin is null) return Blocked("MAPPING_START_DQ_SILVER_UNVERIFIED");

            // Do not replace the active review result while a prior decision remains in the ledger.
            var siblingFileId = fileId is null ? null : design?.Policy?.Sources?.SingleOrDefault(s => s.FileId != source.FileId)?.FileId;
            if ((fileId is null || recommend == true) &&
                await TargetEndpoints.HasCurrentMappingDecisionsAsync(db, batchId, target.Version, ct, siblingFileId))
                return Blocked("MAPPING_START_EXISTING_DECISIONS");
            var confirmation = await TargetEndpoints.ActiveAsync(db, batchId, ct);
            if (confirmation is null || confirmation.Id != active.Id ||
                confirmation.Target != active.Target || confirmation.Note != active.Note)
                return Blocked("MAPPING_START_TARGET_CHANGED");

            MappingColumnContext[]? contexts = recommend == true ? await MappingCustomerContext.ReadAsync(context,
                [new(source.FileId, source.SchemaRevision, view.Columns.Select(c => c.Name).ToArray())], ct) : [];
            if (contexts is null) return Results.BadRequest(new { code = "MAPPING_CONTEXT_INVALID" });
            var result = await MappingResultRegistrar.RegisterConfirmedAsync(context.RequestServices,
                batch, target, source, view, pin, context.User.Identity?.Name ?? "", ct,
                recommend == true ? context : null, fileId, siblingFileId, contexts);
            if (result.State != "registered" || result.Record is null)
            {
                if (result.Reason == "AZURE_OPENAI_UNAVAILABLE")
                    return Results.Json(new { code = result.Reason }, statusCode: 503);
                if (result.Reason is "MAPPING_AI_SCOPE_LIMIT" or "MAPPING_AI_SCOPE_CHANGED")
                    return Blocked(result.Reason);
                return Blocked(result.Reason == "store_not_configured"
                    ? "MAPPING_START_RESULT_STORE_UNAVAILABLE" : "MAPPING_START_RESULT_REGISTRATION_FAILED");
            }

            var verified = await authority.CheckAsync(batchId, fileId, ct);
            return verified.Allowed && verified.Binding is not null && verified.Scope is not null
                ? Results.NoContent() : Blocked("MAPPING_START_RESULT_UNVERIFIED");
        }
        catch (Exception ex) when (ex is not OperationCanceledException && !ct.IsCancellationRequested)
        {
            log.LogWarning("Mapping start preparation failed: {FailureType}", ex.GetType().Name);
            return Results.Json(new { code = "MAPPING_START_LOOKUP_FAILED" }, statusCode: 503);
        }
    }
}
