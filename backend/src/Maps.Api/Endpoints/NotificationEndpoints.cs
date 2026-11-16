// 2026-11-16(월) [제출 완료 화면의 Teams 알림(SCR-012)]을 보내려고 알림 엔드포인트 추가
using System.Security.Claims;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public record TeamsNoticeBody(string Target, Guid BatchId);

public static class NotificationEndpoints
{
    const string Stage = "알림";

    public static void MapNotifications(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/notifications/teams", async (TeamsNoticeBody body, MapsDbContext db, BronzeSnapshotService snapshots, ITeamsNotifier teams, ClaimsPrincipal u, ILogger<Program> log, CancellationToken ct) =>
        {
            if (body.Target is not ("admin" or "requester")) return Results.BadRequest(new { message = "알림 대상이 올바르지 않아요." });
            if (!teams.IsConfigured(body.Target)) return Results.Json(new { message = "Teams 알림이 아직 설정되지 않았어요." }, statusCode: StatusCodes.Status503ServiceUnavailable);
            if (await db.Batches.FindAsync([body.BatchId], ct) is not { } b) return Results.NotFound();
            if (b.SubmittedAt is null) return Results.Conflict(new { message = "제출한 뒤에 알릴 수 있어요." });

            var who = body.Target == "admin" ? "관리자" : "요청사";
            if (await db.Decisions.AnyAsync(d => d.BatchId == b.Id && d.Stage == Stage && d.Target == who && d.RevertedByDecisionId == null, ct))
                return Results.Conflict(new { message = "이미 알렸어요." });

            try
            {
                var (_, snap) = await snapshots.GetAsync(b, ct);
                if (snap is null) return Results.Conflict(new { message = "적재 결과를 아직 읽을 수 없어요. 잠시 뒤 다시 시도해 주세요." });
                var company = (await db.Companies.FindAsync([b.CompanyId], ct))?.Name ?? "";
                var submitted = b.SubmittedAt.Value.AddHours(9).ToString("yyyy-MM-dd HH:mm");
                var text = body.Target == "admin"
                    ? $"{company} 회원사가 데이터를 제출했어요. 파일 {snap.FileCount}개 · 원본 {snap.OriginalRows:N0}건 · 오류 {snap.ErrorCount}건 · 제출 {submitted}. 관리자 화면에서 확인해 주세요."
                    : $"{company} 회원사가 보내 주신 데이터를 잘 받았어요. 관리자가 확인한 뒤 마이그레이션을 이어서 진행할게요.";

                await teams.SendAsync(body.Target, text, ct);

                var d = new Decision { BatchId = b.Id, Stage = Stage, Action = "Teams 알림", Target = who, Actor = u.Identity?.Name ?? "" };
                db.Decisions.Add(d);
                await db.SaveChangesAsync(ct);
                return Results.Ok(new { sentAt = d.At.AddHours(9).ToString("yyyy-MM-dd HH:mm") });
            }
            catch (TeamsSendException ex)
            {
                log.LogError("Teams 알림을 보내지 못했어요. batch={BatchId} target={Target} status={Status} reason={Reason}", b.Id, body.Target, ex.StatusCode, ex.Message);
                return Results.Json(new { message = "Teams로 보내지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "Teams 알림 준비에 실패했어요. batch={BatchId}", b.Id);
                return Results.Json(new { message = "Teams로 보내지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
            }
        }).RequireAuthorization(p => p.RequireRole(Roles.Requester, Roles.Admin));
    }
}
