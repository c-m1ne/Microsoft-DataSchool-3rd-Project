// 2026-11-22(일) [매핑 승인 · 반려 · 되돌림을 Decision 이력과 승인 내용 표에 함께 남기려고] 매핑 승인 장부 서비스 추가
using System.Data;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public record MappingSourceRef(string? SystemId, string? TableId, string? ColumnId);
public record MappingDecisionBody(string Decision, string? RequestId = null, MappingSourceRef? Source = null,
    string? TargetTableId = null, string? MappingType = null, string? ProcessType = null,
    string? TransformationRule = null, string? CodeMappingRule = null, string? SelectionKind = null,
    string? OverrideReason = null, string? ResultVersion = null, string? TargetVersion = null);

public record ExcludeRemainingBody(string? ResultVersion, string? ResultFingerprint, string? TargetVersion,
    string? TargetFingerprint, List<string>? SourceColumnIds, List<Guid>? ExpectedDecisionIds, string? Reason);

public record ReviewBatchItem(string? TargetId, MappingDecisionBody? Body);
public record CompleteMappingReviewBody(string? ResultVersion, string? ResultFingerprint, string? TargetVersion,
    string? TargetFingerprint, List<Guid>? ExpectedDecisionIds, List<ReviewBatchItem>? Items);

public enum LedgerOutcome { Saved, Replayed, Invalid, Stale, AlreadyDecided, RequestConflict, NotFound, AlreadyUndone }
public record LedgerResult(LedgerOutcome Outcome, Guid? DecisionId = null, string? Message = null, IReadOnlyList<string>? TargetIds = null);

public class MappingLedger(MapsDbContext db)
{
    public const string BulkApprove = "일괄 승인";
    public const string Approve = "승인";
    public const string Reject = "반려";
    static readonly HashSet<string> MappingTypes = ["DIRECT", "RENAME", "TRANSFORM", "CODE", "DERIVED", "EXCLUDE"];
    static readonly HashSet<string> ProcessTypes = ["COPY", "FORMAT", "LOOKUP", "CONSTANT", "GENERATE_ID", "EXPLODE", "CUSTOMER_MATCH", "NONE"];
    static readonly HashSet<string> Selections = ["recommended", "reviewer_override"];

    static bool Bad(string? v) => string.IsNullOrWhiteSpace(v) || v.Trim().Length > 128;
    static LedgerResult Invalid(string message) => new(LedgerOutcome.Invalid, null, message);

    record Norm(string? Error, bool Approve, string Action, string RequestId, string System, string Table, string Column,
        string? TargetTable, string? TargetColumn, string Selection, string? Reason, MappingDecisionBody Body, bool Exclude);

    static Norm Fail(string error) => new(error, false, "", "", "", "", "", null, null, "", null, null!, false);

    static Norm Normalize(MappingDecisionBody b, string targetColumnId)
    {
        var approve = b.Decision == "approve";
        var requestId = b.RequestId?.Trim();
        if (string.IsNullOrEmpty(requestId) || requestId.Length > 64) return Fail("requestId를 확인해 주세요.");
        if (Bad(b.Source?.SystemId) || Bad(b.Source?.TableId) || Bad(b.Source?.ColumnId)) return Fail("원본 컬럼 식별자를 확인해 주세요.");
        if (b.MappingType is not null && !MappingTypes.Contains(b.MappingType)) return Fail("매핑 방식을 확인해 주세요.");
        if (b.ProcessType is not null && !ProcessTypes.Contains(b.ProcessType)) return Fail("처리 방식을 확인해 주세요.");
        var exclude = b.MappingType == "EXCLUDE";
        if (approve && (b.MappingType is null || b.ProcessType is null)) return Fail("승인에는 매핑 방식과 처리 방식이 필요해요.");
        var targetTable = exclude ? null : b.TargetTableId?.Trim();
        var targetColumn = exclude || (!approve && targetTable is null) ? null : targetColumnId.Trim();
        if (approve && !exclude && (Bad(targetTable) || Bad(targetColumn))) return Fail("타겟 테이블과 컬럼을 확인해 주세요.");
        var selection = b.SelectionKind ?? "recommended";
        if (!Selections.Contains(selection)) return Fail("선택 기준을 확인해 주세요.");
        var reason = b.OverrideReason?.Trim();
        if (selection == "reviewer_override" && (string.IsNullOrEmpty(reason) || reason.Length > 500)) return Fail("수정 사유를 입력해 주세요.");
        if (selection == "recommended") reason = null;
        if (b.TransformationRule?.Length > 256 || b.CodeMappingRule?.Length > 256) return Fail("규칙 길이를 확인해 주세요.");
        return new(null, approve, approve ? Approve : Reject, requestId, b.Source!.SystemId!.Trim(), b.Source.TableId!.Trim(), b.Source.ColumnId!.Trim(),
            targetTable, targetColumn, selection, reason, b, exclude);
    }

    static string? NoteFor(Norm n) => n.Exclude ? "이행 제외" : n.TargetTable is null ? null : $"→ {n.TargetTable}.{n.TargetColumn}";

    static MappingApproval ToApproval(Guid decisionId, Guid batchId, Norm n, MappingBinding binding, string actor, string requestId) => new()
    {
        DecisionId = decisionId, BatchId = batchId,
        SourceSystemId = n.System, SourceTableId = n.Table, SourceColumnId = n.Column,
        TargetTableId = n.TargetTable, TargetColumnId = n.TargetColumn,
        SelectionKind = n.Selection, OverrideReason = n.Reason,
        MappingType = n.Body.MappingType, ProcessType = n.Body.ProcessType,
        TransformationRule = n.Body.TransformationRule, CodeMappingRule = n.Body.CodeMappingRule,
        ResultVersion = binding.ResultVersion, ResultFingerprint = binding.ResultFingerprint,
        TargetVersion = binding.TargetVersion, TargetFingerprint = binding.TargetFingerprint,
        RequestedBy = actor, RequestId = requestId,
    };

    public Task<LedgerResult> DecideAsync(Guid batchId, string targetColumnId, MappingDecisionBody b,
        MappingBinding binding, string actor, CancellationToken ct, bool fileScoped = false) =>
        SaveReviewAsync(fileScoped, () => DecideCoreAsync(batchId, targetColumnId, b, binding, actor, ct, fileScoped), ct);

    async Task<LedgerResult> DecideCoreAsync(Guid batchId, string targetColumnId, MappingDecisionBody b,
        MappingBinding binding, string actor, CancellationToken ct, bool fileScoped = false)
    {
        var n = Normalize(b, targetColumnId);
        if (n.Error is not null) return Invalid(n.Error);

        var prior = await db.MappingApprovals.AsNoTracking().FirstOrDefaultAsync(x => x.BatchId == batchId && x.RequestedBy == actor && x.RequestId == n.RequestId, ct);
        if (prior is not null)
        {
            var priorAction = await db.Decisions.AsNoTracking().Where(d => d.Id == prior.DecisionId).Select(d => d.Action).FirstAsync(ct);
            var same = priorAction == n.Action && prior.SourceSystemId == n.System && prior.SourceTableId == n.Table && prior.SourceColumnId == n.Column &&
                prior.TargetTableId == n.TargetTable && prior.TargetColumnId == n.TargetColumn && prior.SelectionKind == n.Selection &&
                prior.OverrideReason == n.Reason && prior.MappingType == b.MappingType && prior.ProcessType == b.ProcessType &&
                prior.TransformationRule == b.TransformationRule && prior.CodeMappingRule == b.CodeMappingRule &&
                prior.ResultVersion == b.ResultVersion && prior.TargetVersion == b.TargetVersion;
            return same ? new(LedgerOutcome.Replayed, prior.DecisionId)
                : new(LedgerOutcome.RequestConflict, null, "같은 requestId로 다른 내용을 보냈어요.");
        }

        if (b.ResultVersion != binding.ResultVersion || b.TargetVersion != binding.TargetVersion)
            return new(LedgerOutcome.Stale, null, "추천 결과나 타겟 판본이 바뀌었어요. 새로 고친 뒤 다시 결정해 주세요.");

        var approvals = ActiveApprovals(batchId, binding.TargetVersion)
            .Where(a => a.SourceSystemId == n.System && a.SourceTableId == n.Table);
        if (fileScoped)
        {
            approvals = approvals.Where(a => a.TargetVersion == binding.TargetVersion && a.ResultVersion == binding.ResultVersion);
            if (n.Approve && !n.Exclude && await approvals.AnyAsync(a =>
                a.TargetTableId == n.TargetTable && a.TargetColumnId == n.TargetColumn &&
                db.Decisions.Any(d => d.Id == a.DecisionId && d.Action == Approve), ct))
                return new(LedgerOutcome.AlreadyDecided);
        }
        var decided = await approvals.AnyAsync(a => a.SourceColumnId == n.Column, ct);
        if (decided) return new(LedgerOutcome.AlreadyDecided, null, "이미 결정한 항목이에요. 되돌린 뒤 다시 결정해 주세요.");

        var decision = new Decision
        {
            BatchId = batchId, Stage = DecisionEndpoints.StageMapping, Action = n.Action,
            Target = $"{n.System}/{n.Table}/{n.Column}", Actor = actor, Note = NoteFor(n),
        };
        db.Decisions.Add(decision);
        db.MappingApprovals.Add(ToApproval(decision.Id, batchId, n, binding, actor, n.RequestId));
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException)
        {
            db.ChangeTracker.Clear();
            if (await db.MappingApprovals.AsNoTracking().AnyAsync(x => x.BatchId == batchId && x.RequestedBy == actor && x.RequestId == n.RequestId, ct))
                return new(LedgerOutcome.RequestConflict, null, "같은 요청이 동시에 처리됐어요.");
            throw;
        }
        return new(LedgerOutcome.Saved, decision.Id);
    }

    // 2026-11-22(일) [확실한 n개 승인을 한 번에 저장하고 한 번에 되돌리려고] 일괄 승인 추가 (전체 성공 또는 전체 실패)
    public async Task<LedgerResult> BulkApproveAsync(Guid batchId, string scope, IReadOnlyList<SureCandidate> candidates,
        MappingBinding binding, MappingReviewScope? reviewScope, string actor, CancellationToken ct)
    {
        var decided = (await ActiveApprovals(batchId, binding.TargetVersion).Select(a => new { a.SourceSystemId, a.SourceTableId, a.SourceColumnId }).ToListAsync(ct))
            .Select(a => (a.SourceSystemId, a.SourceTableId, a.SourceColumnId)).ToHashSet();
        var bulk = new Decision { BatchId = batchId, Stage = DecisionEndpoints.StageMapping, Action = BulkApprove, Target = scope, Actor = actor };
        var decisions = new List<Decision>();
        var approvals = new List<MappingApproval>();
        var targetIds = new List<string>();
        foreach (var c in candidates)
        {
            var choice = new MappingDecisionBody("approve", "bulk", new(c.SystemId, c.TableId, c.ColumnId),
                c.TargetTableId, c.MappingType, c.ProcessType, c.TransformationRule, c.CodeMappingRule, "recommended");
            var n = Normalize(choice, c.TargetId);
            if (n.Error is not null) return Invalid(n.Error);
            if (!decided.Add((n.System, n.Table, n.Column))) continue;
            if (reviewScope is null || !reviewScope.Accepts(c.TargetId, choice))
                return Invalid("일괄 승인 대상의 Source·Target 식별자와 자료형을 확인해 주세요.");
            var d = new Decision
            {
                BatchId = batchId, Stage = DecisionEndpoints.StageMapping, Action = Approve,
                Target = $"{n.System}/{n.Table}/{n.Column}", Actor = actor, Note = (NoteFor(n) is { } note ? note + " " : "") + "(일괄)",
            };
            decisions.Add(d);
            var a = ToApproval(d.Id, batchId, n, binding, actor, $"bulk-{bulk.Id:N}-{approvals.Count}");
            a.BulkDecisionId = bulk.Id;
            approvals.Add(a);
            targetIds.Add(c.TargetId);
        }
        if (decisions.Count == 0) return new(LedgerOutcome.Saved, null, null, []);
        bulk.Note = $"{decisions.Count}건";
        db.Decisions.Add(bulk);
        db.Decisions.AddRange(decisions);
        db.MappingApprovals.AddRange(approvals);
        await db.SaveChangesAsync(ct);
        return new(LedgerOutcome.Saved, bulk.Id, null, targetIds);
    }

    // Explicit user review of the entire remaining Source inventory.
    public Task<LedgerResult> ExcludeRemainingAsync(Guid batchId, ExcludeRemainingBody body,
        MappingReviewScope scope, MappingBinding binding, string actor, CancellationToken ct, bool fileScoped = false) =>
        SaveReviewAsync(fileScoped, () => ExcludeRemainingCoreAsync(batchId, body, scope, binding, actor, ct, fileScoped), ct);

    async Task<LedgerResult> ExcludeRemainingCoreAsync(Guid batchId, ExcludeRemainingBody body,
        MappingReviewScope scope, MappingBinding binding, string actor, CancellationToken ct, bool fileScoped = false)
    {
        if (body.ResultVersion != binding.ResultVersion || body.ResultFingerprint != binding.ResultFingerprint ||
            body.TargetVersion != binding.TargetVersion || body.TargetFingerprint != binding.TargetFingerprint)
            return new(LedgerOutcome.Stale);
        if (body.SourceColumnIds is not { Count: > 0 } ids || body.ExpectedDecisionIds is not { } expected ||
            string.IsNullOrWhiteSpace(body.Reason) || body.Reason.Trim().Length > 500 ||
            ids.Distinct(StringComparer.Ordinal).Count() != ids.Count || expected.Distinct().Count() != expected.Count)
            return Invalid("이행 제외 대상과 검토 사유를 확인해 주세요.");
        var inventory = scope.Sources.Select(s => s.ColumnId).ToHashSet(StringComparer.Ordinal);
        var others = TargetEndpoints.OtherConfirmedRevisions(db, batchId, binding.TargetVersion);
        var active = await (from a in db.MappingApprovals.AsNoTracking()
                            join d in db.Decisions.AsNoTracking() on a.DecisionId equals d.Id
                            where a.BatchId == batchId && d.BatchId == batchId && !others.Contains(a.TargetVersion) &&
                                (!fileScoped || (a.SourceTableId == scope.TableId && a.SourceSystemId == scope.SystemId &&
                                    a.TargetVersion == binding.TargetVersion && a.ResultVersion == binding.ResultVersion)) &&
                                d.Stage == DecisionEndpoints.StageMapping && d.RevertedByDecisionId == null
                            select new { Approval = a, d.Action }).ToListAsync(ct);
        if (active.Any(x => x.Approval.SourceSystemId != scope.SystemId || x.Approval.SourceTableId != scope.TableId ||
                !inventory.Contains(x.Approval.SourceColumnId) || x.Approval.ResultVersion != binding.ResultVersion ||
                x.Approval.ResultFingerprint != binding.ResultFingerprint || x.Approval.TargetVersion != binding.TargetVersion ||
                x.Approval.TargetFingerprint != binding.TargetFingerprint || x.Action is not (Approve or Reject)) ||
            active.Select(x => x.Approval.SourceColumnId).Distinct(StringComparer.Ordinal).Count() != active.Count ||
            !expected.ToHashSet().SetEquals(active.Select(x => x.Approval.DecisionId)) ||
            !ids.ToHashSet(StringComparer.Ordinal).SetEquals(inventory.Except(active.Select(x => x.Approval.SourceColumnId))))
            return new(LedgerOutcome.Stale);
        var destinations = active.Where(x => x.Action == Approve && x.Approval.MappingType != "EXCLUDE")
            .Select(x => (x.Approval.TargetTableId, x.Approval.TargetColumnId)).ToArray();
        if (destinations.Distinct().Count() != destinations.Length ||
            destinations.Any(d => !scope.Targets.Any(t => t.TableId == d.TargetTableId && t.ColumnId == d.TargetColumnId)) ||
            scope.Targets.Where(t => t.IsPrimaryKey).Any(t => !destinations.Any(d => d.TargetTableId == t.TableId && d.TargetColumnId == t.ColumnId)))
            return Invalid("필수 타겟의 매핑을 먼저 승인해 주세요.");
        var decisions = new List<Decision>();
        var approvals = new List<MappingApproval>();
        foreach (var id in ids)
        {
            var requestId = Guid.NewGuid().ToString("D");
            var choice = new MappingDecisionBody("approve", requestId, new(scope.SystemId, scope.TableId, id),
                MappingType: "EXCLUDE", ProcessType: "NONE", SelectionKind: "reviewer_override",
                OverrideReason: body.Reason, ResultVersion: binding.ResultVersion, TargetVersion: binding.TargetVersion);
            if (!scope.Accepts(id, choice)) return Invalid("현재 원본 컬럼을 확인해 주세요.");
            var n = Normalize(choice, id);
            if (n.Error is not null) return Invalid(n.Error);
            var decision = new Decision { BatchId = batchId, Stage = DecisionEndpoints.StageMapping, Action = Approve,
                Target = $"{n.System}/{n.Table}/{n.Column}", Actor = actor, Note = "이행 제외 (일괄)" };
            decisions.Add(decision);
            approvals.Add(ToApproval(decision.Id, batchId, n, binding, actor, requestId));
        }
        db.Decisions.AddRange(decisions);
        db.MappingApprovals.AddRange(approvals);
        await db.SaveChangesAsync(ct);
        return new(LedgerOutcome.Saved);
    }

    // Validate all decisions before a single database save. Publication is separate.
    public Task<LedgerResult> CompleteReviewAsync(Guid batchId, CompleteMappingReviewBody body,
        MappingReviewScope scope, MappingBinding binding, string actor, CancellationToken ct, bool fileScoped = false) =>
        SaveReviewAsync(fileScoped, () => CompleteReviewCoreAsync(batchId, body, scope, binding, actor, ct, fileScoped), ct);

    async Task<LedgerResult> CompleteReviewCoreAsync(Guid batchId, CompleteMappingReviewBody body,
        MappingReviewScope scope, MappingBinding binding, string actor, CancellationToken ct, bool fileScoped = false)
    {
        if (body.ResultVersion != binding.ResultVersion || body.ResultFingerprint != binding.ResultFingerprint ||
            body.TargetVersion != binding.TargetVersion || body.TargetFingerprint != binding.TargetFingerprint)
            return new(LedgerOutcome.Stale);
        if (body.Items is not { Count: > 0 } items || items.Count > scope.Sources.Count ||
            body.ExpectedDecisionIds is not { } expected || expected.Distinct().Count() != expected.Count)
            return Invalid("전체 검토 항목과 판본을 확인해 주세요.");

        var inventory = scope.Sources.Select(s => s.ColumnId).ToHashSet(StringComparer.Ordinal);
        var others = TargetEndpoints.OtherConfirmedRevisions(db, batchId, binding.TargetVersion);
        var active = await (from a in db.MappingApprovals.AsNoTracking()
                            join d in db.Decisions.AsNoTracking() on a.DecisionId equals d.Id
                            where a.BatchId == batchId && d.BatchId == batchId && !others.Contains(a.TargetVersion) &&
                                (!fileScoped || (a.SourceTableId == scope.TableId && a.SourceSystemId == scope.SystemId &&
                                    a.TargetVersion == binding.TargetVersion && a.ResultVersion == binding.ResultVersion)) &&
                                d.Stage == DecisionEndpoints.StageMapping && d.RevertedByDecisionId == null
                            select new { Approval = a, d.Action }).ToListAsync(ct);
        if (active.Any(x => x.Approval.SourceSystemId != scope.SystemId || x.Approval.SourceTableId != scope.TableId ||
                !inventory.Contains(x.Approval.SourceColumnId) || x.Approval.ResultVersion != binding.ResultVersion ||
                x.Approval.ResultFingerprint != binding.ResultFingerprint || x.Approval.TargetVersion != binding.TargetVersion ||
                x.Approval.TargetFingerprint != binding.TargetFingerprint || x.Action is not (Approve or Reject)) ||
            active.Select(x => x.Approval.SourceColumnId).Distinct(StringComparer.Ordinal).Count() != active.Count ||
            !expected.ToHashSet().SetEquals(active.Select(x => x.Approval.DecisionId)))
            return new(LedgerOutcome.Stale);
        var decided = active.Select(x => x.Approval.SourceColumnId).ToHashSet(StringComparer.Ordinal);
        var destinations = new HashSet<(string?, string?)>();
        foreach (var x in active.Where(x => x.Action == Approve && x.Approval.MappingType != "EXCLUDE"))
            if (!scope.Targets.Any(t => t.TableId == x.Approval.TargetTableId && t.ColumnId == x.Approval.TargetColumnId) ||
                !destinations.Add((x.Approval.TargetTableId, x.Approval.TargetColumnId)))
                return new(LedgerOutcome.Stale);
        var requestIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var decisions = new List<Decision>();
        var approvals = new List<MappingApproval>();
        foreach (var item in items)
        {
            if (item?.Body is not { } choice || string.IsNullOrWhiteSpace(item.TargetId) ||
                choice.ResultVersion != binding.ResultVersion || choice.TargetVersion != binding.TargetVersion ||
                choice.SelectionKind != "reviewer_override" || !scope.Accepts(item.TargetId, choice))
                return Invalid("현재 원본·타겟 선택과 검토 사유를 확인해 주세요.");
            var n = Normalize(choice, item.TargetId);
            if (n.Error is not null) return Invalid(n.Error);
            if (!Guid.TryParseExact(n.RequestId, "D", out _) || !requestIds.Add(n.RequestId) || !decided.Add(n.Column))
                return Invalid("중복된 검토 항목이나 요청이 있어요.");
            if (n.Approve && !n.Exclude && !destinations.Add((n.TargetTable, n.TargetColumn)))
                return Invalid("하나의 타겟 컬럼에 여러 원본을 승인할 수 없어요.");
            var decision = new Decision { BatchId = batchId, Stage = DecisionEndpoints.StageMapping,
                Action = n.Action, Target = $"{n.System}/{n.Table}/{n.Column}", Actor = actor, Note = NoteFor(n) };
            decisions.Add(decision);
            approvals.Add(ToApproval(decision.Id, batchId, n, binding, actor, n.RequestId));
        }
        if (!inventory.SetEquals(decided))
            return Invalid("모든 원본 컬럼의 검토를 완료해 주세요.");
        // Use List.Contains in EF expressions to avoid the .NET 10 span overload.
        var requests = requestIds.ToList();
        if (await db.MappingApprovals.AsNoTracking().AnyAsync(a => a.BatchId == batchId &&
            a.RequestedBy == actor && requests.Contains(a.RequestId), ct))
            return new(LedgerOutcome.RequestConflict);
        db.Decisions.AddRange(decisions);
        db.MappingApprovals.AddRange(approvals);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException)
        {
            db.ChangeTracker.Clear();
            return new(LedgerOutcome.RequestConflict, null, "저장 충돌이 발생했어요. 현재 서버 장부를 다시 확인해 주세요.");
        }
        return new(LedgerOutcome.Saved);
    }

    public Task<LedgerResult> UndoAsync(Guid batchId, Guid decisionId, string actor, CancellationToken ct, bool fileScoped = false) =>
        SaveReviewAsync(fileScoped, () => UndoCoreAsync(batchId, decisionId, actor, ct), ct);

    async Task<LedgerResult> UndoCoreAsync(Guid batchId, Guid decisionId, string actor, CancellationToken ct)
    {
        var original = await db.Decisions.FirstOrDefaultAsync(d => d.Id == decisionId && d.BatchId == batchId && d.Stage == DecisionEndpoints.StageMapping, ct);
        if (original is null) return new(LedgerOutcome.NotFound);
        if (original.Action == DecisionEndpoints.Undo || original.RevertedByDecisionId != null)
            return new(LedgerOutcome.AlreadyUndone, null, "이미 되돌렸거나 되돌릴 수 없는 결정이에요.");
        var undo = new Decision
        {
            BatchId = batchId, Stage = DecisionEndpoints.StageMapping, Action = DecisionEndpoints.Undo,
            Target = original.Target, Actor = actor, Note = $"{original.Action} 되돌림",
        };
        db.Decisions.Add(undo);
        original.RevertedByDecisionId = undo.Id;
        if (original.Action == BulkApprove)
        {
            var childIds = await db.MappingApprovals.Where(a => a.BulkDecisionId == original.Id).Select(a => a.DecisionId).ToListAsync(ct);
            foreach (var child in await db.Decisions.Where(d => childIds.Contains(d.Id) && d.RevertedByDecisionId == null).ToListAsync(ct))
                child.RevertedByDecisionId = undo.Id;
        }
        await db.SaveChangesAsync(ct);
        return new(LedgerOutcome.Saved, undo.Id);
    }

    IQueryable<MappingApproval> ActiveApprovals(Guid batchId, string targetVersion)
    {
        var others = TargetEndpoints.OtherConfirmedRevisions(db, batchId, targetVersion);
        return from a in db.MappingApprovals
            join d in db.Decisions on a.DecisionId equals d.Id
            where a.BatchId == batchId && !others.Contains(a.TargetVersion) && d.RevertedByDecisionId == null
            select a;
    }

    Task<LedgerResult> SaveReviewAsync(bool fileScoped, Func<Task<LedgerResult>> save, CancellationToken ct)
    {
        if (!fileScoped || !db.Database.IsRelational()) return save();
        return db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            db.ChangeTracker.Clear();
            await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
            var result = await save();
            if (result.Outcome is LedgerOutcome.Saved or LedgerOutcome.Replayed)
                await transaction.CommitAsync(ct);
            return result;
        });
    }
}
