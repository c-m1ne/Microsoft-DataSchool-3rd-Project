// 2026-11-25(수) [적재 후 프로파일링 전에 종료하면 Landing과 Bronze 데이터를 함께 지우려고] 종료 후 데이터 삭제(시작 · 재시도 겸용)와 삭제 상태 조회 엔드포인트 추가
using System.Security.Claims;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public static partial class BatchEndpoints
{
    public const string DeleteBronze = "bronze";
    public const string DeleteLandingOnlyLoadFailed = "landing_only_load_failed";
    public const string DeleteLandingOnlyNotConfigured = "landing_only_not_configured";

    static void MapDataDelete(RouteGroupBuilder g)
    {
        // 처음 누르면 종료하고 지우기 시작하고, 이어서 누르면 못 끝낸 부분(Landing · 실패한 파일)만 다시 한다. 같은 파일에 삭제가 진행 중이면 다시 부르지 않는다
        g.MapPost("{batchId:guid}/finish-delete", async (Guid batchId, MapsDbContext db, IFabricGateway fabric, IUploadUrlIssuer issuer, BronzeSnapshotService snapshots,
            IConfiguration cfg, ClaimsPrincipal u, ILogger<Program> log, CancellationToken ct) =>
        {
            if (await db.Batches.Include(x => x.Files).FirstOrDefaultAsync(x => x.Id == batchId, ct) is not { } b) return Results.NotFound();
            var first = b.DataDeleteRequestedAt is null;
            if (first && b.FinishedAt is not null) return Results.Conflict(new { message = b.RejectedAt is not null ? "이미 반려한 제출이에요." : "이미 종료한 제출이에요." });
            if (b.StartedAt is null) return Results.Conflict(new { code = "NOT_LOADED", message = "적재를 시작하지 않은 제출은 반려해 주세요." });
            if (first && b.ProfilingRunId is not null) return Results.Conflict(new { code = "PROFILING_STARTED", message = "프로파일링을 시작한 건은 데이터를 지울 수 없어요." });

            if (first)
            {
                string mode;
                if (b.FabricRunId is null) mode = DeleteLandingOnlyNotConfigured;
                else
                {
                    FabricRunInfo? run;
                    try { run = await fabric.GetRunAsync(b.FabricRunId, ct); }
                    catch (Exception ex) when (ex is not OperationCanceledException)
                    {
                        log.LogError(ex, "종료 전 Fabric 적재 상태 확인에 실패했어요. batch={BatchId}", batchId);
                        return Results.Json(new { message = "적재 상태를 확인하지 못해 종료할 수 없어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
                    }
                    if (run is null || run.Status == "unknown") return Results.Conflict(new { code = "LOAD_UNKNOWN", message = "적재 상태를 확인하지 못해 종료할 수 없어요." });
                    if (run.Status == "running") return Results.Conflict(new { code = "LOADING", message = "적재가 끝난 뒤에 종료할 수 있어요." });
                    mode = run.Status == "succeeded" ? DeleteBronze : DeleteLandingOnlyLoadFailed;
                }
                var now = DateTime.UtcNow;
                b.DataDeleteRequestedAt = now;
                b.DataDeleteMode = mode;
                b.FinishedAt = now;
                db.Decisions.Add(new Decision { BatchId = b.Id, Stage = "종료", Action = "종료 후 데이터 삭제", Target = b.RunId, Actor = u.Identity?.Name ?? "", Note = mode switch
                {
                    DeleteLandingOnlyLoadFailed => "적재가 실패한 건이라 Landing 파일만 지웠어요",
                    DeleteLandingOnlyNotConfigured => "Fabric 설정이 없어 Landing 파일만 지웠어요",
                    _ => null,
                } });
                await db.SaveChangesAsync(ct);
                snapshots.Forget(b.Id);
            }

            // Landing을 먼저 지운다. 실패하면 Fabric은 부르지 않고 다시 누르게 한다
            var landing = "none";
            try { landing = await issuer.DeleteFolderAsync(BatchFolder(cfg, b)) ? "deleted" : "none"; }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                landing = "failed";
                log.LogError(ex, "종료한 제출의 저장소 파일을 지우지 못했어요. batch={BatchId}", b.Id);
            }

            if (b.DataDeleteMode == DeleteBronze && landing != "failed") await RunBronzeDeletes(b, db, fabric, cfg, log, ct);
            return Results.Ok(DeleteView(b, landing));
        }).RequireAuthorization(Policies.AdminOnly);

        // 화면이 삭제 진행을 이어서 보려는 조회. 진행 중인 파일의 상태만 읽고 새로 시작하지는 않는다
        g.MapGet("{batchId:guid}/data-delete", async (Guid batchId, MapsDbContext db, IFabricGateway fabric, ILogger<Program> log, CancellationToken ct) =>
        {
            if (await db.Batches.Include(x => x.Files).FirstOrDefaultAsync(x => x.Id == batchId, ct) is not { DataDeleteRequestedAt: not null } b) return Results.NotFound();
            if (b.DataDeleteMode == DeleteBronze) await RefreshDeletes(b, db, fabric, log, ct);
            return Results.Ok(DeleteView(b, null));
        }).RequireAuthorization(Policies.AdminOrViewer);
    }

    static IEnumerable<BatchFile> SentFiles(Batch b) => b.Files.Where(f => f.SentToFabricAt is not null);

    static async Task RunBronzeDeletes(Batch b, MapsDbContext db, IFabricGateway fabric, IConfiguration cfg, ILogger<Program> log, CancellationToken ct)
    {
        await RefreshDeletes(b, db, fabric, log, ct);
        var company = await db.Companies.AsNoTracking().FirstOrDefaultAsync(c => c.Id == b.CompanyId, ct);
        if (company is null) return;
        foreach (var f in SentFiles(b).Where(f => f.DeleteStatus is not ("running" or "succeeded")).OrderBy(f => f.Name, StringComparer.Ordinal))
        {
            string? runId;
            try { runId = await fabric.StartBronzeDeleteAsync(f.Id.ToString("D"), b.Id.ToString("D"), company.Id.ToString("D"), ct); }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "Bronze 삭제 시작에 실패했어요. batch={BatchId} file={FileId}", b.Id, f.Id);
                f.DeleteStatus = "failed";
                f.DeleteFailure = "삭제를 시작하지 못했어요.";
                await db.SaveChangesAsync(ct);
                continue;
            }
            if (runId is null)
            {
                if (!SentFiles(b).Any(x => x.DeleteRunId is not null)) { b.DataDeleteMode = DeleteLandingOnlyNotConfigured; await db.SaveChangesAsync(ct); }
                return;
            }
            f.DeleteRunId = runId;
            f.DeleteStatus = "running";
            f.DeleteFailure = null;
            await db.SaveChangesAsync(ct);
        }
    }

    // 진행 중인 파일의 삭제 실행 상태를 읽어 저장한다. 읽지 못하면 그대로 두고 다음에 다시 읽는다. 실행되지 않은 경우(취소 · 중복)는 새로 부를 수 있게 실패로 둔다
    static async Task RefreshDeletes(Batch b, MapsDbContext db, IFabricGateway fabric, ILogger<Program> log, CancellationToken ct)
    {
        foreach (var f in SentFiles(b).Where(f => f.DeleteStatus == "running" && f.DeleteRunId is not null))
        {
            FabricRunInfo? run;
            try { run = await fabric.GetBronzeDeleteRunAsync(f.DeleteRunId!, ct); }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogWarning(ex, "Bronze 삭제 상태를 읽지 못했어요. batch={BatchId} file={FileId}", b.Id, f.Id);
                continue;
            }
            if (run is null || run.Status == "running") continue;
            if (run.Status == "succeeded") { f.DeleteStatus = "succeeded"; f.DeleteFailure = null; }
            else
            {
                f.DeleteStatus = "failed";
                f.DeleteFailure = run.Status == "failed" ? (run.FailureReason is { Length: > 1000 } r ? r[..1000] : run.FailureReason ?? "삭제가 실패했어요.") : "삭제가 실행되지 않았어요.";
                log.LogWarning("Bronze 삭제가 끝나지 않았어요. batch={BatchId} file={FileId} status={Status} reason={Reason}", b.Id, f.Id, run.Status, run.FailureReason);
            }
        }
        await db.SaveChangesAsync(ct);
    }

    // 화면에는 건수만 주고 Fabric 오류 원문은 주지 않는다. state: done(끝남) · running(지우는 중) · failed(실패하거나 아직 시작하지 못해 다시 눌러야 함)
    static object DeleteView(Batch b, string? landing)
    {
        var files = b.DataDeleteMode == DeleteBronze ? SentFiles(b).ToList() : [];
        var ok = files.Count(f => f.DeleteStatus == "succeeded");
        var run = files.Count(f => f.DeleteStatus == "running");
        var bad = files.Count - ok - run;
        return new { mode = b.DataDeleteMode, state = DeleteStateOf(b, landing), landing, bronze = new { total = files.Count, succeeded = ok, running = run, failed = bad }, finishedAt = b.FinishedAt };
    }

    // 2026-11-25(수) [진행 현황 목록이 삭제 중인 건을 같은 기준으로 보여주려고] 삭제 상태 계산을 목록과 조회가 함께 쓰도록 분리
    static string DeleteStateOf(Batch b, string? landing)
    {
        if (landing == "failed") return "failed";
        if (b.DataDeleteMode != DeleteBronze) return "done";
        var files = SentFiles(b).ToList();
        if (files.All(f => f.DeleteStatus == "succeeded")) return "done";
        return files.Any(f => f.DeleteStatus == "running") ? "running" : "failed";
    }

    // 2026-11-25(수) [삭제 중인 건을 처리할 회원사 선택 팝업에서 다시 열 수 있게] 종료 후 데이터 삭제가 끝나지 않은 건을 모아 준다. 지우는 중인 파일은 Fabric 상태를 읽어 목록이 낡지 않게 한다
    static async Task<List<object>> DeletingRows(MapsDbContext db, IFabricGateway fabric, ILogger<Program> log, IReadOnlyDictionary<Guid, string> companies, CancellationToken ct)
    {
        var batches = await db.Batches.Include(b => b.Files)
            .Where(b => b.DataDeleteRequestedAt != null && b.DataDeleteMode == DeleteBronze && b.Files.Any(f => f.SentToFabricAt != null && f.DeleteStatus != "succeeded"))
            .OrderByDescending(b => b.DataDeleteRequestedAt).ToListAsync(ct);
        var rows = new List<object>();
        foreach (var b in batches)
        {
            await RefreshDeletes(b, db, fabric, log, ct);
            var state = DeleteStateOf(b, null);
            if (state == "done") continue;
            var sent = SentFiles(b).ToList();
            rows.Add(new
            {
                id = b.Id, runId = b.RunId, companyId = b.CompanyId, company = companies.TryGetValue(b.CompanyId, out var n) ? n : "",
                fileCount = sent.Count, files = sent.Select(f => f.Name).OrderBy(x => x, StringComparer.OrdinalIgnoreCase).ToArray(),
                deleteState = state, deletedAt = b.DataDeleteRequestedAt!.Value.AddHours(9).ToString("yyyy-MM-dd HH:mm"),
            });
        }
        return rows;
    }
}
