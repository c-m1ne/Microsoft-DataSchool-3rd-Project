using System.Data;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Maps.Api.Endpoints;

public static partial class TargetEndpoints
{
    static void MapCustomerTargetInventory(IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/companies/{companyId:guid}/target-tables").WithTags("Target");
        group.MapGet("", ListCustomerTargetTablesAsync).RequireAuthorization(Policies.AdminOrViewer);
        group.MapDelete("{batchId:guid}/{tableId}", DeleteCustomerTargetTableAsync).RequireAuthorization(Policies.AdminOnly);
    }

    sealed record InventorySource(string FileId, string Name);
    sealed record InventoryRow(Guid BatchId, string RunId, string TableId, string Name,
        string Revision, DateTime ConfirmedAt, int ColumnCount, string Status,
        InventorySource[] SourceFiles, string SourceScope, bool CanDelete, string? DeleteBlocker, bool IsActive, string MappingMode);

    static async Task<string?> InventoryDeleteBlockerAsync(MapsDbContext db, Batch batch, string revision, CancellationToken ct)
    {
        if (batch.RejectedAt is not null || batch.FinishedAt is not null) return "batch_closed";
        if (await db.MappingResultRecords.AsNoTracking().AnyAsync(r => r.BatchId == batch.Id && r.TargetVersion == revision, ct) ||
            await db.MappingApprovals.AsNoTracking().AnyAsync(a => a.BatchId == batch.Id && a.TargetVersion == revision, ct) ||
            (await ActiveMappingDecisionIdsAsync(db, batch.Id, revision, ct)).Count > 0) return "mapping_started";
        // A release can have been captured or dispatched independently of the current browser.
        if (await db.MappingExecutionReleases.AsNoTracking().AnyAsync(r => r.BatchId == batch.Id, ct))
            return "execution_release_exists";
        return null;
    }

    static async Task<IResult> ListCustomerTargetTablesAsync(Guid companyId, MapsDbContext db,
        ITargetDocumentReader targets, ITargetStore store, HttpResponse response, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        if (companyId == Guid.Empty) return Bad("회원사를 확인해 주세요.");
        var batches = await db.Batches.AsNoTracking().Where(b => b.CompanyId == companyId)
            .OrderByDescending(b => b.CreatedAt).ToListAsync(ct);
        var rows = new List<InventoryRow>();
        var unavailableBatchCount = 0;
        foreach (var batch in batches)
        {
            var decisions = await db.Decisions.AsNoTracking().Where(d => d.BatchId == batch.Id &&
                d.Stage == StageTarget && d.Action == Confirm && d.RevertedByDecisionId == null).ToListAsync(ct);
            if (decisions.Count == 0) continue;
            var selected = await ActiveAsync(db, batch.Id, ct);
            var unavailable = false;
            foreach (var active in decisions.OrderByDescending(d => d.At))
            {
                try
                {
                    var target = await ConfirmedTargetReader.ReadAsync(batch, active, targets, ct);
                    if (target?.Structure is not { } structure || structure.Version != active.Target ||
                        target.CustomerProvided is null || structure.Tables.Count == 0)
                    { unavailable = true; continue; }
                    var design = await TargetDesignSelectionStore.ReadDesignAsync(batch, active, target, targets, ct);
                    var policy = design?.Policy;
                    var mappingMode = policy?.DesignColumnSources is not null ? "join" :
                        TargetSourceBinding.IsIndependentMapping(design) ? "independent" :
                        policy?.Sources is { Length: > 1 } ? "unsupported" : "single";
                    var files = await db.BatchFiles.AsNoTracking().Where(f => f.BatchId == batch.Id).ToListAsync(ct);
                    var sourceNames = files.ToDictionary(f => f.Id.ToString("D"),
                        f => string.IsNullOrWhiteSpace(f.OriginalName) ? f.Name : f.OriginalName, StringComparer.Ordinal);
                    string? blocker;
                    try { blocker = await InventoryDeleteBlockerAsync(db, batch, active.Target, ct); }
                    catch (System.Data.Common.DbException) { blocker = "execution_check_unavailable"; }
                    if (decisions.Count > 1 && blocker is null) blocker = "multiple_target_revisions";
                    if (blocker is null && structure.Tables.Count > 1 && !store.SupportsDesignSelection)
                        blocker = "store_unavailable";
                    var status = batch.RejectedAt is not null ? "rejected" :
                        batch.FinishedAt is not null ? "completed" : "confirmed";
                    foreach (var table in structure.Tables)
                    {
                        var exact = policy?.TableSources?.Where(link => link.TargetTableId == table.TableId).ToArray();
                        var ids = exact is { Length: > 0 } ? exact.Select(link => link.FileId).ToArray() :
                            (policy?.Sources ?? []).Select(s => s.FileId).ToArray();
                        var linked = ids.Where(sourceNames.ContainsKey)
                            .Select(id => new InventorySource(id, sourceNames[id])).ToArray();
                        // Legacy documents may attest batch-wide provenance only.
                        var sourceScope = ids.Length == 0 || linked.Length != ids.Length ? "unknown" :
                            exact is { Length: > 0 } || structure.Tables.Count == 1 ? "table" : "batch";
                        rows.Add(new(batch.Id, batch.RunId, table.TableId, table.Name, active.Target, active.At,
                            table.Columns.Count, status, linked, sourceScope, blocker is null, blocker, selected?.Id == active.Id, mappingMode));
                    }
                }
                catch (Exception ex) when (ex is ResultStoreException or TargetStoreException or
                    InvalidOperationException or System.Text.Json.JsonException or ArgumentException)
                {
                    unavailable = true;
                }
            }
            if (unavailable) unavailableBatchCount++;
        }
        return Results.Ok(new { companyId, tables = rows, unavailableBatchCount });
    }

    // A registered mapping can already be consumed by review or delivery. Do not invalidate it implicitly.
    // The serializable SQL transaction protects the active revision and mapping inventory during replacement.
    static async Task<IResult> DeleteCustomerTargetTableAsync(Guid companyId, Guid batchId, string tableId,
        string expectedRevision, MapsDbContext db, ITargetStore store, ITargetDocumentReader targets,
        ClaimsPrincipal user, HttpResponse response, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        if (companyId == Guid.Empty || !Id(tableId) || !Id(expectedRevision))
            return Bad("회원사·타겟·판본을 확인해 주세요.");
        try
        {
            return await db.Database.CreateExecutionStrategy().ExecuteAsync<IResult>(async () =>
            {
                db.ChangeTracker.Clear();
                await using var transaction = db.Database.IsRelational()
                    ? await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct) : null;
                var batch = await db.Batches.SingleOrDefaultAsync(b => b.Id == batchId && b.CompanyId == companyId, ct);
                if (batch is null) return Results.NotFound();
                var decisions = await db.Decisions.Where(d => d.BatchId == batchId && d.Stage == StageTarget &&
                    d.Action == Confirm && d.RevertedByDecisionId == null).ToListAsync(ct);
                if (decisions.Count != 1 || decisions[0].Target != expectedRevision)
                    return Conflict("TARGET_SCOPE_CHANGED", "타겟 판본이 변경됐어요. 목록을 다시 확인해 주세요.");
                var active = decisions[0];
                if (await InventoryDeleteBlockerAsync(db, batch, active.Target, ct) is { } blocked)
                    return Conflict(blocked == "batch_closed" ? "TARGET_BATCH_CLOSED" :
                        blocked == "execution_release_exists" ? "TARGET_EXECUTION_RELEASE_EXISTS" : "TARGET_MAPPING_STARTED",
                        "종료되었거나 매핑 또는 실행 이력이 있는 타겟은 삭제할 수 없어요.");
                var target = await ConfirmedTargetReader.ReadAsync(batch, active, targets, ct);
                if (target?.Structure is not { } structure || structure.Version != active.Target ||
                    target.CustomerProvided is not { } customerProvided)
                    return Conflict("TARGET_DOCUMENT_UNVERIFIED", "확정 타겟의 저장 판본을 확인할 수 없어요.");
                if (structure.Tables.Count(t => t.TableId == tableId) != 1) return Results.NotFound();
                var remaining = structure.Tables.Where(t => t.TableId != tableId).ToArray();
                var design = await TargetDesignSelectionStore.ReadDesignAsync(batch, active, target, targets, ct);
                TargetSaveRequest? save = null;
                if (remaining.Length > 0)
                {
                    var selections = design?.Tables.Where(t => t.TableId != tableId).ToArray();
                    var policy = design?.Policy;
                    if (policy is not null)
                    {
                        var links = policy.TableSources?.Where(link => link.TargetTableId != tableId).ToArray();
                        var constants = policy.Constants?.Where(rule => rule.TargetTableId != tableId).ToArray();
                        var sources = policy.Sources;
                        // Prune Source bindings only with exact table provenance; preserve legacy scope.
                        if (links is not null && sources is not null)
                        {
                            var required = links.Select(link => link.FileId).ToHashSet(StringComparer.Ordinal);
                            foreach (var source in sources)
                                if ((constants ?? []).Any(rule => rule.SystemId == source.SystemId && rule.TableId == source.TableId))
                                    required.Add(source.FileId);
                            sources = sources.Where(source => required.Contains(source.FileId)).ToArray();
                        }
                        policy = policy with { TableOrder = policy.TableOrder?.Where(id => id != tableId).ToArray(),
                            Constants = constants, Sources = sources, TableSources = links };
                    }
                    if (policy is null && selections is not null &&
                        !selections.Any(s => s.PrimaryKeyColumnId is not null || s.Columns is not null || s.KeyPolicy is not null))
                        selections = null;
                    var revision = RevisionFor(batchId, $"remove:{active.Target}:{tableId}");
                    var next = new TargetStructure(revision, remaining);
                    // A deterministic ID makes an interrupted immutable write retryable.
                    var identity = SHA256.HashData(Encoding.UTF8.GetBytes($"target-remove:{batchId:D}:{revision}"))[..16];
                    identity[7] = (byte)((identity[7] & 0x0f) | 0x40);
                    identity[8] = (byte)((identity[8] & 0x3f) | 0x80);
                    save = new TargetSaveRequest(new TargetScope(companyId.ToString("D"), batchId.ToString("D")),
                        revision, customerProvided, next, TargetFingerprint.Compute(next), new Guid(identity), selections, policy);
                    if (selections is not null) save = save with { DecisionId = TargetDesignSelectionStore.DecisionId(save) };
                    if (!await store.SaveConfirmedAsync(save, ct))
                        return Results.Json(new { code = "TARGET_STORE_NOT_CONFIGURED" }, statusCode: 503);
                }
                var actor = user.Identity?.Name ?? "";
                var undo = new Decision { BatchId = batchId, Stage = StageTarget, Action = DecisionEndpoints.Undo,
                    Target = active.Target, Actor = actor, Note = "Target table removed: " + tableId };
                db.Decisions.Add(undo);
                active.RevertedByDecisionId = undo.Id;
                if (save is not null)
                    db.Decisions.Add(new Decision { Id = save.DecisionId, BatchId = batchId, Stage = StageTarget,
                        Action = Confirm, Target = save.Revision, Actor = actor, Note = save.StructureFingerprint });
                // No physical data, immutable object, release or prior decision is deleted.
                await db.SaveChangesAsync(ct);
                if (transaction is not null) await transaction.CommitAsync(ct);
                return Results.NoContent();
            });
        }
        catch (Exception ex) when (ex is ResultStoreException or TargetStoreException or
            System.Text.Json.JsonException or ArgumentException or System.Data.Common.DbException)
        {
            return Results.Json(new { code = "TARGET_STORE_FAILED" }, statusCode: 503);
        }
        catch (DbUpdateException)
        {
            return Conflict("TARGET_SCOPE_CHANGED", "타겟 또는 매핑 상태가 변경됐어요. 다시 확인해 주세요.");
        }
    }
}
