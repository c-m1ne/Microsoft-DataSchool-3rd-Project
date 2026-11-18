// 2026-11-05(목) [결정 이력 · DQ 리뷰 · 매핑 결정을 우리 DB에 저장(데이터 팀 명세서: DQ 단계에 사람 검토 없음)]하려고 결정 엔드포인트 추가
using System.Security.Claims;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public record DqDecisionBody(List<string>? FileIds, string Decision);
public record DqUndoBody(List<string>? FileIds);
public record MappingDecisionBody(string Decision);
public record ApproveSureBody(string Scope, string? TableId);

public static class DecisionEndpoints
{
    const string StageDq = "DQ 리뷰";
    const string StageMapping = "AI 매핑";
    const string Undo = "되돌림";

    public static void MapDecisions(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/batches");
        // 2026-11-18(수) [회원사 계정이 다른 회원사의 제출을 열거나 바꾸지 못하게] 경로에 batchId가 있는 요청은 같은 회원사의 제출인지 확인하도록 추가
        g.AddEndpointFilter<RequesterBatchOwnerFilter>();

        // 화면이 "지금 진행 중인 배치"를 알 수 있게 가장 최근의 끝나지 않은 배치를 돌려준다 (회원사는 자기 배치만)
        g.MapGet("active", async (MapsDbContext db, ClaimsPrincipal u) =>
        {
            var q = db.Batches.AsNoTracking().Where(b => b.FinishedAt == null);
            // 2026-11-18(수) [표시 이름은 겹치거나 바뀔 수 있어서] Entra 로그인이면 내 회원사의 제출만 찾도록 수정
            var (access, mine) = await CompanyAccess.ResolveAsync(u, db);
            if (access is CompanyLookup.NoCompany or CompanyLookup.Inactive) return CompanyAccess.Denied(access);
            if (access == CompanyLookup.Found) q = q.Where(b => b.CompanyId == mine!.Id);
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
            var action = b.Decision == "silver" ? "Silver 반영" : "반려";
            foreach (var id in b.FileIds.Distinct())
            {
                if (await Active(db, batchId, StageDq, id) is not null) return Results.Conflict(new { message = "이미 결정한 파일이 있어요. 되돌린 뒤 다시 결정해 주세요.", fileId = id });
                db.Decisions.Add(New(batchId, StageDq, action, id, u));
            }
            await db.SaveChangesAsync();
            return Results.NoContent();
        }).RequireAuthorization(Policies.AdminOnly);

        g.MapPost("{batchId:guid}/dq-review/decisions/undo", async (Guid batchId, DqUndoBody b, MapsDbContext db, ClaimsPrincipal u) =>
        {
            if (b.FileIds is not { Count: > 0 }) return Results.BadRequest(new { message = "되돌릴 파일을 선택해 주세요." });
            var undone = 0;
            foreach (var id in b.FileIds.Distinct())
                if (await Active(db, batchId, StageDq, id) is { } d) { Revert(db, d, u); undone++; }
            if (undone == 0) return Results.Conflict(new { message = "되돌릴 결정이 없어요." });
            await db.SaveChangesAsync();
            return Results.NoContent();
        }).RequireAuthorization(Policies.AdminOnly);

        g.MapPost("{batchId:guid}/mapping/{targetId}/decision", async (Guid batchId, string targetId, MappingDecisionBody b, MapsDbContext db, ClaimsPrincipal u) =>
        {
            if (b.Decision is not ("approve" or "reject")) return Results.BadRequest(new { message = "결정을 확인해 주세요." });
            if (!await db.Batches.AnyAsync(x => x.Id == batchId)) return Results.NotFound();
            if (await Active(db, batchId, StageMapping, targetId) is not null) return Results.Conflict(new { message = "이미 결정한 컬럼이에요. 되돌린 뒤 다시 결정해 주세요." });
            db.Decisions.Add(New(batchId, StageMapping, b.Decision == "approve" ? "승인" : "반려", targetId, u));
            await db.SaveChangesAsync();
            return Results.NoContent();
        }).RequireAuthorization(Policies.AdminOnly);

        // 일괄 승인은 결정 한 건으로 남겨서, 한 번에 되돌릴 수 있게 한다
        g.MapPost("{batchId:guid}/mapping/approve-sure", async (Guid batchId, ApproveSureBody b, MapsDbContext db, ClaimsPrincipal u) =>
        {
            if (b.Scope is not ("table" or "all") || (b.Scope == "table" && string.IsNullOrWhiteSpace(b.TableId))) return Results.BadRequest(new { message = "범위를 확인해 주세요." });
            if (!await db.Batches.AnyAsync(x => x.Id == batchId)) return Results.NotFound();
            var target = b.Scope == "all" ? "전체" : $"표 {b.TableId}";
            var d = New(batchId, StageMapping, "일괄 승인", target, u);
            db.Decisions.Add(d);
            await db.SaveChangesAsync();
            return Results.Ok(new { decisionId = d.Id });
        }).RequireAuthorization(Policies.AdminOnly);

        g.MapPost("{batchId:guid}/decisions/{decisionId:guid}/undo", async (Guid batchId, Guid decisionId, MapsDbContext db, ClaimsPrincipal u) =>
        {
            var d = await db.Decisions.FirstOrDefaultAsync(x => x.Id == decisionId && x.BatchId == batchId);
            if (d is null) return Results.NotFound();
            if (d.Action == Undo || d.RevertedByDecisionId != null) return Results.Conflict(new { message = "이미 되돌렸거나 되돌릴 수 없는 결정이에요." });
            Revert(db, d, u);
            await db.SaveChangesAsync();
            return Results.NoContent();
        }).RequireAuthorization(Policies.AdminOnly);
    }

    static Decision New(Guid batchId, string stage, string action, string target, ClaimsPrincipal u, string? note = null) =>
        new() { BatchId = batchId, Stage = stage, Action = action, Target = target, Actor = u.Identity?.Name ?? "", Note = note };

    static Task<Decision?> Active(MapsDbContext db, Guid batchId, string stage, string target) =>
        db.Decisions.FirstOrDefaultAsync(d => d.BatchId == batchId && d.Stage == stage && d.Target == target && d.Action != Undo && d.RevertedByDecisionId == null);

    // 결정은 지우지 않고 "되돌림" 기록을 새로 남기며 원래 결정에 연결한다
    static void Revert(MapsDbContext db, Decision original, ClaimsPrincipal u)
    {
        var undo = New(original.BatchId, original.Stage, Undo, original.Target, u, $"{original.Action} 되돌림");
        db.Decisions.Add(undo);
        original.RevertedByDecisionId = undo.Id;
    }
}
