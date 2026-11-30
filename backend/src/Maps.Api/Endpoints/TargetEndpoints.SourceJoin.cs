// 2026-11-28(Sat) [JOIN changes require fresh downstream approvals] persist them with a new target revision.
using System.Data;
using System.Security.Claims;
using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Maps.Api.Endpoints;

public static partial class TargetEndpoints
{
    public sealed record SaveSourceJoinBody(Guid RequestId, string ExpectedRevision, SourceJoinPlan Join,
        MultiSourceMappingRule[]? Mappings = null);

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
        ITargetDocumentReader targets, ISourceSchemaReader schemas, MappingReviewEvidenceReader evidence,
        IConfiguration settings, HttpResponse response, CancellationToken ct)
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
            var pins = design.Policy.Join is null ? null : await MultiSourceMapping.ReadPinsAsync(batch, design.Policy, schemas, evidence, ct);
            var active = await ActiveAsync(db, batchId, ct);
            var table = design.Structure.Tables.Single();
            var selection = design.Design.Tables.Single();
            return Results.Ok(new
            {
                batchId, revision, sources = sources.Values, join = design.Policy.Join,
                provenance = design.Policy.DesignColumnSources, mappings = design.Policy.Mapping?.Rules,
                silverReady = pins is not null,
                mappingCurrent = pins is not null && design.Policy.Mapping?.EvidenceDigest == MultiSourceMapping.Digest(pins),
                isActive = active?.Id == design.Decision.Id,
                executionEnabled = settings.GetValue<bool>("MappingExecution:MultiSourceEnabled"),
                targetColumns = table.Columns.Select(column => new { id = column.ColumnId, column.Name,
                    dataType = selection.Columns?.SingleOrDefault(item => item.ColumnId == column.ColumnId)?.DataType,
                    primaryKey = column.ColumnId == selection.PrimaryKeyColumnId }),
            });
        }
        catch (TargetStoreException)
        {
            return Conflict("TARGET_DOCUMENT_UNVERIFIED", "저장된 타겟 문서를 확인할 수 없어요.");
        }
    }

    // Read-only model candidates; this route never saves JOIN, review, or execution decisions.
    static async Task<IResult> RecommendSourceJoinAsync(Guid batchId, string revision, MapsDbContext db,
        ITargetDocumentReader targets, ISourceSchemaReader schemas, MappingReviewEvidenceReader evidence,
        HttpContext context, CancellationToken ct)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!Id(revision)) return Bad("Invalid target revision.");
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId &&
            b.FinishedAt == null && b.RejectedAt == null, ct);
        if (batch is null) return Results.NotFound();
        try
        {
            var design = await LoadJoinDesignAsync(db, batch, revision, targets, ct);
            if (design is null || design.Policy.Join is null)
                return Conflict("TARGET_JOIN_UNAVAILABLE", "A confirmed JOIN is required.");
            if (design.Policy.Mapping is not null)
                return Conflict("MAPPING_AI_SCOPE_CHANGED", "Existing mapping decisions are preserved.");
            var active = await ActiveAsync(db, batchId, ct);
            if (active?.Id != design.Decision.Id)
                return Conflict("MAPPING_AI_SCOPE_CHANGED", "Select the current target revision first.");
            var sources = await LoadJoinSourcesAsync(db, batchId, design.Policy.Sources!, schemas, ct);
            var pins = await MultiSourceMapping.ReadPinsAsync(batch, design.Policy, schemas, evidence, ct);
            if (sources is null || pins is null)
                return Conflict("TARGET_MULTI_SILVER_REQUIRED", "Current Source and Silver evidence is required.");
            var contexts = await MappingCustomerContext.ReadAsync(context, sources.Values.Select(s =>
                new MappingContextScope(s.FileId, design.Policy.Sources!.Single(binding => binding.FileId == s.FileId).SchemaRevision,
                    s.Columns.Select(c => c.Name).ToArray())).ToArray(), ct);
            if (contexts is null) return Results.BadRequest(new { code = "MAPPING_CONTEXT_INVALID" });
            var fields = sources.Values.OrderBy(s => s.FileId, StringComparer.Ordinal)
                .SelectMany((s, index) => s.Columns.Select(c => new
                {
                    FileId = s.FileId, c.Position,
                    Candidate = MappingCustomerContext.Attach(new MappingAiSource($"source-{index + 1}-{c.Position}",
                        $"source_{index + 1}.{c.Name}", c.SourceDataType ?? "unknown"), s.FileId, c.Name, contexts)
                })).ToArray();
            var selection = design.Design.Tables.Single();
            var targetColumns = design.Structure.Tables.Single().Columns.Select(c => new MappingAiTarget(
                c.ColumnId, c.Name, selection.Columns?.SingleOrDefault(x => x.ColumnId == c.ColumnId)?.DataType ?? "unknown")).ToArray();
            if (fields.Length is < 1 or > 64 || targetColumns.Length is < 1 or > 64)
                return Conflict("MAPPING_AI_SCOPE_LIMIT", "Up to 64 Source and Target columns are supported.");
            if (!AzureOpenAiEvidenceAssistant.IsEnabled(context.RequestServices.GetRequiredService<IConfiguration>()))
                return Results.Json(new { code = "AZURE_OPENAI_UNAVAILABLE" }, statusCode: 503);
            var answers = await AzureOpenAiMappingSuggestionAssistant.GenerateAsync(context,
                fields.Select(f => f.Candidate).ToArray(), targetColumns);
            var latest = await LoadJoinDesignAsync(db, batch, revision, targets, ct);
            var latestActive = await ActiveAsync(db, batchId, ct);
            var latestPins = latest is null ? null : await MultiSourceMapping.ReadPinsAsync(batch, latest.Policy, schemas, evidence, ct);
            if (latest is null || latestActive?.Id != design.Decision.Id || latest.Decision.Id != design.Decision.Id ||
                latest.Policy.Mapping is not null || latestPins is null ||
                MultiSourceMapping.Digest(latestPins) != MultiSourceMapping.Digest(pins) ||
                MultiSourceMapping.Digest(latest.Policy) != MultiSourceMapping.Digest(design.Policy))
                return Conflict("MAPPING_AI_SCOPE_CHANGED", "Current Source or Target revision changed.");
            var suggestions = targetColumns.Select(t =>
            {
                var answer = answers[t.Id];
                var field = fields.SingleOrDefault(f => f.Candidate.Id == answer.SourceId);
                if (field is not null && t.Id == selection.PrimaryKeyColumnId &&
                    design.Policy.Join.Edges.Any(e => e.ReferenceFileId == field.FileId && e.Kind == "LEFT"))
                    return new { targetColumnId = t.Id, fileId = (string?)null, position = (int?)null,
                        reason = "A nullable LEFT JOIN reference cannot populate the target primary key." };
                return new { targetColumnId = t.Id, fileId = field?.FileId, position = (int?)field?.Position, reason = answer.Reason };
            }).ToArray();
            return Results.Ok(new { batchId, revision, modelUsed = true, executionAllowed = false, suggestions });
        }
        catch (AzureEvidenceUnavailableException)
        {
            return Results.Json(new { code = "AZURE_OPENAI_UNAVAILABLE" }, statusCode: 503);
        }
        catch (TargetStoreException)
        {
            return Conflict("TARGET_DOCUMENT_UNVERIFIED", "The target revision could not be verified.");
        }
    }

    static async Task<IResult> SaveSourceJoinAsync(Guid batchId, SaveSourceJoinBody body, MapsDbContext db,
        ITargetStore store, ITargetDocumentReader targets, ISourceSchemaReader schemas, ClaimsPrincipal user,
        MappingReviewEvidenceReader evidence, HttpResponse response, CancellationToken ct)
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
                var policy = design.Policy with { Join = body.Join, Mapping = null };
                if (body.Mappings is { } mappings)
                {
                    if (design.Policy.Join is null || MultiSourceMapping.Digest(design.Policy.Join) != MultiSourceMapping.Digest(body.Join))
                        return Conflict("TARGET_JOIN_INVALID", "저장한 JOIN 판본을 선택해 주세요.");
                    var projection = MultiSourceMapping.Project(design.Structure, design.Design, mappings);
                    if (projection is null || mappings.Any(rule => rule.Source is { } key &&
                        JoinColumn(sources[rule.FileId!].Columns, key) is null))
                        return Conflict("TARGET_MULTI_MAPPING_INVALID", "타겟 매핑과 변환을 다시 확인해 주세요.");
                    var pins = await MultiSourceMapping.ReadPinsAsync(batch, policy, schemas, evidence, ct);
                    if (pins is null)
                        return Conflict("TARGET_MULTI_SILVER_REQUIRED", "선택한 원본의 DQ와 Silver 적재를 확인해 주세요.");
                    policy = policy with { Mapping = new(MultiSourceMapping.Digest(pins), mappings) };
                }

                var structure = design.Structure with { Version = revision };
                var fingerprint = TargetFingerprint.Compute(structure);
                var save = new TargetSaveRequest(new(batch.CompanyId.ToString("D"), batchId.ToString("D")), revision,
                    design.CustomerProvided, structure, fingerprint, Guid.Empty, design.Design.Tables, policy);
                save = save with { DecisionId = TargetDesignSelectionStore.DecisionId(save) };
                var prior = await db.Decisions.AsNoTracking().FirstOrDefaultAsync(d => d.BatchId == batchId &&
                    d.Stage == StageTarget && d.Action == Confirm && d.Target == revision, ct);
                if (prior is not null)
                    return prior.Id == save.DecisionId && prior.RevertedByDecisionId is null
                        ? ConfirmedResponse(revision, fingerprint, save.DecisionId)
                        : Conflict("TARGET_REQUEST_CONFLICT", "같은 요청에 저장한 JOIN 또는 매핑이 달라요.");
                if (await HasLockedExecutionAsync(db, batchId, ct))
                    return Conflict("TARGET_SELECTION_EXECUTION_LOCKED", "진행 중이거나 승인된 실행 상태를 먼저 확인해 주세요.");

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
            catch (JsonException)
            {
                return Conflict("TARGET_MULTI_MAPPING_INVALID", "매핑엔진에서 지원하는 타겟 자료형과 변환을 확인해 주세요.");
            }
        });
    }

    static SourceColumnView? JoinColumn(IReadOnlyList<SourceColumnView> columns, SourceJoinKey key) =>
        columns.SingleOrDefault(column => column.Position == key.Position && column.Name == key.Name);
}
