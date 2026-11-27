// 2026-11-24(화) [팀장님 지시: 시스템 연동 회원사는 업로드 대신 파이프라인으로 데이터를 가져오게 해서] 연동 데이터 가져오기 시작 · 상태 확인 엔드포인트 추가
using System.Security.Claims;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public record ImportStart(Guid CompanyId);

public static partial class BatchEndpoints
{
    static void MapImports(RouteGroupBuilder g)
    {
        // 시스템 연동 회원사의 파이프라인을 실행해 gen2에 적재한다. 이어서 할 수 있는 건(실패한 건 · 파일 등록 전 건)은 새 제출을 만들지 않고 같은 제출로 다시 시작한다
        g.MapPost("import", async (ImportStart body, MapsDbContext db, IFabricGateway fabric, IUploadUrlIssuer issuer, IConfiguration cfg, ClaimsPrincipal u, ILogger<Program> log, CancellationToken ct) =>
        {
            var company = await db.Companies.FindAsync([body.CompanyId], ct);
            if (company is null) return Results.ValidationProblem(new Dictionary<string, string[]> { ["companyId"] = ["회원사를 선택해 주세요."] });
            if (company.Status != "활성" || company.Archived) return Results.ValidationProblem(new Dictionary<string, string[]> { ["companyId"] = ["사용할 수 없는 회원사예요."] });
            if (!company.SystemLinked || string.IsNullOrWhiteSpace(company.PipelineName))
                return Results.Conflict(new { code = "NOT_SYSTEM_LINKED", message = "시스템 연동 회원사가 아니에요. 회원사 관리에서 유형과 파이프라인 이름을 확인해 주세요." });
            if (!CompanyEndpoints.IsValidName(company.Name))
                return Results.UnprocessableEntity(new { code = "NAME", message = "회원사 이름에 쓸 수 없는 문자가 있어요. 회원사 관리에서 이름을 고쳐 주세요." });

            var b = await db.Batches.Where(x => x.CompanyId == company.Id && x.FinishedAt == null && x.ImportRunId != null && x.SubmittedAt == null)
                .OrderByDescending(x => x.CreatedAt).FirstOrDefaultAsync(ct);
            if (b is not null)
            {
                FabricRunInfo? prev;
                try { prev = await fabric.GetLinkedRunAsync(b.ImportPipelineId ?? "", b.ImportRunId!, ct); }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    log.LogError(ex, "이전 가져오기 실행 상태 확인에 실패했어요. batch={BatchId}", b.Id);
                    return Results.Json(new { message = "이전 가져오기 상태를 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
                }
                if (prev is null || prev.Status is "running" or "unknown")
                    return Results.Conflict(new { code = "IMPORT_RUNNING", message = "이미 가져오는 중이에요.", batch = new { id = b.Id, runId = b.RunId } });
                if (prev.Status == "succeeded" && await RegisterLandedAsync(db, issuer, cfg, b, company, u, ct))
                    return Results.Ok(new { id = b.Id, runId = b.RunId, company = company.Name, registered = true });
            }
            // 2026-11-27(금) [같은 회원사의 건을 파일별로 골라 진행하게 바뀌어서] 처리 중인 건이 있어도 새로 가져올 수 있도록 회원사당 1건 제한 제거

            // 파이프라인이 배치 폴더에 쓰려면 실행 전에 배치 ID가 있어야 해서 새 제출을 먼저 저장하고, 실행을 시작하지 못하면 지운다
            var isNew = b is null;
            if (b is null)
            {
                var today = DateTime.UtcNow.ToString("yyyyMMdd");
                var seq = await db.Batches.CountAsync(x => x.RunId.StartsWith($"MIG-{today}-"), ct) + 1;
                b = new Batch { RunId = $"MIG-{today}-{seq:000}", CompanyId = company.Id, CreatedBy = u.Identity?.Name ?? "", IngestDate = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(9)) };
                db.Batches.Add(b);
                await db.SaveChangesAsync(ct);
            }
            async Task DropNewAsync()
            {
                if (!isNew) return;
                db.Batches.Remove(b);
                await db.SaveChangesAsync(CancellationToken.None);
            }

            LinkedRun? started;
            try { started = await fabric.StartLinkedAsync(company.PipelineName.Trim(), new PipelineStartRequest(b.IngestDate.ToString("yyyy-MM-dd"), b.Id.ToString(), company.Id.ToString(), company.Name), ct); }
            catch (LinkedPipelineException ex)
            {
                await DropNewAsync();
                log.LogWarning("연동 파이프라인을 실행하지 못했어요. company={CompanyId} code={Code}", company.Id, ex.Code);
                return Results.UnprocessableEntity(new
                {
                    code = $"PIPELINE_{ex.Code}",
                    message = ex.Code == "AMBIGUOUS" ? "이름이 같은 파이프라인이 여러 개예요. 데이터 팀에 확인해 주세요." : "이름이 같은 파이프라인을 찾지 못했어요. 회원사 관리에서 파이프라인 이름을 확인해 주세요.",
                });
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                await DropNewAsync();
                log.LogError(ex, "연동 데이터 가져오기 시작에 실패했어요. company={CompanyId}", company.Id);
                return Results.Json(new { message = "연동 데이터를 가져오지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
            }
            if (started is null)
            {
                await DropNewAsync();
                return Results.Json(new { code = "FABRIC_NOT_CONFIGURED", message = "Fabric 연결이 설정되지 않아 가져올 수 없어요." }, statusCode: StatusCodes.Status503ServiceUnavailable);
            }

            b.ImportPipelineId = started.PipelineId;
            b.ImportRunId = started.RunId;
            b.ImportStartedAt = DateTime.UtcNow;
            await db.SaveChangesAsync(ct);
            db.Decisions.Add(new Decision { BatchId = b.Id, Stage = "데이터 등록", Action = isNew ? "가져오기 시작" : "가져오기 다시 시작", Target = b.RunId, Actor = u.Identity?.Name ?? "" });
            await db.SaveChangesAsync(ct);
            return Results.Accepted($"/api/batches/{b.Id}", new { id = b.Id, runId = b.RunId, company = company.Name, registered = false });
        }).RequireAuthorization(Policies.AdminOnly);

        // 실행이 끝났으면 gen2 배치 폴더의 CSV를 제출 파일로 등록하고 업로드가 끝난 것으로 표시한다 (그다음은 일반 제출과 같다)
        g.MapGet("{batchId:guid}/import/run", async (Guid batchId, MapsDbContext db, IFabricGateway fabric, IUploadUrlIssuer issuer, IConfiguration cfg, ClaimsPrincipal u, ILogger<Program> log, CancellationToken ct) =>
        {
            if (await db.Batches.FindAsync([batchId], ct) is not { } b) return Results.NotFound();
            if (b.ImportRunId is null) return Results.Ok(new { status = "notStarted", registered = false });
            if (b.SubmittedAt is not null)
                return Results.Ok(new { status = "succeeded", registered = true, startedAt = b.ImportStartedAt, fileCount = await db.BatchFiles.CountAsync(x => x.BatchId == b.Id, ct) });
            if (Finished(b) is { } done) return Results.Conflict(new { code = "BATCH_FINISHED", message = done });

            try
            {
                var run = await fabric.GetLinkedRunAsync(b.ImportPipelineId ?? "", b.ImportRunId, ct);
                if (run is null) return Results.Ok(new { status = "unknown", registered = false, startedAt = b.ImportStartedAt });
                if (run.FailureReason is not null) log.LogWarning("연동 가져오기 실행 실패 batch={BatchId} reason={Reason}", batchId, run.FailureReason);
                if (run.Status == "failed")
                    return Results.Ok(new { status = "failed", registered = false, startedAt = run.StartedAt ?? b.ImportStartedAt, endedAt = run.EndedAt, message = "연동 데이터를 가져오지 못했어요. 다시 시도하거나 데이터 팀에 확인해 주세요." });
                if (run.Status != "succeeded") return Results.Ok(new { status = run.Status, registered = false, startedAt = run.StartedAt ?? b.ImportStartedAt });

                var company = await db.Companies.FindAsync([b.CompanyId], ct);
                if (company is null) return Results.NotFound();
                if (!await RegisterLandedAsync(db, issuer, cfg, b, company, u, ct))
                    return Results.Ok(new { status = "failed", code = "NO_LANDED_FILES", registered = false, startedAt = run.StartedAt ?? b.ImportStartedAt, endedAt = run.EndedAt, message = "가져온 파일을 찾지 못했어요. 데이터 팀에 확인해 주세요." });
                return Results.Ok(new { status = "succeeded", registered = true, startedAt = run.StartedAt ?? b.ImportStartedAt, endedAt = run.EndedAt, fileCount = await db.BatchFiles.CountAsync(x => x.BatchId == b.Id, ct) });
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "연동 가져오기 상태 조회에 실패했어요. batch={BatchId}", batchId);
                return Results.Json(new { message = "가져오기 상태를 읽지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
            }
        }).RequireAuthorization(Policies.AdminOnly);
    }

    // 파이프라인이 배치 폴더에 쓴 CSV를 제출 파일로 등록한다. 저장소가 연결돼 있는데 CSV가 하나도 없으면 등록하지 않고 false를 돌려준다
    static async Task<bool> RegisterLandedAsync(MapsDbContext db, IUploadUrlIssuer issuer, IConfiguration cfg, Batch b, Company company, ClaimsPrincipal u, CancellationToken ct)
    {
        var landed = new List<string>();
        if (issuer.IsConfigured)
        {
            var paths = await issuer.ListPathsAsync($"{BatchFolder(cfg, b)}/customer_id={company.Id}/customer_name={company.Name}/");
            landed = paths.Where(p => Ext(p) == "csv").OrderBy(p => p, StringComparer.Ordinal).ToList();
            if (landed.Count == 0) return false;
        }
        db.BatchFiles.RemoveRange(db.BatchFiles.Where(x => x.BatchId == b.Id));
        foreach (var path in landed)
        {
            var name = path[(path.LastIndexOf('/') + 1)..];
            db.BatchFiles.Add(new BatchFile { BatchId = b.Id, OriginalName = name, Name = name, Format = "CSV", SizeBytes = 0, BlobPath = path });
        }
        b.SubmittedAt = DateTime.UtcNow;
        db.Decisions.Add(new Decision { BatchId = b.Id, Stage = "데이터 등록", Action = "가져오기 완료", Target = b.RunId, Actor = u.Identity?.Name ?? "" });
        await db.SaveChangesAsync(ct);
        return true;
    }
}
