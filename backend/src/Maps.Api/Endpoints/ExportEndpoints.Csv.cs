// 2026-11-30(월) [Gold 테이블을 CSV로 내려받으려고] 관리자 전용 CSV 내려받기 엔드포인트 추가 (원본 값, 서버에 파일을 남기지 않음)
using System.Security.Claims;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public static partial class ExportEndpoints
{
    static void MapCsv(RouteGroupBuilder g) =>
        g.MapGet("csv", async (Guid batchId, string? table, MapsDbContext db, IGoldTableReader reader, ClaimsPrincipal u, HttpContext http, CancellationToken ct) =>
        {
            if (!IsValidTable(table ?? ""))
                return Results.BadRequest(new { code = "export_table_invalid", message = "테이블 이름을 확인해 주세요." });
            if (await db.Batches.AsNoTracking().FirstOrDefaultAsync(b => b.Id == batchId, ct) is not { } batch) return Results.NotFound();
            if (batch.RejectedAt is not null) return Results.Conflict(new { code = "batch_rejected", message = "반려된 배치는 내려받을 수 없어요." });
            if (!await db.MappingExecutionReleases.AsNoTracking().AnyAsync(r => r.BatchId == batchId && r.GoldStatus == "GOLD_LOADED", ct))
                return Results.Conflict(new { code = "gold_not_loaded", message = "Gold 적재가 끝난 뒤에 내려받을 수 있어요." });

            var name = $"{table}_{DateTime.UtcNow.AddHours(9):yyyyMMdd_HHmmss}.csv";
            var sink = new GoldCsvSink(http.Response, name);
            var outcome = await reader.ReadAsync(table!, sink, ct);
            if (sink.Started)
            {
                // 이미 일부를 보낸 뒤 실패하면 정상 파일처럼 끝나지 않도록 연결을 끊는다
                if (outcome != GoldReadOutcome.Done) { http.Abort(); return Results.Empty; }
                await sink.FinishAsync();
                db.Decisions.Add(Record(batchId, "CSV 내려받기", table!, u));
                await db.SaveChangesAsync(CancellationToken.None);
                return Results.Empty;
            }
            return outcome switch
            {
                GoldReadOutcome.NotConfigured => Results.Json(new { code = "gold_read_not_configured", message = "Gold 테이블 읽기 설정이 아직 없어요." }, statusCode: 503),
                GoldReadOutcome.NotFound => Results.NotFound(new { code = "gold_table_not_found", message = "Gold 테이블을 찾지 못했어요. 이름을 확인해 주세요." }),
                _ => Results.Json(new { code = "gold_read_failed", message = "Gold 테이블을 읽지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: 502),
            };
        }).RequireAuthorization(Policies.AdminOnly);
}
