// 2026-11-28(Sat) [JOIN changes require fresh downstream approvals] persist them with a new target revision.
using System.Data;
using System.Security.Claims;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Maps.Api.Endpoints;

public static partial class TargetEndpoints
{
    public sealed record SaveSourceJoinBody(Guid RequestId, string ExpectedRevision, SourceJoinPlan Join);

    sealed record JoinDesign(Decision Decision, TargetStructure Structure, bool CustomerProvided,
        TargetDesignSelectionStore.StoredDesign Design, Stage12TargetPolicy Policy);
    sealed record JoinSource(string FileId, string DisplayName, IReadOnlyList<SourceColumnView> Columns);

    static async Task<JoinDesign?> LoadJoinDesignAsync(MapsDbContext db, Batch batch, string revision,
        ITargetDocumentReader targets, CancellationToken ct)
    {
        var decisions = await db.Decisions.AsNoTracking().Where(d => d.BatchId == batch.Id &&
            d.Stage == StageTarget && d.Action == Confirm && d.Target == revision && d.RevertedByDecisionId == null)
            .Take(2).ToListAsync(ct);
        if (decisions.Count != 1) return null;
        var decision = decisions[0];
        var target = await ConfirmedTargetReader.ReadAsync(batch, decision, targets, ct);
        if (target?.Structure is not { } structure || target.CustomerProvided is not { } customerProvided)
            return null;
        var design = await TargetDesignSelectionStore.ReadDesignAsync(batch, decision, target, targets, ct);
        return design?.Policy is { Sources: { Length: >= 2 }, DesignColumnSources: not null } policy
            ? new(decision, structure, customerProvided, design, policy) : null;
    }

    static async Task<Dictionary<string, JoinSource>?> LoadJoinSourcesAsync(MapsDbContext db, Guid batchId,
        Stage12SourceBinding[] bindings, ISourceSchemaReader schemas, CancellationToken ct)
    {
        var ids = bindings.Select(source => Guid.Parse(source.FileId)).ToArray();
        var files = await db.BatchFiles.AsNoTracking().Where(file => file.BatchId == batchId && ids.Contains(file.Id))
            .ToDictionaryAsync(file => file.Id.ToString(), ct);
        var sources = new Dictionary<string, JoinSource>(StringComparer.Ordinal);
        foreach (var binding in bindings)
        {
            if (!files.TryGetValue(binding.FileId, out var file)) return null;
            var schema = await BronzeSourceEndpoints.CurrentViewAsync(batchId, binding.FileId, schemas, ct);
            if (schema?.State != SourceSchemaEvaluator.Ready || schema.Revision != binding.SchemaRevision)
                return null;
            var label = string.IsNullOrWhiteSpace(file.OriginalName) ? file.Name : file.OriginalName;
            sources.Add(binding.FileId, new(binding.FileId, label, schema.Columns));
        }
        return sources;
    }

    static async Task<IResult> ReadSourceJoinAsync(Guid batchId, string revision, MapsDbContext db,
        ITargetDocumentReader targets, ISourceSchemaReader schemas, HttpResponse response, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        if (!Id(revision)) return Bad("타겟 판본을 확인해 주세요.");
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId &&
            b.FinishedAt == null && b.RejectedAt == null, ct);
        if (batch is null) return Results.NotFound();
        try
        {
            var design = await LoadJoinDesignAsync(db, batch, revision, targets, ct);
            if (design is null) return Conflict("TARGET_JOIN_UNAVAILABLE", "통합 타겟 판본을 다시 확인해 주세요.");
            var sources = await LoadJoinSourcesAsync(db, batchId, design.Policy.Sources!, schemas, ct);
            if (sources is null) return Conflict("TARGET_SOURCE_UNVERIFIED", "현재 배치의 원본 스키마를 확인해 주세요.");
            return Results.Ok(new { batchId, revision, sources = sources.Values, join = design.Policy.Join });
        }
        catch (TargetStoreException)
        {
            return Conflict("TARGET_DOCUMENT_UNVERIFIED", "저장된 타겟 문서를 확인할 수 없어요.");
        }
    }

    static async Task<IResult> SaveSourceJoinAsync(Guid batchId, SaveSourceJoinBody body, MapsDbContext db,
        ITargetStore store, ITargetDocumentReader targets, ISourceSchemaReader schemas, ClaimsPrincipal user,
        HttpResponse response, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        if (body.RequestId == Guid.Empty || !Id(body.ExpectedRevision) || body.Join is null)
            return Bad("JOIN 설정 요청을 확인해 주세요.");
        if (!store.SupportsDesignSelection)
            return Results.Json(new { code = "TARGET_DESIGN_METADATA_NOT_READY" }, statusCode: 503);
        var revision = RevisionFor(batchId, $"join:{body.ExpectedRevision}:{body.RequestId:D}");
        return await db.Database.CreateExecutionStrategy().ExecuteAsync<IResult>(async () =>
        {
            db.ChangeTracker.Clear();
            await using var transaction = db.Database.IsRelational()
                ? await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct) : null;
            var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId &&
                b.FinishedAt == null && b.RejectedAt == null, ct);
            if (batch is null) return Results.NotFound();
            try
            {
                var design = await LoadJoinDesignAsync(db, batch, body.ExpectedRevision, targets, ct);
                if (design is null) return Conflict("TARGET_JOIN_UNAVAILABLE", "통합 타겟 판본을 다시 확인해 주세요.");
                if (!body.Join.IsValid(design.Policy.Sources!))
                    return Conflict("TARGET_JOIN_INVALID", "선택한 모든 원본의 JOIN 조건을 확인해 주세요.");

                var structure = design.Structure with { Version = revision };
                var fingerprint = TargetFingerprint.Compute(structure);
                var save = new TargetSaveRequest(new(batch.CompanyId.ToString("D"), batchId.ToString("D")), revision,
                    design.CustomerProvided, structure, fingerprint, Guid.Empty, design.Design.Tables,
                    design.Policy with { Join = body.Join });
                save = save with { DecisionId = TargetDesignSelectionStore.DecisionId(save) };
                var prior = await db.Decisions.AsNoTracking().FirstOrDefaultAsync(d => d.BatchId == batchId &&
                    d.Stage == StageTarget && d.Action == Confirm && d.Target == revision, ct);
                if (prior is not null)
                    return prior.Id == save.DecisionId && prior.RevertedByDecisionId is null
                        ? ConfirmedResponse(revision, fingerprint, save.DecisionId)
                        : Conflict("TARGET_REQUEST_CONFLICT", "같은 요청에 저장한 JOIN 관계가 달라요.");
                if (await HasLockedExecutionAsync(db, batchId, ct))
                    return Conflict("TARGET_SELECTION_EXECUTION_LOCKED", "진행 중이거나 승인된 실행 상태를 먼저 확인해 주세요.");

                var sources = await LoadJoinSourcesAsync(db, batchId, design.Policy.Sources!, schemas, ct);
                if (sources is null)
                    return Conflict("TARGET_SOURCE_UNVERIFIED", "현재 배치의 원본 스키마를 확인해 주세요.");
                var baseColumns = sources[body.Join.BaseFileId].Columns;
                foreach (var edge in body.Join.Edges)
                {
                    var left = JoinColumn(baseColumns, edge.BaseKey);
                    var right = JoinColumn(sources[edge.ReferenceFileId].Columns, edge.ReferenceKey);
                    if (left is null || right is null ||
                        !string.Equals(left.SourceDataType, right.SourceDataType, StringComparison.OrdinalIgnoreCase))
                        return Conflict("TARGET_JOIN_KEY_MISMATCH", "JOIN 키의 이름, 위치와 자료형을 다시 확인해 주세요.");
                }
                if (!await store.SaveConfirmedAsync(save, ct))
                    return Results.Json(new { code = "TARGET_STORE_NOT_CONFIGURED" }, statusCode: 503);
                var active = await ActiveAsync(db, batchId, ct);
                var actor = user.Identity?.Name ?? "";
                db.Decisions.Add(new Decision { Id = save.DecisionId, BatchId = batchId, Stage = StageTarget,
                    Action = Confirm, Target = revision, Actor = actor, Note = fingerprint });
                if (active is not null)
                    db.Decisions.Add(Selection(batchId, active.Id == design.Decision.Id ? revision : active.Target, actor));
                await db.SaveChangesAsync(ct);
                if (transaction is not null) await transaction.CommitAsync(ct);
                return ConfirmedResponse(revision, fingerprint, save.DecisionId);
            }
            catch (TargetStoreException)
            {
                return Results.Json(new { code = "TARGET_STORE_FAILED" }, statusCode: 503);
            }
        });
    }

    static SourceColumnView? JoinColumn(IReadOnlyList<SourceColumnView> columns, SourceJoinKey key) =>
        columns.SingleOrDefault(column => column.Position == key.Position && column.Name == key.Name);
}
