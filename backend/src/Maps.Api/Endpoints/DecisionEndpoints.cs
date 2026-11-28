// 2026-11-05(목) [결정 이력 · DQ 리뷰 · 매핑 결정을 우리 DB에 저장(데이터 팀 명세서: DQ 단계에 사람 검토 없음)]하려고 결정 엔드포인트 추가
using System.Security.Claims;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public record DqDecisionBody(List<string>? FileIds, string Decision);
// 2026-11-20(금) [승인한 파일만 Silver에 반영하려고] 반영할 파일 목록 요청 타입 추가
public record DqLoadBody(List<string>? FileIds);
public record DqUndoBody(List<string>? FileIds);
public record ApproveSureBody(string Scope, string? TableId);

public static class DecisionEndpoints
{
    const string StageDq = "DQ 리뷰";
    // 2026-11-22(일) [장부 서비스에서도 같은 값을 쓰려고] StageMapping, Undo를 internal로 변경
    internal const string StageMapping = "AI 매핑";
    internal const string Undo = "되돌림";

    public static void MapDecisions(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/batches");
        // 2026-11-18(수) [회원사 계정이 다른 회원사의 제출을 열거나 바꾸지 못하게] 경로에 batchId가 있는 요청은 같은 회원사의 제출인지 확인하도록 추가
        g.AddEndpointFilter<RequesterBatchOwnerFilter>();

        // 화면이 "지금 진행 중인 배치"를 알 수 있게 가장 최근의 끝나지 않은 배치를 돌려준다 (회원사는 자기 배치만)
        // 2026-11-23(월) [여러 회원사에 속한 계정이 고른 회원사의 제출만 보려고] 선택 쿼리 companyId 추가 (보내지 않으면 소속 회원사 전체)
        g.MapGet("active", async (Guid? companyId, MapsDbContext db, ClaimsPrincipal u) =>
        {
            var q = db.Batches.AsNoTracking().Where(b => b.FinishedAt == null);
            // 2026-11-18(수) [표시 이름은 겹치거나 바뀔 수 있어서] Entra 로그인이면 내 회원사의 제출만 찾도록 수정
            var (access, mine) = await CompanyAccess.ResolveAsync(u, db);
            if (access is CompanyLookup.NoCompany or CompanyLookup.Inactive) return CompanyAccess.Denied(access);
            if (access == CompanyLookup.Found)
            {
                if (CompanyAccess.Scope(mine, companyId) is not { } ids) return Results.NotFound();
                q = q.Where(b => ids.Contains(b.CompanyId));
            }
            else if (u.IsInRole(Roles.Requester)) { var me = u.Identity?.Name ?? ""; q = q.Where(b => b.CreatedBy == me); }
            var b = await q.OrderByDescending(x => x.CreatedAt).FirstOrDefaultAsync();
            return b is null ? Results.NotFound() : Results.Ok(new { id = b.Id, runId = b.RunId, ingestDate = b.IngestDate, startedAt = b.StartedAt, submittedAt = b.SubmittedAt, reviewedAt = b.ReviewedAt });
        }).RequireAuthorization();

        g.MapGet("{batchId:guid}/history", async (Guid batchId, MapsDbContext db) =>
            (await db.Decisions.AsNoTracking().Where(d => d.BatchId == batchId).OrderByDescending(d => d.At).ToListAsync())
                .Select(d => new { time = d.At.AddHours(9).ToString("yyyy-MM-dd HH:mm"), stage = d.Stage, action = d.Action, target = d.Target, who = d.Actor, note = d.Note, reverted = d.RevertedByDecisionId != null }))
            .RequireAuthorization(Policies.AdminOrViewer);

        g.MapGet("{batchId:guid}/decisions", async (Guid batchId, string? stage, MapsDbContext db) =>
            (await db.Decisions.AsNoTracking().Where(d => d.BatchId == batchId && (stage == null || d.Stage == stage)).OrderByDescending(d => d.At).ToListAsync())
                .Select(d => new { id = d.Id, stage = d.Stage, action = d.Action, target = d.Target, who = d.Actor, at = d.At, reverted = d.RevertedByDecisionId != null }))
            .RequireAuthorization(Policies.AdminOrViewer);

        g.MapPost("{batchId:guid}/dq-review/decisions", async (Guid batchId, DqDecisionBody b, MapsDbContext db, ClaimsPrincipal u) =>
        {
            if (b.Decision is not ("silver" or "reject") || b.FileIds is not { Count: > 0 }) return Results.BadRequest(new { message = "결정과 파일을 확인해 주세요." });
            if (!await db.Batches.AnyAsync(x => x.Id == batchId)) return Results.NotFound();
            // 2026-11-20(금) [승인과 반영을 나눠서] silver 결정은 승인으로 기록하고, 실제 반영은 silver-load로 따로 시작하도록 수정
            var action = b.Decision == "silver" ? SilverLoad.Approve : "반려";
            foreach (var id in b.FileIds.Distinct())
            {
                if (await Active(db, batchId, StageDq, id) is not null) return Results.Conflict(new { message = "이미 결정한 파일이 있어요. 되돌린 뒤 다시 결정해 주세요.", fileId = id });
                db.Decisions.Add(New(batchId, StageDq, action, id, u));
            }
            await db.SaveChangesAsync();
            return Results.NoContent();
        }).RequireAuthorization(Policies.AdminOnly);

        // 2026-11-20(금) [승인한 파일만 Silver에 반영하려고] 승인한 파일의 Silver 적재 파이프라인을 시작하는 엔드포인트 추가 (시작한 뒤에는 되돌릴 수 없고, 실패한 파일만 다시 시작할 수 있다)
        g.MapPost("{batchId:guid}/dq-review/silver-load", async (Guid batchId, DqLoadBody b, MapsDbContext db, IFabricGateway fabric, Microsoft.Extensions.Caching.Memory.IMemoryCache cache, ClaimsPrincipal u, ILogger<Program> log, CancellationToken ct) =>
        {
            if (b.FileIds is not { Count: > 0 }) return Results.BadRequest(new { message = "반영할 파일을 선택해 주세요." });
            if (await db.Batches.AsNoTracking().FirstOrDefaultAsync(x => x.Id == batchId, ct) is not { } batch) return Results.NotFound();
            if (batch.RejectedAt is not null) return Results.Conflict(new { message = "취소된 제출이에요." });
            if (batch.FinishedAt is not null) return Results.Conflict(new { message = "이미 종료한 제출이에요." });

            var approved = (await db.Decisions.AsNoTracking()
                    .Where(d => d.BatchId == batchId && d.Stage == StageDq && d.Action != Undo && d.RevertedByDecisionId == null)
                    .ToListAsync(ct))
                .Where(d => SilverLoad.IsApprove(d.Action)).Select(d => d.Target).ToHashSet();
            var starts = await SilverLoad.LatestStartsAsync(db, batchId, ct);
            var ids = b.FileIds.Distinct().ToList();
            foreach (var id in ids)
            {
                if (!approved.Contains(id)) return Results.Conflict(new { message = "승인한 파일만 Silver에 반영할 수 있어요.", fileId = id });
                if (starts.TryGetValue(id, out var run) && await SilverLoad.RunStatusAsync(fabric, cache, run, log, ct) != "failed")
                    return Results.Conflict(new { message = "이미 Silver에 반영 중이거나 반영을 마친 파일이 있어요.", fileId = id });
            }

            string? runId;
            try { runId = await fabric.StartSilverLoadAsync(batchId.ToString(), ids, ct); }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "Silver 적재 시작에 실패했어요. batch={BatchId}", batchId);
                return Results.Json(new { message = "Silver 반영을 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
            }
            if (runId is null) return Results.Conflict(new { code = "SILVER_NOT_CONFIGURED", message = "Silver 적재 파이프라인이 아직 설정되지 않았어요. 데이터 팀에 문의해 주세요." });

            foreach (var id in ids) db.Decisions.Add(New(batchId, StageDq, SilverLoad.StartAction, id, u, runId));
            await db.SaveChangesAsync(ct);
            return Results.Accepted($"/api/batches/{batchId}", new { silverRunId = runId });
        }).RequireAuthorization(Policies.AdminOnly);

        g.MapPost("{batchId:guid}/dq-review/decisions/undo", async (Guid batchId, DqUndoBody b, MapsDbContext db, ClaimsPrincipal u) =>
        {
            if (b.FileIds is not { Count: > 0 }) return Results.BadRequest(new { message = "되돌릴 파일을 선택해 주세요." });
            // 2026-11-20(금) [Silver에 반영을 시작한 뒤에는 되돌릴 수 없어서] 반영을 시작한 파일이 있으면 막도록 추가
            var started = await SilverLoad.LatestStartsAsync(db, batchId, default);
            if (b.FileIds.Any(started.ContainsKey)) return Results.Conflict(new { message = "Silver에 반영을 시작한 파일은 되돌릴 수 없어요." });
            var undone = 0;
            foreach (var id in b.FileIds.Distinct())
                if (await Active(db, batchId, StageDq, id) is { } d) { Revert(db, d, u); undone++; }
            if (undone == 0) return Results.Conflict(new { message = "되돌릴 결정이 없어요." });
            await db.SaveChangesAsync();
            return Results.NoContent();
        }).RequireAuthorization(Policies.AdminOnly);

        // 2026-11-22(일) [승인 · 반려를 DB 장부에 남기려고] 권한 검사를 통과하면 MappingLedger에 저장하도록 수정 (기본 구현은 계속 409)
        g.MapGet("{batchId:guid}/mapping/review", MappingReviewEndpoints.ReadAsync)
            .RequireAuthorization(Policies.AdminOnly);

        g.MapPost("{batchId:guid}/mapping/complete-review", async (Guid batchId, CompleteMappingReviewBody b,
            IMappingAuthority authority, MappingLedger ledger, ClaimsPrincipal u, CancellationToken ct, Guid? fileId = null) =>
        {
            var auth = await authority.CheckAsync(batchId, fileId, ct);
            if (!auth.Allowed || auth.Binding is null || auth.Scope is null) return MappingAuthorityRequired();
            return LedgerResponse(await ledger.CompleteReviewAsync(batchId, b, auth.Scope, auth.Binding, u.Identity?.Name ?? "", ct,
                fileId is not null));
        }).RequireAuthorization(Policies.AdminOnly);

        g.MapPost("{batchId:guid}/mapping/{targetId}/decision", async (Guid batchId, string targetId, MappingDecisionBody b, MapsDbContext db, IMappingAuthority authority, MappingLedger ledger, ClaimsPrincipal u, HttpContext context, CancellationToken ct, Guid? fileId = null) =>
        {
            if (b.Decision is not ("approve" or "reject")) return Results.BadRequest(new { message = "결정을 확인해 주세요." });
            if (!await db.Batches.AnyAsync(x => x.Id == batchId, ct)) return Results.NotFound();
            var auth = await authority.CheckAsync(batchId, fileId, ct);
            if (!auth.Allowed || auth.Binding is null || auth.Scope is not { } reviewScope)
                return MappingAuthorityRequired();
            if (b.ResultVersion != auth.Binding.ResultVersion || b.TargetVersion != auth.Binding.TargetVersion)
                return Results.Conflict(new { code = "AI_MAPPING_STALE_VERSION", message = "현재 추천 결과와 타겟 판본을 다시 조회해 주세요." });
            if (!reviewScope.Accepts(targetId, b))
                return Results.BadRequest(new { code = "AI_MAPPING_REVIEW_INVALID", message = "현재 Source·Target 식별자와 검토 방식 및 사유를 확인해 주세요." });
            if (fileId is null && b.Decision == "approve" && b.MappingType != "EXCLUDE")
            {
                var others = TargetEndpoints.OtherConfirmedRevisions(db, batchId, auth.Binding.TargetVersion);
                var occupied = await (from a in db.MappingApprovals.AsNoTracking()
                                      join d in db.Decisions.AsNoTracking() on a.DecisionId equals d.Id
                                      where a.BatchId == batchId && d.BatchId == batchId && d.Stage == StageMapping &&
                                        d.Action == MappingLedger.Approve && d.RevertedByDecisionId == null && !others.Contains(a.TargetVersion) &&
                                        a.TargetTableId == b.TargetTableId && a.TargetColumnId == targetId &&
                                        a.SourceColumnId != b.Source!.ColumnId
                                      select a.Id).AnyAsync(ct);
                if (occupied) return Results.Conflict(new { code = "AI_MAPPING_TARGET_OCCUPIED", message = "이미 다른 원본 컬럼에 승인된 타겟입니다." });
            }
            var result = await ledger.DecideAsync(batchId, targetId, b, auth.Binding, u.Identity?.Name ?? "", ct, fileId is not null);
            if (result.Outcome is LedgerOutcome.Saved or LedgerOutcome.Replayed)
                context.Response.Headers["X-Maps-Target-Delivery"] = "target_delivery_explicit_required";
            return LedgerResponse(result);
        }).RequireAuthorization(Policies.AdminOnly);

        // 2026-11-22(일) [확실한 n개 승인도 장부에 남기려고] 권한 검사와 후보 계산을 통과하면 일괄 승인을 저장하도록 수정 (기본 구현은 계속 409)
        g.MapPost("{batchId:guid}/mapping/exclude-remaining", async (Guid batchId, ExcludeRemainingBody b,
            MapsDbContext db, IMappingAuthority authority, MappingLedger ledger, ClaimsPrincipal u, HttpContext context, CancellationToken ct, Guid? fileId = null) =>
        {
            var auth = await authority.CheckAsync(batchId, fileId, ct);
            if (!auth.Allowed || auth.Binding is null || auth.Scope is null) return MappingAuthorityRequired();
            var result = await ledger.ExcludeRemainingAsync(batchId, b, auth.Scope, auth.Binding, u.Identity?.Name ?? "", ct, fileId is not null);
            if (result.Outcome == LedgerOutcome.Saved)
                context.Response.Headers["X-Maps-Target-Delivery"] = "target_delivery_explicit_required";
            return LedgerResponse(result);
        }).RequireAuthorization(Policies.AdminOnly);

        g.MapPost("{batchId:guid}/mapping/approve-sure", async (Guid batchId, ApproveSureBody b, MapsDbContext db, IMappingAuthority authority, IMappingCandidateSource source, MappingLedger ledger, ClaimsPrincipal u, HttpContext context, CancellationToken ct) =>
        {
            if (b.Scope is not ("table" or "all") || (b.Scope == "table" && string.IsNullOrWhiteSpace(b.TableId))) return Results.BadRequest(new { message = "범위를 확인해 주세요." });
            if (!await db.Batches.AnyAsync(x => x.Id == batchId, ct)) return Results.NotFound();
            var auth = await authority.CheckAsync(batchId, ct);
            if (!auth.Allowed || auth.Binding is null) return MappingAuthorityRequired();
            var sure = await source.GetSureAsync(batchId, b.Scope, b.TableId?.Trim(), ct);
            if (sure is null) return Results.Json(new { code = "AI_MAPPING_NOT_CONNECTED", message = "AI 매핑 결과가 아직 연결되지 않았어요." }, statusCode: StatusCodes.Status503ServiceUnavailable);
            if (sure.Count > 0 && auth.Scope is null) return MappingAuthorityRequired();
            var r = await ledger.BulkApproveAsync(batchId, b.Scope == "all" ? "all" : $"table:{b.TableId!.Trim()}", sure, auth.Binding, auth.Scope, u.Identity?.Name ?? "", ct);
            if (r.Outcome != LedgerOutcome.Saved) return LedgerResponse(r);
            context.Response.Headers["X-Maps-Target-Delivery"] = "target_delivery_explicit_required";
            return Results.Ok(new { decisionId = r.DecisionId, approvedTargetIds = r.TargetIds, approvedCount = r.TargetIds!.Count, resultVersion = auth.Binding.ResultVersion });
        }).RequireAuthorization(Policies.AdminOnly);

        g.MapPost("{batchId:guid}/decisions/{decisionId:guid}/undo", async (Guid batchId, Guid decisionId, MapsDbContext db, IMappingAuthority authority, MappingLedger ledger, ClaimsPrincipal u, CancellationToken ct, Guid? fileId = null) =>
        {
            var d = await db.Decisions.FirstOrDefaultAsync(x => x.Id == decisionId && x.BatchId == batchId, ct);
            if (d is null) return Results.NotFound();
            // 2026-11-22(일) [매핑 되돌림도 같은 권한 검사를 거치게] 통과하면 장부에 되돌림을 남기도록 수정
            if (d.Stage == StageMapping)
            {
                var gate = await authority.CheckAsync(batchId, fileId, ct);
                if (!gate.Allowed || gate.Binding is null || (fileId is not null && gate.Scope is null))
                    return MappingAuthorityRequired();
                var revision = gate.Binding.TargetVersion;
                var source = gate.Scope;
                if (!await db.MappingApprovals.AsNoTracking().AnyAsync(a => a.BatchId == batchId &&
                    (fileId == null || (a.SourceTableId == source!.TableId && a.SourceSystemId == source.SystemId &&
                        a.ResultVersion == gate.Binding.ResultVersion)) &&
                    a.TargetVersion == revision && (a.DecisionId == decisionId || a.BulkDecisionId == decisionId), ct))
                    return Results.Conflict(new { code = "AI_MAPPING_STALE_VERSION" });
                return LedgerResponse(await ledger.UndoAsync(batchId, decisionId, u.Identity?.Name ?? "", ct, fileId is not null));
            }
            if (d.Stage == TargetEndpoints.StageTarget && (d.Action == TargetEndpoints.SelectDesign || d.Action == TargetEndpoints.Confirm))
                return Results.Conflict(new { code = "TARGET_SCOPE_CHANGED", message = "타겟 관리 화면에서 판본을 선택하거나 확정을 취소해 주세요." });
            if (d.Action == Undo || d.RevertedByDecisionId != null) return Results.Conflict(new { message = "이미 되돌렸거나 되돌릴 수 없는 결정이에요." });
            // 2026-11-20(금) [Silver에 반영을 시작한 뒤에는 되돌릴 수 없어서] 반영 시작 기록과, 반영을 시작한 파일의 승인은 되돌리지 못하게 추가
            if (d.Stage == StageDq && (d.Action == SilverLoad.StartAction || (SilverLoad.IsApprove(d.Action) && (await SilverLoad.LatestStartsAsync(db, batchId, default)).ContainsKey(d.Target))))
                return Results.Conflict(new { message = "Silver에 반영을 시작한 결정은 되돌릴 수 없어요." });
            Revert(db, d, u);
            await db.SaveChangesAsync();
            return Results.NoContent();
        }).RequireAuthorization(Policies.AdminOnly);
    }

    // These requests lack the finalized standardization, Target, and current DQ revisions.
    static IResult MappingAuthorityRequired() => Results.Conflict(new {
        code = "AI_MAPPING_AUTHORITY_REQUIRED",
        message = "현재 배치의 표준화 확정, Target 전체 확정, DQ 판본을 검증한 뒤 매핑을 변경할 수 있어요.",
    });

    // 2026-11-22(일) [장부 결과를 API 계약의 상태 코드로 바꾸려고] 변환 함수 추가
    static IResult LedgerResponse(LedgerResult r) => r.Outcome switch
    {
        LedgerOutcome.Saved or LedgerOutcome.Replayed => Results.NoContent(),
        LedgerOutcome.Invalid => Results.BadRequest(new { message = r.Message }),
        LedgerOutcome.NotFound => Results.NotFound(),
        LedgerOutcome.Stale => Results.Conflict(new { code = "AI_MAPPING_STALE_VERSION", message = r.Message }),
        LedgerOutcome.AlreadyDecided => Results.Conflict(new { code = "AI_MAPPING_ALREADY_DECIDED", message = r.Message }),
        LedgerOutcome.RequestConflict => Results.Conflict(new { code = "AI_MAPPING_REQUEST_CONFLICT", message = r.Message }),
        _ => Results.Conflict(new { message = r.Message }),
    };

    static Decision New(Guid batchId, string stage, string action, string target, ClaimsPrincipal u, string? note = null) =>
        new() { BatchId = batchId, Stage = stage, Action = action, Target = target, Actor = u.Identity?.Name ?? "", Note = note };

    static Task<Decision?> Active(MapsDbContext db, Guid batchId, string stage, string target) =>
        db.Decisions.FirstOrDefaultAsync(d => d.BatchId == batchId && d.Stage == stage && d.Target == target && d.Action != Undo && d.Action != SilverLoad.StartAction && d.RevertedByDecisionId == null);

    // 결정은 지우지 않고 "되돌림" 기록을 새로 남기며 원래 결정에 연결한다
    static void Revert(MapsDbContext db, Decision original, ClaimsPrincipal u)
    {
        var undo = New(original.BatchId, original.Stage, Undo, original.Target, u, $"{original.Action} 되돌림");
        db.Decisions.Add(undo);
        original.RevertedByDecisionId = undo.Id;
    }
}
