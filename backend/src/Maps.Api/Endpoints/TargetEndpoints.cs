// 2026-11-23(월) [관리자가 타겟 설계를 확정하고 취소하고 상태를 볼 수 있어야 해서] 타겟 확정 · 조회 · 취소 API 추가 (docs/api/target-confirm.md)
using System.Data;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Maps.Api.Endpoints;

public record TargetColumnBody(string? ColumnId, string? Name, string? DataType, string? CandidateId, string? DictionaryVersion, bool Reviewed = false, bool IsNew = false, string? PhysicalDataType = null, string? LogicalLabel = null, string? ReviewedNewTerm = null, string? SearchPreviewId = null, string? DictionaryAdditionOrigin = null);
public record TargetTableBody(string? TableId, string? Name, List<TargetColumnBody>? Columns,
    string? PrimaryKeyColumnId = null, TargetKeyPolicy? KeyPolicy = null);
public record TargetConfirmBody(string? RequestId, bool CustomerProvided, List<TargetTableBody>? Tables, Stage12TargetPolicy? Stage12Policy = null, List<TargetSourceReference>? SourceReferences = null, bool AutoPhysicalTypes = false,
    List<Stage12TableSourceBinding>? TableSources = null, bool AdditionalDesign = false,
    List<Stage12DesignColumnSource>? DesignColumnSources = null);

public record TargetRevokeBody(string? ExpectedRevision, List<Guid>? MappingDecisionIds);

public static partial class TargetEndpoints
{
    internal const string StageTarget = "타겟 설계";
    internal const string Confirm = "확정";
    internal const string SelectDesign = "타겟 선택";
    static readonly HashSet<string> DataTypes = ["string", "integer", "decimal", "date", "datetime", "boolean"];
    static readonly HashSet<string> Reserved = new(
        new[] { "CON", "PRN", "AUX", "NUL" }.Concat(Enumerable.Range(1, 9).SelectMany(i => new[] { $"COM{i}", $"LPT{i}" })),
        StringComparer.OrdinalIgnoreCase);
    static readonly UTF8Encoding Strict = new(false, true);

    record OpenBatch(Guid Id, Guid CompanyId);

    [GeneratedRegex(@"\A[A-Za-z0-9][A-Za-z0-9_-]{0,63}\z")] private static partial Regex IdentifierRx();

    public static void MapTarget(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/batches/{batchId:guid}/target").WithTags("Target");
        g.MapGet("", ReadAsync).RequireAuthorization(Policies.AdminOrViewer);
        g.MapPost("confirm", ConfirmAsync).RequireAuthorization(Policies.AdminOnly);
        g.MapPost("select/{revision}", SelectRevisionAsync).RequireAuthorization(Policies.AdminOnly);
        g.MapPost("revoke", RevokeAsync).RequireAuthorization(Policies.AdminOnly);
        g.MapPost("revoke-with-mapping", RevokeWithMappingAsync).RequireAuthorization(Policies.AdminOnly);
        g.MapGet("source-join/{revision}", ReadSourceJoinAsync).RequireAuthorization(Policies.AdminOrViewer);
        g.MapPost("source-join", SaveSourceJoinAsync).RequireAuthorization(Policies.AdminOnly);
        g.MapPost("source-join/{revision}/recommend", RecommendSourceJoinAsync)
            .RequireAuthorization(Policies.AdminOnly).ExcludeFromDescription();
        g.MapPost("publish-model", PublishModelAsync).RequireAuthorization(Policies.AdminOnly).ExcludeFromDescription();
        g.MapPost("publish-model-with-mapping", PublishMappedModelAsync).RequireAuthorization(Policies.AdminOnly).ExcludeFromDescription();
        MapCustomerTargetInventory(app);
    }

    static Task<OpenBatch?> OpenBatchAsync(MapsDbContext db, Guid batchId, CancellationToken ct) =>
        db.Batches.AsNoTracking().Where(x => x.Id == batchId && x.FinishedAt == null && x.RejectedAt == null)
            .Select(x => new OpenBatch(x.Id, x.CompanyId)).FirstOrDefaultAsync(ct);

    // 2026-11-24(Tue) [the AI result API pins results to the active confirmed target] made ActiveAsync internal
    internal static async Task<Decision?> ActiveAsync(MapsDbContext db, Guid batchId, CancellationToken ct)
    {
        var confirmed = db.Decisions.Where(d => d.BatchId == batchId && d.Stage == StageTarget &&
            d.Action == Confirm && d.RevertedByDecisionId == null);
        var selected = await db.Decisions.AsNoTracking().Where(d => d.BatchId == batchId &&
            d.Stage == StageTarget && d.Action == SelectDesign && d.RevertedByDecisionId == null &&
            confirmed.Any(c => c.Target == d.Target))
            .OrderByDescending(d => d.At).ThenByDescending(d => d.Id).Select(d => d.Target).FirstOrDefaultAsync(ct);
        return await confirmed.Where(d => selected == null || d.Target == selected)
            .OrderByDescending(d => d.At).ThenByDescending(d => d.Id).FirstOrDefaultAsync(ct);
    }

    // Ignore records only when they belong to another known retained design.
    internal static IQueryable<string> OtherConfirmedRevisions(MapsDbContext db, Guid batchId, string revision) =>
        db.Decisions.AsNoTracking().Where(d => d.BatchId == batchId && d.Stage == StageTarget &&
            d.Action == Confirm && d.RevertedByDecisionId == null && d.Target != revision).Select(d => d.Target);

    internal static Task<bool> HasCurrentMappingDecisionsAsync(MapsDbContext db, Guid batchId, string revision, CancellationToken ct, string? siblingFileId = null)
    {
        var others = OtherConfirmedRevisions(db, batchId, revision);
        var otherApprovals = db.MappingApprovals.AsNoTracking().Where(a => a.BatchId == batchId &&
            (others.Contains(a.TargetVersion) || (siblingFileId != null && a.TargetVersion == revision &&
                a.SourceSystemId == TargetSourceBinding.SystemId && a.SourceTableId == siblingFileId)));
        var otherIds = otherApprovals.Select(a => a.DecisionId);
        var otherBulkIds = otherApprovals.Where(a => a.BulkDecisionId != null).Select(a => a.BulkDecisionId);
        return db.Decisions.AsNoTracking().AnyAsync(d => d.BatchId == batchId &&
            d.Stage == DecisionEndpoints.StageMapping && d.RevertedByDecisionId == null &&
            d.Action != DecisionEndpoints.Undo && !otherIds.Contains(d.Id) &&
            !otherBulkIds.Contains((Guid?)d.Id), ct);
    }

    // Keep all confirmed revisions immutable; selection is a separate auditable decision.
    static Decision Selection(Guid batchId, string revision, string actor) => new()
    {
        BatchId = batchId, Stage = StageTarget, Action = SelectDesign, Target = revision, Actor = actor,
    };

    static IQueryable<MappingExecutionRelease> LockedExecutions(MapsDbContext db, Guid batchId) =>
        db.MappingExecutionReleases.AsNoTracking().Where(r => r.BatchId == batchId &&
            (r.ActiveBatchId != null || r.PreparationCode == "preparation.pending.v1" ||
             (r.ApprovedAt != null && r.RevokedAt == null) ||
             (r.DispatchId != null && r.CompletedAt == null)));

    internal static Task<bool> HasLockedExecutionAsync(MapsDbContext db, Guid batchId, CancellationToken ct) =>
        LockedExecutions(db, batchId).AnyAsync(ct);

    // Selection preserves historical approvals. Only authoritative successful Gold completion
    // with a released batch lock may exempt an approval from the selection blocker.
    static async Task<bool> HasSelectionLockedExecutionAsync(MapsDbContext db, Guid batchId, CancellationToken ct)
    {
        var blockers = await LockedExecutions(db, batchId).Select(r => new MappingExecutionRelease
        {
            ActiveBatchId = r.ActiveBatchId, PreparationCode = r.PreparationCode,
            DispatchId = r.DispatchId, CompletedAt = r.CompletedAt, ExecutionStatus = r.ExecutionStatus,
            GoldCompletedAt = r.GoldCompletedAt, GoldCode = r.GoldCode, GoldStatus = r.GoldStatus,
            GoldDispatchId = r.GoldDispatchId, GoldClaimId = r.GoldClaimId, GoldMappingRunId = r.GoldMappingRunId,
        }).ToListAsync(ct);
        return blockers.Any(r => r.ActiveBatchId != null || r.PreparationCode == "preparation.pending.v1" ||
            (r.DispatchId != null && r.CompletedAt == null) ||
            !MappingExecutionEndpoints.GoldCompletedSuccessfully(r));
    }

    static async Task<IResult> SelectRevisionAsync(Guid batchId, string revision, MapsDbContext db,
        ITargetDocumentReader targets, ClaimsPrincipal user, HttpResponse response, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        if (!Id(revision)) return Bad("타겟 판본을 확인해 주세요.");
        return await db.Database.CreateExecutionStrategy().ExecuteAsync<IResult>(async () =>
        {
            db.ChangeTracker.Clear();
            await using var transaction = db.Database.IsRelational()
                ? await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct) : null;
            var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId &&
                b.FinishedAt == null && b.RejectedAt == null, ct);
            if (batch is null) return Results.NotFound();
            var matches = await db.Decisions.AsNoTracking().Where(d => d.BatchId == batchId &&
                d.Stage == StageTarget && d.Action == Confirm && d.RevertedByDecisionId == null &&
                d.Target == revision).Take(2).ToListAsync(ct);
            if (matches.Count != 1) return Conflict("TARGET_SCOPE_CHANGED", "저장된 타겟 판본을 다시 확인해 주세요.");
            var active = await ActiveAsync(db, batchId, ct);
            if (active?.Id == matches[0].Id) return Results.NoContent();
            if (await HasSelectionLockedExecutionAsync(db, batchId, ct))
                return Conflict("TARGET_SELECTION_EXECUTION_LOCKED", "진행 중이거나 승인된 실행 상태를 먼저 확인해 주세요.");
            if (await ConfirmedTargetReader.ReadAsync(batch, matches[0], targets, ct) is null)
                return Conflict("TARGET_DOCUMENT_UNVERIFIED", "저장된 타겟 문서를 확인할 수 없어요.");
            db.Decisions.Add(Selection(batchId, revision, user.Identity?.Name ?? ""));
            await db.SaveChangesAsync(ct);
            if (transaction is not null) await transaction.CommitAsync(ct);
            return Results.NoContent();
        });
    }

    static IResult Bad(string message) => Results.BadRequest(new { code = "INVALID_TARGET", message });
    static IResult Conflict(string code, string message) => Results.Conflict(new { code, message });

    // 2026-11-24(Tue) [the AI result API validates the same identifier rule] made Id internal
    internal static bool Id(string? value) => value is not null && IdentifierRx().IsMatch(value) && !Reserved.Contains(value);

    static bool Text(string? value)
    {
        if (value is null || string.IsNullOrWhiteSpace(value) || value.EnumerateRunes().Count() > 256 || value.Any(char.IsControl)) return false;
        try { Strict.GetByteCount(value); return true; }
        catch (EncoderFallbackException) { return false; }
    }

    // 같은 requestId는 같은 판본 ID가 되어서, 저장 도중 실패해도 다시 보내면 같은 키에 이어서 저장한다.
    static string RevisionFor(Guid batchId, string requestId) =>
        "t-" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{batchId:D}:{requestId}")))[..24];

    static (IResult? Failure, TargetStructure? Structure) Build(TargetConfirmBody b, string revision)
    {
        if (b.AutoPhysicalTypes)
            return (Conflict("TARGET_PHYSICAL_TYPES_REQUIRED", "화면을 새로고침하고 설계에서 선택한 물리 자료형으로 다시 확정해 주세요."), null);
        if (b.Tables is not { Count: > 0 and <= 64 }) return (Bad("타겟 테이블을 확인해 주세요."), null);
        var tableIds = new HashSet<string>(StringComparer.Ordinal);
        var tableNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var tables = new List<TargetTableDoc>();
        foreach (var table in b.Tables)
        {
            if (table is null || !Id(table.TableId) || !Text(table.Name) || table.Columns is not { Count: > 0 and <= 512 } ||
                !tableIds.Add(table.TableId!) || !tableNames.Add(table.Name!))
                return (Bad("타겟 테이블을 확인해 주세요."), null);
            var columnIds = new HashSet<string>(StringComparer.Ordinal);
            var columnNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var columns = new List<TargetColumnDoc>();
            foreach (var column in table.Columns)
            {
                if (column is null || !Id(column.ColumnId) || !Text(column.Name) || column.DataType is null || !DataTypes.Contains(column.DataType) ||
                    !columnIds.Add(column.ColumnId!) || !columnNames.Add(column.Name!))
                    return (Bad("타겟 컬럼을 확인해 주세요."), null);
                if (!column.Reviewed) return (Conflict("TARGET_UNREVIEWED_COLUMNS", "검토하지 않은 컬럼이 있어요."), null);
                if (column.DictionaryAdditionOrigin is { } origin &&
                    (!MapsDictionaryEndpoints.ValidOrigin(origin) || column.CandidateId is not null ||
                     column.DictionaryVersion is not null || column.SearchPreviewId is not null ||
                     column.PhysicalDataType is null || !TargetDesignSelectionStore.ValidLabel(column.LogicalLabel) ||
                     (origin == "manual" ? !column.IsNew : !column.IsNew && column.ReviewedNewTerm is null)))
                    return (Bad("신규 표준 추가 출처를 확인해 주세요."), null);
                // 2026-11-24(화) [IT 부서가 소스에도 표준사전에도 없는 컬럼을 새로 만들 수 있다는 유리님 답변으로] 새 컬럼(IsNew)은 term_id를 빈 값으로 확정하도록 수정
                if (column.IsNew)
                {
                    if (column.CandidateId is not null || column.ReviewedNewTerm is not null)
                        return (Bad("새 컬럼에는 표준용어 후보 또는 Source 연결 신규 용어를 보낼 수 없어요."), null);
                    columns.Add(new(column.ColumnId!, column.Name!, column.DataType, ""));
                    continue;
                }
                // A reviewed Source-bound new term is not a registered standard or a
                // Source-free column. The logical Target contract uses an empty term_id
                // for unregistered terms; the reviewed mapping preview retains Source identity.
                if (column.ReviewedNewTerm is not null)
                {
                    var term = column.ReviewedNewTerm;
                    if (column.CandidateId is not null || column.DictionaryVersion is not null ||
                        term != term.Trim() || term.Length is < 2 or > 40 || !term.Any(char.IsLetter) ||
                        term.Any(ch => !(char.IsLetterOrDigit(ch) || ch is ' ' or '-' or '_' or '(' or ')' or '·')) ||
                        (column.LogicalLabel is not null && column.LogicalLabel != term))
                        return (Bad("검토한 신규 용어를 확인해 주세요."), null);
                    columns.Add(new(column.ColumnId!, column.Name!, column.DataType, ""));
                    continue;
                }
                // Unregistered terms without explicit review evidence are still rejected.
                if (column.CandidateId is null) return (Conflict("TARGET_UNREGISTERED_TERM", "표준용어에 연결되지 않은 컬럼이 있어요."), null);
                var termId = DirectCsvNative.ResolvePublicTermId(column.CandidateId, column.DictionaryVersion);
                if (termId is null) return (Bad("표준용어 후보를 확인해 주세요."), null);
                columns.Add(new(column.ColumnId!, column.Name!, column.DataType, termId));
            }
            if (table.Columns.Any(c => c.PhysicalDataType is not null || c.LogicalLabel is not null) &&
                table.Columns.Any(c => TargetDesignSelectionStore.NormalizePhysicalType(c.DataType!, c.PhysicalDataType) is null ||
                    !TargetDesignSelectionStore.ValidLabel(c.LogicalLabel)))
                return (Bad("타겟 컬럼의 물리 자료형과 논리명을 확인해 주세요."), null);
            if (table.PrimaryKeyColumnId is not null && !columnIds.Contains(table.PrimaryKeyColumnId))
                return (Bad("지정한 PK 컬럼을 확인해 주세요."), null);
            if (table.KeyPolicy is { } keyPolicy && (table.PrimaryKeyColumnId is null || !keyPolicy.IsSupported()))
                return (Results.BadRequest(new { code = "INVALID_TARGET_KEY_POLICY", message = "PK 컬럼과 중복 처리 정책을 확인해 주세요." }), null);
            tables.Add(new(table.TableId!, table.Name!, columns));
        }
        return (null, new TargetStructure(revision, tables));
    }

    static async Task<IResult> ReadAsync(Guid batchId, MapsDbContext db, ITargetStore store, HttpResponse response, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        if (await OpenBatchAsync(db, batchId, ct) is null) return Results.NotFound();
        var active = await ActiveAsync(db, batchId, ct);
        if (active is null)
            return Results.Ok(new { state = "none", supportsDesignSelection = store.SupportsDesignSelection,
                supportsDesignMetadata = store.SupportsDesignSelection, supportsKeyPolicy = store.SupportsDesignSelection, supportsMultiSourceDesign = store.SupportsDesignSelection });
        var mappingDecisionIds = await ActiveMappingDecisionIdsAsync(db, batchId, active.Target, ct);
        return Results.Ok(new { state = "confirmed", revision = active.Target, structureFingerprint = active.Note,
            confirmedAt = active.At, confirmedBy = active.Actor, mappingDecisionIds,
            supportsDesignSelection = store.SupportsDesignSelection, supportsDesignMetadata = store.SupportsDesignSelection,
            supportsKeyPolicy = store.SupportsDesignSelection, supportsMultiSourceDesign = store.SupportsDesignSelection });
    }

    static async Task<IResult> ConfirmAsync(Guid batchId, TargetConfirmBody b, MapsDbContext db, ITargetStore store,
        ILoggerFactory loggers, ClaimsPrincipal u, HttpResponse response, IServiceProvider services, HttpContext context,
        CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        var batch = await OpenBatchAsync(db, batchId, ct);
        if (batch is null) return Results.NotFound();
        var requestId = b.RequestId?.Trim();
        if (string.IsNullOrEmpty(requestId) || requestId.Length > 64) return Bad("requestId를 확인해 주세요.");
        var revision = RevisionFor(batchId, requestId);
        var hasSearch = b.Tables?.Any(table => table?.Columns?.Any(column =>
            column?.SearchPreviewId is not null ||
            column?.CandidateId?.StartsWith(TargetPublicSearch.Prefix, StringComparison.Ordinal) == true) == true) == true;
        var (failure, structure) = hasSearch ? (null, null) : Build(b, revision);
        if (failure is not null) return failure;
        var scope = new TargetScope(batch.CompanyId.ToString("D"), batch.Id.ToString("D"));
        var policy = b.Stage12Policy;
        if (policy?.TableSources is not null || policy?.DesignColumnSources is not null || policy?.Join is not null ||
            policy?.Mapping is not null ||
            ((b.TableSources is not null || b.DesignColumnSources is not null) && b.SourceReferences is null) ||
            (b.DesignColumnSources is not null && b.TableSources is null))
            return Bad("타겟별 Source 연결은 검증된 Source 판본과 함께 보내 주세요.");
        if (b.SourceReferences is not null)
        {
            if (policy?.Sources is not null) return Bad("Source 식별자는 한 가지 방식으로 보내 주세요.");
            Stage12SourceBinding[]? sources;
            try
            {
                sources = await TargetSourceBinding.ResolveAsync(batchId, b.SourceReferences, db,
                    services.GetRequiredService<IBronzeReader>(), services.GetRequiredService<ISourceSchemaReader>(), ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                return Results.Json(new { code = "TARGET_SOURCE_LOOKUP_FAILED", message = "Source 판본을 조회하지 못했어요." }, statusCode: 503);
            }
            if (sources is null) return Conflict("TARGET_SOURCE_UNVERIFIED", "현재 배치의 Bronze Source와 스키마 판본을 다시 확인해 주세요.");
            if (b.DesignColumnSources is { } provenance)
            {
                if (sources.Length < 2 || b.Tables is not { Count: 1 } || provenance.Count is < 1 or > 64 ||
                    provenance.Any(p => p is null || string.IsNullOrWhiteSpace(p.SourceColumnName) ||
                        p.SourceColumnPosition is < 1 or > 64 || !sources.Any(s => s.FileId == p.FileId)))
                    return Bad("통합 설계의 원본 컬럼 연결을 확인해 주세요.");
                var reader = services.GetRequiredService<ISourceSchemaReader>();
                foreach (var source in sources)
                {
                    var view = await BronzeSourceEndpoints.CurrentViewAsync(batchId, source.FileId, reader, ct);
                    if (view is null || view.State != SourceSchemaEvaluator.Ready || view.Revision != source.SchemaRevision ||
                        provenance.Where(p => p.FileId == source.FileId).Any(p => !view.Columns.Any(c =>
                            c.Position == p.SourceColumnPosition && c.Name == p.SourceColumnName)))
                        return Conflict("TARGET_SOURCE_UNVERIFIED", "통합 설계의 원본 스키마를 다시 확인해 주세요.");
                }
            }
            policy = new Stage12TargetPolicy(policy?.TableOrder, policy?.Constants, sources, b.TableSources?.ToArray(), b.DesignColumnSources?.ToArray());
        }
        if (hasSearch)
        {
            var (verifiedBody, searchFailure) = await VerifySearchSelectionsAsync(batchId, b, policy, services, u, context);
            if (searchFailure is not null) return searchFailure;
            (failure, structure) = Build(verifiedBody, revision);
            if (failure is not null) return failure;
        }
        var dictionaryProvenance = MapsDictionaryEndpoints.AdditionNote(b);
        var fingerprint = TargetFingerprint.Compute(structure!);
        var selections = policy is not null || b.Tables!.Any(t => t.PrimaryKeyColumnId is not null ||
            t.Columns!.Any(c => c.PhysicalDataType is not null))
            ? b.Tables!.Select(t => new TargetKeySelection(t.TableId!, t.PrimaryKeyColumnId,
                t.Columns!.Any(c => c.PhysicalDataType is not null)
                    ? t.Columns!.Select(c => new TargetDesignColumnSelection(c.ColumnId!,
                        TargetDesignSelectionStore.NormalizePhysicalType(c.DataType!, c.PhysicalDataType)!, c.LogicalLabel!)).ToArray()
                    : null, t.KeyPolicy)).ToArray() : null;
        if (selections is not null && !store.SupportsDesignSelection)
            return Results.Json(new { code = "TARGET_KEY_CONTRACT_NOT_READY", message = "PK 저장 기능이 아직 연결되지 않았어요." }, statusCode: 503);
        var save = new TargetSaveRequest(scope, revision, b.CustomerProvided, structure!, fingerprint, Guid.NewGuid(), selections, policy);
        try
        {
            if (selections is not null)
                save = save with { DecisionId = TargetDesignSelectionStore.DecisionId(save) };
        }
        catch (TargetStoreException) { return Bad("타겟 설계 정보를 확인해 주세요."); }

        return await db.Database.CreateExecutionStrategy().ExecuteAsync<IResult>(async () =>
        {
            db.ChangeTracker.Clear();
            await using var transaction = db.Database.IsRelational()
                ? await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct) : null;
            if (await OpenBatchAsync(db, batchId, ct) is null) return Results.NotFound();
            var prior = await db.Decisions.AsNoTracking()
                .FirstOrDefaultAsync(d => d.BatchId == batchId && d.Stage == StageTarget && d.Action == Confirm && d.Target == revision, ct);
            if (prior is not null)
                return prior.Note == fingerprint && prior.RevertedByDecisionId is null &&
                    (selections is null ? !TargetDesignSelectionStore.IsSelectionDecision(prior.Id) : prior.Id == save.DecisionId) &&
                    await MapsDictionaryEndpoints.SameAdditionAsync(db, batchId, prior.Id, dictionaryProvenance, ct)
                    ? ConfirmedResponse(revision, fingerprint, prior.Id)
                    : Conflict("TARGET_REQUEST_CONFLICT", "같은 requestId로 다른 내용을 보냈거나 이미 되돌린 요청이에요.");
            var previousActive = await ActiveAsync(db, batchId, ct);
            if (previousActive is not null && !b.AdditionalDesign)
                return Conflict("TARGET_ALREADY_CONFIRMED", "이미 확정한 타겟이 있어요. 새 타겟으로 추가 저장해 주세요.");

            var decisionId = save.DecisionId;
            // 2026-11-23(월) [ADLS 저장이 실패해도 이력을 만들지 않고 안내하려고] 저장소 예외를 503 TARGET_STORE_FAILED로 바꾸도록 수정
            try
            {
                if (!await store.SaveConfirmedAsync(save, ct))
                    return Results.Json(new { code = "TARGET_STORE_NOT_CONFIGURED", message = "타겟 저장소가 아직 연결되지 않았어요." },
                        statusCode: StatusCodes.Status503ServiceUnavailable);
            }
            catch (TargetStoreException e)
            {
                loggers.CreateLogger("Target").LogWarning("타겟 저장 실패: batch={BatchId}, revision={Revision}, {Reason}", batchId, revision, e.Message);
                return Results.Json(new { code = "TARGET_STORE_FAILED", message = "타겟을 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요." },
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            db.Decisions.Add(new Decision
            {
                Id = decisionId, BatchId = batchId, Stage = StageTarget, Action = Confirm, Target = revision,
                Actor = u.Identity?.Name ?? "", Note = fingerprint,
            });
            if (dictionaryProvenance is not null)
                db.Decisions.Add(new Decision
                {
                    BatchId = batchId, Stage = MapsDictionaryEndpoints.Stage, Action = MapsDictionaryEndpoints.RecordAddition,
                    Target = decisionId.ToString("D"), Actor = u.Identity?.Name ?? "", Note = dictionaryProvenance,
                });
            // Additional designs are saved without changing the current execution selection.
            if (previousActive is not null)
                db.Decisions.Add(Selection(batchId, previousActive.Target, u.Identity?.Name ?? ""));
            await db.SaveChangesAsync(ct);
            if (transaction is not null) await transaction.CommitAsync(ct);
            return ConfirmedResponse(revision, fingerprint, decisionId);
        });
    }

    // Confirmation persists the design and its decision; delivery is a separate operation.
    static IResult ConfirmedResponse(string revision, string fingerprint, Guid decisionId) =>
        Results.Ok(new { revision, structureFingerprint = fingerprint, decisionId });

    internal static async Task<TargetModelDeliveryResult> DeliverAsync(Guid batchId, MapsDbContext db,
        ITargetDocumentReader targets, IServiceProvider services, IConfiguration settings, CancellationToken ct,
        bool includeMapping = false, string? expectedTargetVersion = null, Guid? fileId = null)
    {
        if (!settings.GetValue<bool>("Stage12TargetDelivery:AllowWrites"))
            return new("hold", "target_delivery_writes_disabled");
        try
        {
            var delivery = services.GetService<TargetModelDelivery>() ?? TargetModelDelivery.Create(settings);
            return delivery is null ? new("hold", "target_delivery_store_unavailable")
                : includeMapping
                    ? await delivery.PublishMappedAsync(batchId, db, targets, services.GetRequiredService<IMappingAuthority>(),
                        services.GetRequiredService<IMappingResultReader>(), services.GetRequiredService<ISourceSchemaReader>(),
                        ct, expectedTargetVersion, fileId is null && settings.GetValue<bool>("MappingExecution:MultiSourceEnabled")
                            ? services.GetRequiredService<MappingReviewEvidenceReader>() : null, fileId: fileId)
                    : await delivery.PublishAsync(batchId, db, targets, ct);
        }
        catch (Exception e) when (e is TargetStoreException or ResultStoreException or Azure.RequestFailedException
            or Azure.Identity.AuthenticationFailedException)
        {
            return new("hold", "target_delivery_store_failed");
        }
        catch (Exception e) when (e is System.Text.Json.JsonException or InvalidOperationException or ArgumentException or KeyNotFoundException)
        {
            return new("hold", "target_delivery_evidence_invalid");
        }
    }

    static async Task<IResult> PublishModelAsync(Guid batchId, MapsDbContext db, ITargetDocumentReader targets,
        IServiceProvider services, IConfiguration settings, HttpResponse response, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        if (await OpenBatchAsync(db, batchId, ct) is null) return Results.NotFound();
        var result = await DeliverAsync(batchId, db, targets, services, settings, ct);
        if (result.State == "stored") return Results.NoContent();
        return result.Code is "target_delivery_writes_disabled" or "target_delivery_store_unavailable" or "target_delivery_store_failed"
            ? Results.Json(new { code = result.Code }, statusCode: 503) : Results.Conflict(new { code = result.Code });
    }

    static async Task<IResult> PublishMappedModelAsync(Guid batchId, string? expectedTargetVersion, MapsDbContext db, ITargetDocumentReader targets,
        IServiceProvider services, IConfiguration settings, HttpResponse response, CancellationToken ct, Guid? fileId = null)
    {
        response.Headers.CacheControl = "no-store";
        if (await OpenBatchAsync(db, batchId, ct) is null) return Results.NotFound();
        var logger = services.GetRequiredService<ILogger<TargetModelDelivery>>();
        var timer = System.Diagnostics.Stopwatch.StartNew();
        if (fileId is not null && expectedTargetVersion is null) return Bad("타겟 판본을 확인해 주세요.");
        var result = await DeliverAsync(batchId, db, targets, services, settings, ct, includeMapping: true,
            expectedTargetVersion: expectedTargetVersion, fileId: fileId);
        logger.LogInformation("Mapped model delivery: {Code}, elapsed {ElapsedMs} ms", result.Code, timer.ElapsedMilliseconds);
        if (result.State == "stored")
        {
            if (result.Reference is { } reference)
            {
                timer.Restart();
                await MappingExecutionEndpoints.CaptureDeliveryAsync(reference, services, ct);
                logger.LogInformation("Mapping execution capture attempt elapsed {ElapsedMs} ms", timer.ElapsedMilliseconds);
            }
            return Results.NoContent();
        }
        return result.Code is "target_delivery_writes_disabled" or "target_delivery_store_unavailable" or "target_delivery_store_failed"
            ? Results.Json(new { code = result.Code }, statusCode: 503) : Results.Conflict(new { code = result.Code });
    }

    static Task<List<Guid>> ActiveMappingDecisionIdsAsync(MapsDbContext db, Guid batchId, string revision, CancellationToken ct)
    {
        var others = OtherConfirmedRevisions(db, batchId, revision);
        return (from a in db.MappingApprovals.AsNoTracking()
         join d in db.Decisions.AsNoTracking() on a.DecisionId equals d.Id
         where a.BatchId == batchId && d.BatchId == batchId && !others.Contains(a.TargetVersion) &&
             d.Stage == DecisionEndpoints.StageMapping && d.RevertedByDecisionId == null
         select d.Id).OrderBy(id => id).ToListAsync(ct);
    }

    // Only the explicitly confirmed revision and decision inventory can be revoked.
    // The old delivery objects are non-executable evidence and remain intact.
    static async Task<IResult> RevokeWithMappingAsync(Guid batchId, TargetRevokeBody body,
        MapsDbContext db, ClaimsPrincipal u, CancellationToken ct)
    {
        if (await OpenBatchAsync(db, batchId, ct) is null) return Results.NotFound();
        var active = await ActiveAsync(db, batchId, ct);
        if (active is null) return Results.NotFound();
        if (await HasLockedExecutionAsync(db, batchId, ct))
            return Conflict("TARGET_SELECTION_EXECUTION_LOCKED", "진행 중이거나 승인된 실행 상태를 먼저 확인해 주세요.");
        if (body.ExpectedRevision != active.Target || body.MappingDecisionIds is not { } expected ||
            expected.Distinct().Count() != expected.Count)
            return Conflict("TARGET_REVOKE_SCOPE_CHANGED", "타겟 판본과 매핑 결정을 다시 확인해 주세요.");
        var ids = await ActiveMappingDecisionIdsAsync(db, batchId, active.Target, ct);
        if (!expected.ToHashSet().SetEquals(ids))
            return Conflict("TARGET_REVOKE_SCOPE_CHANGED", "매핑 결정이 변경됐어요. 다시 확인해 주세요.");
        var mappings = await db.Decisions.Where(d => ids.Contains(d.Id) && d.BatchId == batchId &&
            d.Stage == DecisionEndpoints.StageMapping && d.RevertedByDecisionId == null).ToListAsync(ct);
        if (mappings.Count != ids.Count || mappings.Any(d => d.Action is not (MappingLedger.Approve or MappingLedger.Reject)))
            return Conflict("TARGET_REVOKE_SCOPE_CHANGED", "매핑 결정을 다시 확인해 주세요.");
        var parentIds = await db.MappingApprovals.AsNoTracking().Where(a => a.BatchId == batchId &&
            ids.Contains(a.DecisionId) && a.BulkDecisionId != null).Select(a => a.BulkDecisionId!.Value).Distinct().ToListAsync(ct);
        var parents = await db.Decisions.Where(d => parentIds.Contains(d.Id) && d.BatchId == batchId &&
            d.Stage == DecisionEndpoints.StageMapping && d.Action == MappingLedger.BulkApprove &&
            d.RevertedByDecisionId == null).ToListAsync(ct);
        foreach (var original in mappings.Concat(parents).Append(active))
        {
            var undo = new Decision { BatchId = batchId, Stage = original.Stage, Action = DecisionEndpoints.Undo,
                Target = original.Target, Actor = u.Identity?.Name ?? "", Note = $"{original.Action} 되돌림 (타겟 확정 취소)" };
            db.Decisions.Add(undo);
            original.RevertedByDecisionId = undo.Id;
        }
        // A single SaveChanges persists the decision history together; no data or receipt deletion.
        await db.SaveChangesAsync(ct);
        return Results.NoContent();
    }

    static async Task<IResult> RevokeAsync(Guid batchId, MapsDbContext db, ClaimsPrincipal u, CancellationToken ct)
    {
        if (await OpenBatchAsync(db, batchId, ct) is null) return Results.NotFound();
        var active = await ActiveAsync(db, batchId, ct);
        if (active is null) return Results.NotFound();
        if (await HasLockedExecutionAsync(db, batchId, ct))
            return Conflict("TARGET_SELECTION_EXECUTION_LOCKED", "진행 중이거나 승인된 실행 상태를 먼저 확인해 주세요.");
        var others = OtherConfirmedRevisions(db, batchId, active.Target);
        var hasMapping = await (from a in db.MappingApprovals
                                join d in db.Decisions on a.DecisionId equals d.Id
                                where a.BatchId == batchId && !others.Contains(a.TargetVersion) && d.RevertedByDecisionId == null
                                select a.Id).AnyAsync(ct);
        if (hasMapping) return Conflict("TARGET_HAS_APPROVALS", "매핑 승인이나 반려가 남아 있어서 확정을 취소할 수 없어요. 먼저 되돌려 주세요.");
        var undo = new Decision
        {
            BatchId = batchId, Stage = StageTarget, Action = DecisionEndpoints.Undo, Target = active.Target,
            Actor = u.Identity?.Name ?? "", Note = "확정 되돌림",
        };
        db.Decisions.Add(undo);
        active.RevertedByDecisionId = undo.Id;
        await db.SaveChangesAsync(ct);
        return Results.NoContent();
    }
}
