// 2026-11-29(일) [Gold 적재가 끝났는데 결과 화면이 안 뜬다는 제보] 배치의 Gold 적재 결과(상태 · 테이블별 건수)를 읽는 엔드포인트 추가
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public static class GoldResultEndpoints
{
    public static void MapGoldResult(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/batches/{batchId:guid}/gold-result", async (Guid batchId, MapsDbContext db, IGoldResultReader reader, HttpContext http, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            // 적재를 시작한 릴리스만 대상으로 한다 (GoldStatus는 우리 DB가 정확히 아는 값이라 Fabric 상태 문구를 추측하지 않는다)
            var release = await db.MappingExecutionReleases.AsNoTracking()
                .Where(r => r.BatchId == batchId && r.GoldMappingRunId != null && r.GoldStatus != null)
                .OrderByDescending(r => r.GoldStatus == "GOLD_LOADED").ThenByDescending(r => r.CreatedAt)
                .FirstOrDefaultAsync(ct);
            if (release?.GoldMappingRunId is not { } mappingRunId) return Results.NotFound();

            var load = LoadState(release.GoldStatus);
            var lookup = await reader.ReadAsync(mappingRunId, ct);
            var run = lookup.Rows?.Run;
            var exports = lookup.Rows?.Exports ?? [];
            var readCode = lookup.Outcome switch
            {
                GoldResultOutcome.NotConfigured => "not_configured",
                GoldResultOutcome.NotFound => "not_found",
                GoldResultOutcome.ReadFailed => "read_failed",
                _ => exports.Count == 0 ? "no_export_rows" : null,
            };

            return Results.Ok(new
            {
                mappingRunId,
                goldRunId = run?.GoldRunId,
                targetVersion = exports.Select(e => e.TargetVersion).FirstOrDefault(v => v is not null),
                startedAt = run?.StartedAt,
                finishedAt = run?.FinishedAt ?? release.GoldCompletedAt,
                loadState = load,
                // 2026-11-29(일) [내보내기는 GOLD_LOADED일 때만 열려서] 내보내기 가능 여부 추가
                exportReady = release.GoldStatus == "GOLD_LOADED",
                readCode,
                readDetail = lookup.Outcome == GoldResultOutcome.ReadFailed ? lookup.Detail : null,
                tables = exports.Select(e => new
                {
                    name = e.TargetTable,
                    load,
                    // 0은 확인된 0건이라 적재가 끝난 테이블에서만 건수를 준다
                    goldRows = load == "done" ? e.RowCount : null,
                    quarantinedRows = (long?)null,
                    csv = CsvState(e, load),
                    failureStage = load == "failed" ? run?.FailureStage : null,
                    failureReason = load == "failed" ? release.GoldCode ?? run?.ErrorCode : null,
                    schema = Array.Empty<object>(),
                }),
            });
        }).RequireAuthorization(Policies.AdminOrViewer);
    }

    // GOLD_LOADED · NOTHING_TO_LOAD · FAILED만 끝난 상태다 (DISPATCH_RESERVED · RUNNING은 진행 중)
    static string LoadState(string? status) => status switch
    {
        "GOLD_LOADED" or "NOTHING_TO_LOAD" => "done",
        "FAILED" => "failed",
        _ => "running",
    };

    // target_export.status는 AVAILABLE만 확인했다. 그 밖의 값은 오류 코드가 있으면 실패, 없으면 만드는 중으로 본다
    static string CsvState(GoldExportRow e, string load) =>
        e.Status == "AVAILABLE" && e.Downloadable ? "ready"
        : e.ErrorCode is not null ? "failed"
        : load == "failed" ? "none"
        : "making";
}
