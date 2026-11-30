// 2026-11-04(수) [OpenAPI 데이터 등록 · Bronze 제출 · 확인]에 맞춰 배치 엔드포인트 추가
using System.Security.Claims;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Maps.Api.Endpoints;

// 2026-11-09(월) [팀 개념 제거]로 요청을 팀 ID에서 회원사 ID로 수정
public record CreateBatch(Guid CompanyId);
// 2026-11-10(화) [데이터 팀 협의서 경로 규칙에 소스가 없어서] 요청에서 Source를 빼고 Dataset(consultation, code, customer)만 받도록 수정
// 2026-11-12(목) [데이터 팀 요청으로 원본 파일명 그대로 저장]해서 요청에서 Dataset을 제거
public record FileRequest(string Name, long Size);
// 2026-11-18(수) [관리자가 반려 사유를 필수로 입력]하도록 반려 요청 추가
public record RejectBody(string? Reason);

public static partial class BatchEndpoints
{
    // 2026-11-28(토) [Fabric 노트북 settings.py가 csv · txt · xlsx · json을 읽게 돼서] 허용 확장자를 CSV 하나에서 네 가지로 수정 (ZIP은 받지 않음)
    static readonly HashSet<string> Allowed = ["csv", "txt", "xlsx", "json"];
    // 2026-11-28(토) [노트북의 XLSX · JSON 용량 한도(50 MiB)에 맞춰서] 형식별 상한 추가 (한도는 데이터 팀 잠정값이라 확인 필요)
    const long TableFileMaxBytes = 50L * 1024 * 1024;
    static readonly HashSet<string> SizeLimited = ["xlsx", "json"];
    static readonly HashSet<string> Audio = ["mp3", "wav", "m4a", "aac", "flac", "ogg", "wma"];

    public static void MapBatches(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/batches");
        // 2026-11-18(수) [회원사 계정이 다른 회원사의 제출을 열거나 바꾸지 못하게] 경로에 batchId가 있는 모든 요청에서 요청사의 회원사와 제출의 회원사가 같은지 확인하도록 추가
        g.AddEndpointFilter<RequesterBatchOwnerFilter>();
        // 2026-11-24(화) [시스템 연동 회원사의 연동 데이터 가져오기]를 별도 파일에 두고 연결
        MapImports(g);
        // 2026-11-25(수) [적재 후 프로파일링 전 종료 때 Bronze 데이터까지 지우려고] 종료 후 데이터 삭제를 별도 파일에 두고 연결
        MapDataDelete(g);

        g.MapPost("", async (CreateBatch body, MapsDbContext db, ClaimsPrincipal u) =>
        {
            // 2026-11-18(수) [회원사 계정은 연결된 회원사로만 업로드하도록] Entra 로그인이면 보낸 회원사가 내 회원사인지 먼저 확인하도록 추가
            // 2026-11-23(월) [한 계정이 여러 회원사에 속할 수 있어서] 보낸 회원사가 내 소속 회원사 중 하나인지 확인하도록 수정
            var (access, mine) = await CompanyAccess.ResolveAsync(u, db);
            if (access is CompanyLookup.NoCompany or CompanyLookup.Inactive) return CompanyAccess.Denied(access);
            if (access == CompanyLookup.Found && !CompanyAccess.Owns(mine, body.CompanyId))
                return Results.Json(new { code = "OTHER_COMPANY", message = "연결된 회원사가 아닌 회원사에는 업로드할 수 없어요." }, statusCode: StatusCodes.Status403Forbidden);
            var c = await db.Companies.FindAsync(body.CompanyId);
            if (c is null) return Results.ValidationProblem(new Dictionary<string, string[]> { ["companyId"] = ["회원사를 선택해 주세요."] });
            if (c.Status != "활성" || c.Archived) return Results.ValidationProblem(new Dictionary<string, string[]> { ["companyId"] = ["사용할 수 없는 회원사예요."] });
            // 2026-11-27(금) [나중에 이어하기로 저장해 둔 건이 있어도 같은 회원사가 새 파일을 올릴 수 있어야 해서] 회원사당 처리 중인 제출 1건 제한 제거

            var today = DateTime.UtcNow.ToString("yyyyMMdd");
            var seq = await db.Batches.CountAsync(b => b.RunId.StartsWith($"MIG-{today}-")) + 1;
            // 2026-11-05(목) [ingest_date는 한국 시각 기준(데이터 팀 확인 중)]으로 IngestDate 저장
            var batch = new Batch { RunId = $"MIG-{today}-{seq:000}", CompanyId = c.Id, CreatedBy = u.Identity?.Name ?? "", IngestDate = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(9)) };
            db.Batches.Add(batch);
            await db.SaveChangesAsync();
            return Results.Created($"/api/batches/{batch.Id}", new { id = batch.Id, runId = batch.RunId, company = c.Name });
        }).RequireAuthorization(Policies.RequesterOnly);

        // 2026-11-10(화) [데이터 팀 협의서 ST-01 · ST-04]에 맞춰 경로를 _landing/[접두어/]ingest_date/customer_id/customer_name/{데이터셋}.{확장자}로 바꾸고 중복 업로드를 거부하도록 수정
        // 2026-11-12(목) [데이터 팀 요청]으로 경로에 batch_id를 넣고, 파일은 원본 이름 그대로 저장하며, 중복은 같은 배치의 같은 파일명만 거부하도록 수정
        g.MapPost("{batchId:guid}/files/sas", async (Guid batchId, List<FileRequest> files, MapsDbContext db, IUploadUrlIssuer issuer, IConfiguration cfg) =>
        {
            if (await db.Batches.FindAsync(batchId) is not { } batch) return Results.NotFound();
            // 2026-11-18(수) [관리자가 취소한 제출에 회원사가 파일을 다시 올리면 지운 폴더에 파일이 생겨서] 취소되었거나 종료된 제출에는 업로드 주소를 주지 않도록 추가
            if (Finished(batch) is { } done) return Results.Conflict(new { code = "BATCH_FINISHED", message = done });
            var bad = files.Where(f => !Allowed.Contains(Ext(f.Name))).ToList();
            if (bad.Count > 0)
                return Results.UnprocessableEntity(new { code = "MSG-30", message = Audio.Contains(Ext(bad[0].Name)) ? "음성 파일은 업로드할 수 없어요." : "CSV, TXT, XLSX, JSON 파일만 업로드할 수 있어요.", files = bad.Select(f => f.Name) });
            // 2026-11-28(토) [XLSX · JSON은 용량 한도가 있어서] 한도를 넘는 파일은 업로드 주소를 주지 않도록 추가
            var big = files.Where(f => SizeLimited.Contains(Ext(f.Name)) && f.Size > TableFileMaxBytes).ToList();
            if (big.Count > 0)
                return Results.UnprocessableEntity(new { code = "SIZE", message = "XLSX와 JSON은 50 MiB까지 업로드할 수 있어요.", files = big.Select(f => f.Name) });

            var badName = files.Where(f => !IsValidFileName(f.Name)).ToList();
            if (badName.Count > 0)
                return Results.UnprocessableEntity(new { code = "FILENAME", message = "파일 이름에 쓸 수 없는 문자가 있어요.", files = badName.Select(f => f.Name) });
            if (files.GroupBy(f => f.Name, StringComparer.OrdinalIgnoreCase).Any(g => g.Count() > 1))
                return Results.UnprocessableEntity(new { code = "DUPLICATE", message = "같은 이름의 파일은 하나만 업로드할 수 있어요." });

            var company = await db.Companies.FindAsync(batch.CompanyId);
            if (company is null || !CompanyEndpoints.IsValidName(company.Name))
                return Results.UnprocessableEntity(new { code = "NAME", message = "회원사 이름에 쓸 수 없는 문자가 있어요. 회원사 관리에서 이름을 고쳐 주세요." });

            var prefix = (cfg["Storage:PathPrefix"] ?? "").Trim('/');
            // 2026-11-18(수) [반려할 때 같은 폴더를 지워야 해서] 배치 폴더 경로 계산을 BatchFolder로 분리
            var dir = $"{BatchFolder(cfg, batch)}/customer_id={company.Id}/customer_name={company.Name}";
            var plan = files.Select(f => (File: f, Ext: Ext(f.Name), Path: $"{dir}/{f.Name}")).ToList();

            // 같은 배치 폴더에 같은 이름의 파일이 이미 저장소에 있으면 덮어쓰지 않고 거부한다 (배치마다 폴더가 달라 다른 배치와는 겹치지 않는다)
            var exists = new List<string>();
            foreach (var p in plan)
                if (await issuer.ExistsWithPrefixAsync(p.Path)) exists.Add(p.File.Name);
            if (exists.Count > 0)
                return Results.Conflict(new { code = "ALREADY_EXISTS", message = "이미 같은 이름의 파일이 업로드되어 있어요.", files = exists });

            var result = new List<object>();
            foreach (var p in plan)
            {
                // 같은 배치에서 다시 요청하면(재시도) 이전 요청 기록을 새로 바꾼다
                db.BatchFiles.RemoveRange(db.BatchFiles.Where(x => x.BatchId == batchId && x.BlobPath == p.Path));
                var file = new BatchFile { BatchId = batchId, OriginalName = p.File.Name, Name = p.File.Name, Format = p.Ext.ToUpperInvariant(), SizeBytes = p.File.Size, BlobPath = p.Path };
                var issued = await issuer.IssueAsync(batchId, file.Id, p.Path);
                db.BatchFiles.Add(file);
                result.Add(new { fileId = file.Id, uploadUrl = issued?.Url, blobPath = p.Path, expiresAt = issued?.ExpiresAt });
            }
            await db.SaveChangesAsync();
            return Results.Ok(result);
        }).RequireAuthorization(Policies.RequesterOnly);

        // 2026-11-16(월) [적재 시작을 실제 Fabric 파이프라인 실행으로 연결]하려고 실행 요청 후 FabricRunId를 저장하고, 실패하면 시작하지 않은 상태로 두도록 수정
        g.MapPost("{batchId:guid}/start", async (Guid batchId, MapsDbContext db, IFabricGateway fabric, IUploadUrlIssuer issuer, IConfiguration cfg, ILogger<Program> log, CancellationToken ct) =>
        {
            if (await db.Batches.FindAsync([batchId], ct) is not { } b) return Results.NotFound();
            // 2026-11-18(수) [취소된 제출을 "이미 시작했어요"로 안내하면 회원사가 취소를 알 수 없어서] 취소 · 종료 확인을 앞으로 옮기고 화면이 구분할 코드(BATCH_FINISHED)를 추가
            if (b.FinishedAt is not null) return Results.Conflict(new { code = "BATCH_FINISHED", message = Finished(b) });
            if (b.StartedAt is not null) return Results.Conflict(new { message = "이미 시작했어요." });
            // 2026-11-23(월) [적재를 관리자가 시작하게 바뀌어서] 회원사가 업로드를 마친 건만 시작할 수 있도록 추가
            if (b.SubmittedAt is null) return Results.Conflict(new { message = "회원사가 아직 업로드를 마치지 않았어요." });
            var company = await db.Companies.FindAsync([b.CompanyId], ct);
            if (company is null) return Results.NotFound();
            // 2026-11-18(수) [업로드는 배치와 상관없이 되고 제출 시작에서 중복을 막는 흐름]이라 같은 회원사의 다른 미종료 건이 있으면 시작하지 못하도록 추가
            // 2026-11-27(금) [업로드는 여러 건 받되 브론즈 적재는 회원사당 1건만 하라는 요청]으로 적재 시작의 제한은 그대로 두도록 복원
            if (await InProgress(db, company.Id, b.Id) is { } busy) return BusyResult(busy);

            // 2026-11-19(목) [파일이 올라가지 않은 채 제출해 Bronze_Load가 폴더를 못 찾고 실패한 일]이 있어서 저장소에 이 제출의 파일이 하나도 없으면 파이프라인을 시작하지 않도록 추가
            // 2026-11-20(금) [Bronze가 폴더에 있는 파일과 files 항목이 정확히 맞아야 해서] 저장소에 실제로 올라온 파일만 files로 넘기려고 올라온 경로를 밖에서 보관
            HashSet<string>? present = null;
            if (issuer.IsConfigured)
            {
                try
                {
                    var registered = await db.BatchFiles.AsNoTracking().Where(x => x.BatchId == b.Id).Select(x => x.BlobPath).ToListAsync(ct);
                    present = await issuer.ListPathsAsync($"{BatchFolder(cfg, b)}/");
                    if (!registered.Any(present.Contains))
                        return Results.Conflict(new { code = "NO_UPLOADED_FILES", message = "업로드된 파일이 없어요. 회원사에 업로드를 요청해 주세요." });
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    log.LogError(ex, "제출 전 업로드 파일 확인에 실패했어요. batch={BatchId}", batchId);
                    return Results.Json(new { message = "브론즈 적재를 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
                }
            }

            var sendFiles = (await db.BatchFiles.AsNoTracking().Where(x => x.BatchId == b.Id).OrderBy(x => x.Name).ToListAsync(ct))
                .Where(x => present is null || present.Contains(x.BlobPath))
                .Select(x => new PipelineFile(x.Id.ToString("D"), x.Name)).ToList();

            string? fabricRunId;
            try
            {
                fabricRunId = await fabric.StartPipelineAsync(
                    new PipelineStartRequest(b.IngestDate.ToString("yyyy-MM-dd"), b.Id.ToString(), company.Id.ToString(), company.Name, sendFiles), ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "Fabric 적재 시작에 실패했어요. batch={BatchId}", batchId);
                return Results.Json(new { message = "브론즈 적재를 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
            }

            b.StartedAt = DateTime.UtcNow;
            b.FabricRunId = fabricRunId;
            // 2026-11-25(수) [종료 후 Bronze 삭제는 적재 때 Fabric에 보낸 파일만 불러야 해서] 보낸 파일에 보낸 시각을 기록
            var sentIds = sendFiles.Select(x => x.FileId).ToHashSet(StringComparer.Ordinal);
            foreach (var f in await db.BatchFiles.Where(x => x.BatchId == b.Id).ToListAsync(ct))
                if (sentIds.Contains(f.Id.ToString("D"))) f.SentToFabricAt = b.StartedAt;
            await db.SaveChangesAsync(ct);
            // Fabric 설정이 없으면 null → 작업 번호 없이 접수만 한다
            return Results.Accepted($"/api/batches/{batchId}", new { taskId = (Guid?)null, fabricRunId });
        // 2026-11-23(월) [브론즈 적재를 관리자가 시작하게 바뀌어서] 회원사가 아니라 관리자만 호출하도록 수정
        }).RequireAuthorization(Policies.AdminOnly);

        // 2026-11-23(월) [회원사는 업로드까지만 하고 적재는 관리자가 시작하게 바뀌어서] 업로드를 마쳤다고 알리는 엔드포인트 추가 (SubmittedAt을 업로드 완료 시각으로 쓴다)
        g.MapPost("{batchId:guid}/upload/complete", async (Guid batchId, MapsDbContext db, IUploadUrlIssuer issuer, IConfiguration cfg, ClaimsPrincipal u, ILogger<Program> log, CancellationToken ct) =>
        {
            if (await db.Batches.FindAsync([batchId], ct) is not { } b) return Results.NotFound();
            if (Finished(b) is { } done) return Results.Conflict(new { code = "BATCH_FINISHED", message = done });
            if (b.SubmittedAt is not null) return Results.Conflict(new { message = "이미 업로드를 마쳤어요." });
            var noFiles = Results.Conflict(new { code = "NO_UPLOADED_FILES", message = "업로드된 파일이 없어요. 파일을 업로드한 뒤 다시 눌러 주세요." });
            var registered = await db.BatchFiles.AsNoTracking().Where(x => x.BatchId == b.Id).Select(x => x.BlobPath).ToListAsync(ct);
            if (issuer.IsConfigured)
            {
                if (registered.Count == 0) return noFiles;
                try
                {
                    var present = await issuer.ListPathsAsync($"{BatchFolder(cfg, b)}/");
                    if (!registered.Any(present.Contains)) return noFiles;
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    log.LogError(ex, "업로드 완료 전 파일 확인에 실패했어요. batch={BatchId}", batchId);
                    return Results.Json(new { message = "업로드를 마치지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
                }
            }
            b.SubmittedAt = DateTime.UtcNow;
            db.Decisions.Add(new Decision { BatchId = b.Id, Stage = "데이터 등록", Action = "업로드 완료", Target = b.RunId, Actor = u.Identity?.Name ?? "" });
            await db.SaveChangesAsync(ct);
            return Results.Ok(new { submittedAt = b.SubmittedAt });
        }).RequireAuthorization(Policies.RequesterOnly);

        // 2026-11-23(월) [업로드 완료 화면에 업로드한 내용을 보여주려고] 적재 결과가 없어도 읽을 수 있는 업로드 요약 조회 추가
        g.MapGet("{batchId:guid}/upload", async (Guid batchId, MapsDbContext db, CancellationToken ct) =>
        {
            if (await db.Batches.AsNoTracking().Include(x => x.Files).FirstOrDefaultAsync(x => x.Id == batchId, ct) is not { } b) return Results.NotFound();
            var company = await db.Companies.AsNoTracking().FirstOrDefaultAsync(c => c.Id == b.CompanyId, ct);
            return Results.Ok(new
            {
                runId = b.RunId, company = company?.Name ?? "", fileCount = b.Files.Count,
                files = b.Files.Select(f => f.Name).OrderBy(n => n, StringComparer.OrdinalIgnoreCase).ToArray(),
                submittedAt = b.SubmittedAt is { } t ? t.AddHours(9).ToString("yyyy-MM-dd HH:mm") : null,
            });
        }).RequireAuthorization();

        // 2026-11-16(월) [화면이 적재 진행 상태를 보여주려고] Fabric 실행 상태 조회 추가 (Fabric 오류 원문은 개인정보가 섞일 수 있어 화면에 주지 않고 로그에만 남김)
        g.MapGet("{batchId:guid}/run", async (Guid batchId, MapsDbContext db, IFabricGateway fabric, ClaimsPrincipal u, ILogger<Program> log, CancellationToken ct) =>
        {
            if (await db.Batches.FindAsync([batchId], ct) is not { } b) return Results.NotFound();
            if (b.StartedAt is null) return Results.Ok(new { status = "notStarted", steps = Array.Empty<object>() });
            if (b.FabricRunId is null) return Results.Ok(new { status = "unknown", startedAt = b.StartedAt, steps = Array.Empty<object>() });

            try
            {
                var run = await fabric.GetRunAsync(b.FabricRunId, ct);
                if (run is null) return Results.Ok(new { status = "unknown", startedAt = b.StartedAt, steps = Array.Empty<object>() });
                if (run.FailureReason is not null) log.LogWarning("Fabric 실행 실패 batch={BatchId} reason={Reason}", batchId, run.FailureReason);
                return Results.Ok(new
                {
                    status = run.Status,
                    startedAt = run.StartedAt ?? b.StartedAt,
                    endedAt = run.EndedAt,
                    message = run.Status == "failed" ? Say(u, "제출하지 못했어요. 관리자에게 문의해 주세요.", "적재하지 못했어요. 관리자에게 문의해 주세요.") : null,
                    // 2026-11-28(토) [실행 중인 활동을 협의한 문구로 보여주려고] 지금 하는 일 문구(stepText) 추가
                    stepText = run.Status == "running" ? PipelineActivityText.For(run.Steps) : null,
                    steps = run.Steps.Select(x => new { name = x.Name, status = x.Status }),
                });
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "Fabric 상태 조회에 실패했어요. batch={BatchId}", batchId);
                return Results.Json(new { message = Say(u, "제출 상태를 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.", "적재 상태를 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.") }, statusCode: StatusCodes.Status502BadGateway);
            }
        }).RequireAuthorization();

        // 2026-11-16(월) [적재 결과 화면(SCR-005 · SCR-012)에 실제 데이터를 보여주려고] 배치 ID로 Bronze 적재 결과를 읽는 조회 추가 (적재가 성공하기 전에는 부분 건수를 주지 않는다)
        g.MapGet("{batchId:guid}/bronze", async (Guid batchId, MapsDbContext db, BronzeSnapshotService snapshots, ClaimsPrincipal u, ILogger<Program> log, CancellationToken ct) =>
        {
            if (await db.Batches.FindAsync([batchId], ct) is not { } b) return Results.NotFound();
            // 2026-11-18(수) [반려해도 Fabric Bronze 행은 아직 지워지지 않아서(삭제 파이프라인 전)] 반려한 제출은 직접 호출해도 적재 결과를 보여주지 않도록 추가
            if (b.RejectedAt is not null) return Results.NotFound(new { message = Say(u, "취소된 제출이에요.", "반려한 제출이에요.") });
            // 2026-11-25(수) [종료 후 데이터 삭제를 시작한 제출은 Bronze 삭제가 끝나기 전에도 결과를 보여주지 않으려고] 데이터 삭제를 요청한 제출도 막도록 추가
            if (b.DataDeleteRequestedAt is not null) return Results.NotFound(new { message = "종료한 제출이에요." });
            try
            {
                var (status, snap) = await snapshots.GetAsync(b, ct);
                if (status == BronzeLookup.NotStarted) return Results.NotFound(new { message = Say(u, "아직 제출을 시작하지 않았어요.", "아직 적재하지 않았어요.") });
                // 2026-11-16(월) [적재 직후 결과가 늦게 보이는 경우를 화면이 기다리게] 아직 끝나지 않았거나 안 보일 때는 retry 표시 추가
                if (status == BronzeLookup.NotFinished) return Results.NotFound(new { message = Say(u, "제출이 아직 끝나지 않았어요.", "적재가 아직 끝나지 않았어요."), retry = true });
                if (status == BronzeLookup.NotVisible || snap is null) return Results.NotFound(new { message = Say(u, "제출 결과를 아직 읽을 수 없어요. 잠시 뒤 다시 확인해 주세요.", "적재 결과를 아직 읽을 수 없어요. 잠시 뒤 다시 확인해 주세요."), retry = true });

                var company = await db.Companies.FindAsync([b.CompanyId], ct);
                var files = snap.Tables.Select(t =>
                {
                    var label = Path.GetFileNameWithoutExtension(t.SourceFileName);
                    return new
                    {
                        label,
                        fileName = t.SourceFileName,
                        how = "그대로 적재",
                        format = Path.GetExtension(t.SourceFileName).TrimStart('.').ToUpperInvariant(),
                        rowCountText = $"{t.RowCount.ToString("N0", System.Globalization.CultureInfo.InvariantCulture)}건",
                        tables = new[] { new { label, name = t.Name, rowCount = t.RowCount, columns = t.Columns } },
                    };
                }).ToList();
                return Results.Ok(new
                {
                    company = company?.Name ?? "",
                    fileCount = snap.FileCount,
                    originalRows = snap.OriginalRows,
                    tableCount = snap.Tables.Count,
                    errorCount = snap.ErrorCount,
                    elapsed = snap.Elapsed,
                    files,
                    submittedAt = b.SubmittedAt is { } sub ? sub.AddHours(9).ToString("yyyy-MM-dd HH:mm") : null,
                    reviewedAt = b.ReviewedAt is { } rev ? rev.AddHours(9).ToString("yyyy-MM-dd HH:mm") : null,
                });
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "Bronze 적재 결과 조회에 실패했어요. batch={BatchId}", batchId);
                return Results.Json(new { message = Say(u, "제출 결과를 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.", "적재 결과를 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.") }, statusCode: StatusCodes.Status502BadGateway);
            }
        }).RequireAuthorization();

        // 2026-11-23(월) [프로파일링을 프로파일링 화면에서 따로 시작하게 바뀌어서] 적재 확인은 확인만 기록하고 프로파일링 · DQ 파이프라인은 시작하지 않도록 수정
        g.MapPost("{batchId:guid}/bronze/confirm", async (Guid batchId, MapsDbContext db, IFabricGateway fabric, ClaimsPrincipal u, ILogger<Program> log, CancellationToken ct) =>
        {
            if (await db.Batches.FindAsync([batchId], ct) is not { } b) return Results.NotFound();
            // 2026-11-23(월) [적재를 관리자가 시작하게 바뀌어서] 회원사 제출 여부 대신 적재를 시작했고 Fabric 실행이 성공했는지 서버에서 확인한 뒤에만 확인을 받도록 수정 (Fabric 설정이 없는 개발 환경은 실행 ID가 없어 확인을 건너뛴다)
            var why = Finished(b) ?? (b.ReviewedAt is not null ? "이미 확인했어요." : b.StartedAt is null ? "브론즈 적재를 먼저 시작해 주세요." : null);
            if (why is not null) return Results.Conflict(new { message = why });
            if (b.FabricRunId is not null)
            {
                FabricRunInfo? loadRun;
                try { loadRun = await fabric.GetRunAsync(b.FabricRunId, ct); }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    log.LogError(ex, "적재 확인 전 Fabric 상태 확인에 실패했어요. batch={BatchId}", batchId);
                    return Results.Json(new { message = "적재 상태를 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
                }
                if (loadRun is null || loadRun.Status != "succeeded")
                    return Results.Conflict(new { message = "적재가 아직 끝나지 않았어요. 끝난 뒤에 다시 눌러 주세요." });
            }

            b.ReviewedAt = DateTime.UtcNow;
            db.Decisions.Add(new Decision { BatchId = b.Id, Stage = "Bronze 적재", Action = "적재 확인", Target = b.RunId, Actor = u.Identity?.Name ?? "" });
            await db.SaveChangesAsync(ct);
            return Results.Ok(new { reviewedAt = b.ReviewedAt });
        }).RequireAuthorization(Policies.AdminOnly);

        // 2026-11-23(월) [프로파일링을 프로파일링 화면의 시작 버튼으로 시작하게 바뀌어서] 적재 확인을 마친 건의 프로파일링 · DQ 파이프라인을 시작하는 엔드포인트 추가 (시작하지 못하면 기록하지 않아 다시 누를 수 있다)
        g.MapPost("{batchId:guid}/profiling/start", async (Guid batchId, MapsDbContext db, IFabricGateway fabric, BronzeSnapshotService snapshots, ClaimsPrincipal u, ILogger<Program> log, CancellationToken ct) =>
        {
            if (await db.Batches.FindAsync([batchId], ct) is not { } b) return Results.NotFound();
            var why = Finished(b) ?? (b.ReviewedAt is null ? "적재 확인을 먼저 해 주세요." : b.ProfilingRunId is not null ? "이미 프로파일링을 시작했어요." : null);
            if (why is not null) return Results.Conflict(new { message = why });

            var started = await StartProfilingAsync(b, db, fabric, snapshots, log, ct);
            if (started.Error is not null) return started.Error;
            if (started.RunId is null) return Results.Conflict(new { code = "NOT_CONFIGURED", message = "프로파일링을 시작할 설정이 아직 없어요. 데이터 팀에 문의해 주세요." });

            b.ProfilingRunId = started.RunId;
            db.Decisions.Add(new Decision { BatchId = b.Id, Stage = "프로파일링", Action = "시작", Target = b.RunId, Actor = u.Identity?.Name ?? "" });
            await db.SaveChangesAsync(ct);
            return Results.Accepted($"/api/batches/{batchId}", new { profilingRunId = b.ProfilingRunId });
        }).RequireAuthorization(Policies.AdminOnly);

        // 2026-11-19(목) [프로파일링 · DQ 화면이 진행 상태를 보여주려고] 두 번째 파이프라인의 실행 상태 조회 추가 (적재 상태 조회와 같은 모양, Fabric 오류 원문은 로그에만 남김)
        g.MapGet("{batchId:guid}/profiling/run", async (Guid batchId, MapsDbContext db, IFabricGateway fabric, ILogger<Program> log, CancellationToken ct) =>
        {
            if (await db.Batches.AsNoTracking().FirstOrDefaultAsync(x => x.Id == batchId, ct) is not { } b) return Results.NotFound();
            if (b.ReviewedAt is null) return Results.Ok(new { status = "notStarted", steps = Array.Empty<object>() });
            // 2026-11-23(월) [프로파일링을 따로 시작하게 바뀌어서] Fabric 적재를 거친 건은 시작 전이면 notStarted로 알리도록 수정
            if (b.ProfilingRunId is null) return Results.Ok(new { status = b.FabricRunId is not null ? "notStarted" : "unknown", steps = Array.Empty<object>() });
            try
            {
                var run = await fabric.GetProfilingRunAsync(b.ProfilingRunId, ct);
                if (run is null) return Results.Ok(new { status = "unknown", steps = Array.Empty<object>() });
                if (run.FailureReason is not null) log.LogWarning("프로파일링 · DQ 실행 실패 batch={BatchId} reason={Reason}", batchId, run.FailureReason);
                return Results.Ok(new
                {
                    status = run.Status,
                    startedAt = run.StartedAt,
                    endedAt = run.EndedAt,
                    message = run.Status == "failed" ? "프로파일링 · DQ 검사를 마치지 못했어요. 다시 시도하거나 데이터 팀에 문의해 주세요." : null,
                    // 2026-11-28(토) [실행 중인 활동을 협의한 문구로 보여주려고] 지금 하는 일 문구(stepText) 추가
                    stepText = run.Status == "running" ? PipelineActivityText.For(run.Steps) : null,
                    steps = run.Steps.Select(x => new { name = x.Name, status = x.Status }),
                });
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "프로파일링 · DQ 상태 조회에 실패했어요. batch={BatchId}", batchId);
                return Results.Json(new { message = "검사 상태를 읽지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
            }
        }).RequireAuthorization(Policies.AdminOrViewer);

        // 2026-11-19(목) [프로파일링 · DQ 실행이 실패하면 다시 시작할 방법이 없어서] 실패한 실행만 다시 시작하는 재시도 추가 (실행 중이거나 성공한 건은 막는다)
        g.MapPost("{batchId:guid}/profiling/retry", async (Guid batchId, MapsDbContext db, IFabricGateway fabric, BronzeSnapshotService snapshots, ClaimsPrincipal u, ILogger<Program> log, CancellationToken ct) =>
        {
            if (await db.Batches.FindAsync([batchId], ct) is not { } b) return Results.NotFound();
            if (Finished(b) is { } done) return Results.Conflict(new { message = done });
            if (b.ReviewedAt is null || b.ProfilingRunId is null) return Results.Conflict(new { message = "시작한 검사가 없어요." });
            FabricRunInfo? run;
            try { run = await fabric.GetProfilingRunAsync(b.ProfilingRunId, ct); }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "프로파일링 · DQ 재시도 전 상태 확인에 실패했어요. batch={BatchId}", batchId);
                return Results.Json(new { message = "검사 상태를 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
            }
            if (run?.Status != "failed") return Results.Conflict(new { message = "실패한 검사만 다시 시작할 수 있어요." });

            var started = await StartProfilingAsync(b, db, fabric, snapshots, log, ct);
            if (started.Error is not null) return started.Error;
            b.ProfilingRunId = started.RunId;
            db.Decisions.Add(new Decision { BatchId = b.Id, Stage = "프로파일링", Action = "재시도", Target = b.RunId, Actor = u.Identity?.Name ?? "" });
            await db.SaveChangesAsync(ct);
            return Results.Accepted($"/api/batches/{batchId}", new { profilingRunId = b.ProfilingRunId });
        }).RequireAuthorization(Policies.AdminOnly);

        // 2026-11-26(목) [데이터는 남기고 종료만 하는 버튼이 프로파일링 전에도 필요해서] 종료 조건을 Bronze 확인 이후에서 적재를 시작한 건이면 되도록 수정
        // 2026-11-18(수) [종료(SCR-013)로 FinishedAt을 채워 처리 중 목록에서 빼려고] 관리자 종료 추가 (Gold · 내보내기는 아직 연동 전이라 Bronze 확인 이후면 종료할 수 있다)
        g.MapPost("{batchId:guid}/finish", (Guid batchId, MapsDbContext db, ClaimsPrincipal u) =>
            Advance(db, batchId, u, "종료", "종료", b => Finished(b) ?? (b.StartedAt is null && b.ReviewedAt is null ? "적재를 시작한 뒤에 종료할 수 있어요." : null),
                b => b.FinishedAt = DateTime.UtcNow, b => new { finishedAt = b.FinishedAt }, accepted: false))
            .RequireAuthorization(Policies.AdminOnly);

        // 2026-11-18(수) [관리자가 막혔거나 잘못 올라온 제출을 정리하도록] 반려 추가: 반려 기록을 먼저 남기고 저장소 폴더를 지운다 (지우지 못해도 반려는 유지하고 결과로 알린다)
        g.MapPost("{batchId:guid}/reject", async (Guid batchId, RejectBody body, MapsDbContext db, IFabricGateway fabric, IUploadUrlIssuer issuer,
            BronzeSnapshotService snapshots, IConfiguration cfg, ClaimsPrincipal u, ILogger<Program> log, CancellationToken ct) =>
        {
            var reason = (body.Reason ?? "").Trim();
            if (reason.Length == 0) return Results.UnprocessableEntity(new { code = "REASON", message = "반려 사유를 입력해 주세요." });
            if (reason.Length > 500) return Results.UnprocessableEntity(new { code = "REASON", message = "반려 사유는 500자까지 쓸 수 있어요." });
            if (await db.Batches.FindAsync([batchId], ct) is not { } b) return Results.NotFound();
            if (b.FinishedAt is not null) return Results.Conflict(new { message = b.RejectedAt is not null ? "이미 반려한 제출이에요." : "이미 종료한 제출이에요." });

            // 2026-11-25(수) [적재를 시작한 건은 Bronze 데이터까지 지워야 해서] 반려는 Landing 파일만 지우는 적재 시작 전 건에만 쓰고, 시작한 건은 종료 후 데이터 삭제를 쓰게 수정
            if (b.StartedAt is not null) return Results.Conflict(new { code = "LOADED", message = "적재를 시작한 건은 '종료 후 데이터 삭제'를 사용해 주세요." });

            // 2026-11-24(화) [가져오는 중에 반려하면 파이프라인이 지운 폴더에 파일을 쓰게 되어서] 연동 가져오기가 실행 중이면 끝난 뒤에 반려하게 추가
            if (b.StartedAt is null && b.SubmittedAt is null && b.ImportRunId is not null)
            {
                FabricRunInfo? importRun;
                try { importRun = await fabric.GetLinkedRunAsync(b.ImportPipelineId ?? "", b.ImportRunId, ct); }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    log.LogError(ex, "반려 전 가져오기 상태 확인에 실패했어요. batch={BatchId}", batchId);
                    return Results.Json(new { message = "가져오기 상태를 확인하지 못해 반려할 수 없어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
                }
                if (importRun?.Status == "running") return Results.Conflict(new { code = "LOADING", message = "가져오기가 끝난 뒤에 반려할 수 있어요." });
            }

            var now = DateTime.UtcNow;
            b.RejectedAt = now;
            b.FinishedAt = now;
            db.Decisions.Add(new Decision { BatchId = b.Id, Stage = "제출", Action = "반려", Target = b.RunId, Actor = u.Identity?.Name ?? "", Note = reason });
            await db.SaveChangesAsync(ct);
            snapshots.Forget(b.Id);

            var files = "none";
            try { files = await issuer.DeleteFolderAsync(BatchFolder(cfg, b)) ? "deleted" : "none"; }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                files = "failed";
                log.LogError(ex, "반려한 제출의 저장소 파일을 지우지 못했어요. batch={BatchId}", b.Id);
            }
            return Results.Ok(new { rejectedAt = now, files });
        }).RequireAuthorization(Policies.AdminOnly);

        // 2026-11-18(수) [진행 현황의 회원사 선택 팝업]에 쓸 목록 추가: 제출 완료(확인 대기 · 진행 중)와 제출 전(제출 대기 · 적재 중 · 적재 실패) 건을 나눠 준다
        // 2026-11-18(수) [관리자가 같은 이름의 테스트 파일을 저장소와 대조하도록] 목록 항목에 파일 이름(files)과 저장소 폴더 경로(folder)를 추가
        g.MapGet("queue", async (MapsDbContext db, IFabricGateway fabric, IUploadUrlIssuer issuer, IMemoryCache cache, IConfiguration cfg, ILogger<Program> log, CancellationToken ct) =>
        {
            var open = await db.Batches.AsNoTracking().Include(b => b.Files).Where(b => b.FinishedAt == null).ToListAsync(ct);
            var names = await db.Companies.AsNoTracking().ToDictionaryAsync(c => c.Id, c => c.Name, ct);
            static string Time(DateTime t) => t.AddHours(9).ToString("yyyy-MM-dd HH:mm");
            string Name(Guid id) => names.TryGetValue(id, out var n) ? n : "";
            string[] FileNames(Batch b) => b.Files.Select(f => f.Name).OrderBy(n => n, StringComparer.OrdinalIgnoreCase).ToArray();

            // 2026-11-23(월) [회원사는 업로드까지만 하고 적재는 관리자가 시작하게 바뀌어서] 업로드 완료 탭(적재 대기 · 적재 중 · 적재 실패 · 확인 대기 · 진행 중)과 업로드 중 탭으로 나누도록 수정 (적재를 시작했지만 업로드 완료 기록이 없는 이전 건은 업로드 중에 둔다)
            async Task<object> Row(Batch b)
            {
                var stage = await StageOf(b, fabric, log, ct);
                // 2026-11-30(월) [목록에는 있는데 gen2에는 없는 건이 있어서] 적재 시작 전 건은 저장소에 파일이 남아 있는지 함께 알려 주도록 추가
                var storageMissing = stage == "uploaded" ? await StorageMissingAsync(b, issuer, cache, cfg, log, ct) : null;
                return new
                {
                    id = b.Id, runId = b.RunId, companyId = b.CompanyId, company = Name(b.CompanyId), fileCount = b.Files.Count, files = FileNames(b), folder = BatchFolder(cfg, b),
                    submittedAt = b.SubmittedAt is { } t ? Time(t) : null, uploadedAt = Time(b.CreatedAt), stage, canReject = stage is "uploading" or "uploaded" or "importFailed", storageMissing,
                };
            }
            var submitted = await Task.WhenAll(open.Where(b => b.SubmittedAt is not null).OrderByDescending(b => b.SubmittedAt).Select(Row));
            var before = await Task.WhenAll(open.Where(b => b.SubmittedAt is null).OrderByDescending(b => b.CreatedAt).Select(Row));
            // 2026-11-24(화) [시스템 연동 회원사는 제출이 없어도 진행 현황에서 고를 수 있어야 해서] 연동 회원사 목록(linked)을 함께 준다
            var linked = await db.Companies.AsNoTracking().Where(c => c.SystemLinked && c.PipelineName != null && c.Status == "활성" && !c.Archived)
                .OrderBy(c => c.Name).Select(c => new { companyId = c.Id, company = c.Name, pipelineName = c.PipelineName }).ToListAsync(ct);
            // 2026-11-25(수) [종료 후 데이터 삭제가 끝나기 전에 창을 닫아도 다시 볼 수 있게] 삭제가 끝나지 않은 건(deleting)을 함께 준다
            var deleting = await DeletingRows(db, fabric, log, names, ct);
            return Results.Ok(new { submitted, notSubmitted = before, linked, deleting });
        }).RequireAuthorization(Policies.AdminOrViewer);

        // 2026-11-18(수) [관리자가 취소한 제출을 회원사 화면에서 안내하려고] 내 가장 최근 제출이 반려된 건이면 알려 주는 조회 추가 (더 새로운 제출이 있으면 안내하지 않는다)
        // 2026-11-23(월) [여러 회원사에 속한 계정이 고른 회원사의 제출만 보려고] 선택 쿼리 companyId 추가 (보내지 않으면 소속 회원사 전체)
        g.MapGet("mine/latest", async (Guid? companyId, MapsDbContext db, ClaimsPrincipal u, CancellationToken ct) =>
        {
            var me = u.Identity?.Name ?? "";
            // 2026-11-18(수) [표시 이름은 겹치거나 바뀔 수 있어서] Entra 로그인이면 내 회원사의 제출로 찾도록 수정
            var (access, mine) = await CompanyAccess.ResolveAsync(u, db, ct);
            if (access is CompanyLookup.NoCompany or CompanyLookup.Inactive) return CompanyAccess.Denied(access);
            var mineQ = db.Batches.AsNoTracking();
            if (access == CompanyLookup.Found)
            {
                if (CompanyAccess.Scope(mine, companyId) is not { } ids) return Results.NotFound();
                mineQ = mineQ.Where(b => ids.Contains(b.CompanyId));
            }
            else mineQ = mineQ.Where(b => b.CreatedBy == me);
            var last = await mineQ.OrderByDescending(b => b.CreatedAt).FirstOrDefaultAsync(ct);
            if (last?.RejectedAt is null) return Results.NotFound();
            // 사유 안내는 관리자가 Teams 알림을 눌렀을 때만 나간 것이라, 보냈는지를 함께 알려 화면이 사실대로 안내하게 한다
            var noticeSent = await db.Decisions.AsNoTracking().AnyAsync(d => d.BatchId == last.Id && d.Stage == "알림" && d.Target == "회원사 반려" && d.RevertedByDecisionId == null, ct);
            return Results.Ok(new { id = last.Id, runId = last.RunId, rejectedAt = last.RejectedAt, noticeSent });
        }).RequireAuthorization(Policies.RequesterOnly);

        // 2026-11-26(목) [회원사가 올린 업로드가 어디까지 진행됐는지 보게 하려고] 내 회원사의 제출 목록(최근 20건)과 현재 단계(phase) 조회 추가. Fabric은 읽지 않고 제출 기록의 시각만으로 단계를 정한다
        // 2026-11-27(금) [회원사 화면이 프로파일링 이후에도 실버 적재까지 보이게] 프로파일링을 시작한 진행 중인 최근 3건은 DQ 리뷰 · 실버 반영 상태를 읽어 프로파일링 · 실버 단계 상태(stages)를 함께 준다. 못 읽으면 null
        g.MapGet("mine", async (Guid? companyId, MapsDbContext db, ProfilingResultService results, IFabricGateway fabric, IMemoryCache cache, ILogger<Program> log, ClaimsPrincipal u, CancellationToken ct) =>
        {
            var me = u.Identity?.Name ?? "";
            var (access, mine) = await CompanyAccess.ResolveAsync(u, db, ct);
            if (access is CompanyLookup.NoCompany or CompanyLookup.Inactive) return CompanyAccess.Denied(access);
            var q = db.Batches.AsNoTracking().Include(b => b.Files).Where(b => b.SubmittedAt != null);
            if (access == CompanyLookup.Found)
            {
                if (CompanyAccess.Scope(mine, companyId) is not { } ids) return Results.NotFound();
                q = q.Where(b => ids.Contains(b.CompanyId));
            }
            else q = q.Where(b => b.CreatedBy == me);
            var rows = await q.OrderByDescending(b => b.SubmittedAt).Take(20).ToListAsync(ct);
            static string? Time(DateTime? t) => t is { } v ? v.AddHours(9).ToString("yyyy-MM-dd HH:mm") : null;
            // waiting = 관리자가 적재를 시작하기 전, bronze = 적재 중이거나 적재 확인 대기, prep = 적재 확인 뒤 프로파일링 시작 전, profiling = 프로파일링 이후, finished = 종료, rejected = 반려
            static string Phase(Batch b) =>
                b.RejectedAt is not null ? "rejected"
                : b.FinishedAt is not null ? "finished"
                : b.ProfilingRunId is not null ? "profiling"
                : b.ReviewedAt is not null ? "prep"
                : b.StartedAt is not null ? "bronze"
                : "waiting";
            var stages = new Dictionary<Guid, MemberStageDto>();
            foreach (var b in rows.Where(x => Phase(x) == "profiling").Take(3))
            {
                try
                {
                    // 2026-11-27(금) [관리자가 AI 매핑 중인데 회원사 화면은 실버 적재로 보이던 문제]로 매핑 기록이 있으면 AI 매핑 진행 중으로 알리도록 수정
                    // 2026-11-27(금) [타겟 확정과 매핑엔진 성공이라는 명확한 성공 기록이 있는데 회원사 화면이 못 따르던 문제]로 타겟 확정 · 매핑엔진 성공 기록도 읽도록 수정
                    var mappingStarted = await db.MappingApprovals.AsNoTracking().AnyAsync(x => x.BatchId == b.Id, ct)
                        || await db.MappingResultRecords.AsNoTracking().AnyAsync(x => x.BatchId == b.Id, ct)
                        || await db.MappingExecutionReleases.AsNoTracking().AnyAsync(x => x.BatchId == b.Id, ct);
                    var targetConfirmed = await TargetEndpoints.ActiveAsync(db, b.Id, ct) is not null;
                    var candidateReady = await db.MappingExecutionReleases.AsNoTracking().AnyAsync(x => x.BatchId == b.Id &&
                        x.CompletedAt != null && x.RevokedAt == null &&
                        (x.ExecutionStatus == "CANDIDATE_READY" || x.ExecutionStatus == "CANDIDATE_READY_WITH_QUARANTINE"), ct);
                    stages[b.Id] = MemberStages.WithMapping(MemberStages.From(await ResultEndpoints.ReadReviewAsync(b, db, results, fabric, cache, log, ct)),
                        new MappingSignals(targetConfirmed, mappingStarted, candidateReady));
                }
                catch (Exception ex) when (ex is not OperationCanceledException) { log.LogWarning(ex, "회원사 진행 단계를 읽지 못했어요. batch={BatchId}", b.Id); }
            }
            return Results.Ok(rows.Select(b => new
            {
                id = b.Id, runId = b.RunId, phase = Phase(b), stages = stages.GetValueOrDefault(b.Id), fileCount = b.Files.Count,
                files = b.Files.Select(f => f.Name).OrderBy(n => n, StringComparer.OrdinalIgnoreCase).ToArray(),
                submittedAt = Time(b.SubmittedAt), startedAt = Time(b.StartedAt), reviewedAt = Time(b.ReviewedAt), finishedAt = Time(b.FinishedAt), rejectedAt = Time(b.RejectedAt),
            }));
        }).RequireAuthorization(Policies.RequesterOnly);

        // 2026-11-18(수) [새로고침해도 선택한 회원사를 이어서 보여주려고] 선택한 배치의 현재 상태 조회 추가
        g.MapGet("{batchId:guid}/summary", async (Guid batchId, MapsDbContext db, CancellationToken ct) =>
        {
            if (await db.Batches.AsNoTracking().FirstOrDefaultAsync(x => x.Id == batchId, ct) is not { } b) return Results.NotFound();
            var company = await db.Companies.AsNoTracking().FirstOrDefaultAsync(c => c.Id == b.CompanyId, ct);
            return Results.Ok(new
            {
                id = b.Id, runId = b.RunId, companyId = b.CompanyId, company = company?.Name ?? "", ingestDate = b.IngestDate,
                startedAt = b.StartedAt, submittedAt = b.SubmittedAt, reviewedAt = b.ReviewedAt, finishedAt = b.FinishedAt, rejectedAt = b.RejectedAt,
                // 2026-11-23(월) [프로파일링 화면이 시작 버튼을 보일지 정하려고] 프로파일링을 시작했는지 추가
                profilingStarted = b.ProfilingRunId is not null,
            });
        }).RequireAuthorization(Policies.AdminOrViewer);
    }

    // 2026-11-19(목) [프로파일링 시작과 재시도가 같은 방식으로 두 번째 파이프라인을 시작하려고] 적재된 파일 ID를 읽어 파이프라인을 시작하는 함수 추가
    static async Task<(string? RunId, IResult? Error)> StartProfilingAsync(Batch b, MapsDbContext db, IFabricGateway fabric, BronzeSnapshotService snapshots, ILogger<Program> log, CancellationToken ct)
    {
        var company = await db.Companies.FindAsync([b.CompanyId], ct);
        if (company is null) return (null, Results.NotFound());
        try
        {
            var (status, snap) = await snapshots.GetAsync(b, ct);
            if (status != BronzeLookup.Ok || snap is null)
                return (null, Results.Conflict(new { code = "BRONZE_NOT_READY", message = "적재 결과를 아직 읽을 수 없어요. 잠시 뒤 다시 눌러 주세요.", retry = true }));

            var ids = snap.Tables.Select(t => t.FileId).ToList();
            if (ids.Count == 0 || ids.Any(x => x is null))
            {
                log.LogError("적재된 테이블에서 파일 ID를 구하지 못했어요. batch={BatchId} tables={Tables}", b.Id, string.Join(",", snap.Tables.Select(t => t.Name)));
                return (null, Results.Json(new { code = "FILE_ID", message = "적재된 파일의 ID를 읽지 못했어요. 데이터 팀에 문의해 주세요." }, statusCode: StatusCodes.Status502BadGateway));
            }

            var runId = await fabric.StartProfilingAsync(
                new PipelineStartRequest(b.IngestDate.ToString("yyyy-MM-dd"), b.Id.ToString(), company.Id.ToString(), company.Name), ids.Select(x => x!).ToList(), ct);
            return (runId, null);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogError(ex, "프로파일링 · DQ 시작에 실패했어요. batch={BatchId}", b.Id);
            return (null, Results.Json(new { message = "검사를 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway));
        }
    }

    static readonly SemaphoreSlim StorageGate = new(6);

    // 2026-11-30(월) [목록에는 있는데 gen2에는 없는 건이 있어서] 적재를 시작하기 전 건의 등록 파일이 저장소에 하나도 없으면 true. 저장소가 연결되지 않았거나 읽지 못했거나 등록 파일이 없으면 null(모름). 목록을 열 때마다 읽지 않게 30초 보관한다
    static async Task<bool?> StorageMissingAsync(Batch b, IUploadUrlIssuer issuer, IMemoryCache cache, IConfiguration cfg, ILogger<Program> log, CancellationToken ct)
    {
        if (!issuer.IsConfigured || b.Files.Count == 0) return null;
        if (cache.TryGetValue($"storage-missing:{b.Id}", out bool? cached)) return cached;
        bool? missing = null;
        await StorageGate.WaitAsync(ct);
        try
        {
            var present = await issuer.ListPathsAsync($"{BatchFolder(cfg, b)}/");
            missing = !b.Files.Any(f => present.Contains(f.BlobPath));
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning(ex, "저장소의 업로드 파일을 확인하지 못했어요. batch={BatchId}", b.Id);
        }
        finally { StorageGate.Release(); }
        if (missing is not null) cache.Set($"storage-missing:{b.Id}", missing, TimeSpan.FromSeconds(30));
        return missing;
    }

    // 2026-11-18(수) [회원사 화면과 관리자 화면이 같은 API를 쓰되 용어는 다르게 보여주려고] 로그인한 역할에 맞는 문구를 고르는 함수 추가
    static string Say(ClaimsPrincipal u, string member, string admin) => u.IsInRole(Roles.Requester) ? member : admin;

    // 종료되었거나 반려된 건은 더 진행할 수 없다
    static string? Finished(Batch b) => b.RejectedAt is not null ? "취소된 제출이에요." : b.FinishedAt is not null ? "이미 종료한 제출이에요." : null;

    // 같은 회원사에서 적재를 시작했지만 아직 끝나지 않은 건 (exceptId는 자기 자신을 빼려는 값)
    static Task<Batch?> InProgress(MapsDbContext db, Guid companyId, Guid? exceptId) =>
        db.Batches.AsNoTracking().Where(b => b.CompanyId == companyId && b.FinishedAt == null && b.StartedAt != null && (exceptId == null || b.Id != exceptId))
            .OrderBy(b => b.CreatedAt).FirstOrDefaultAsync();

    static IResult BusyResult(Batch b) => Results.Conflict(new
    {
        code = "BATCH_IN_PROGRESS",
        message = "이미 처리 중인 제출이 있어요.",
        batch = new { id = b.Id, runId = b.RunId, startedAt = b.StartedAt, submittedAt = b.SubmittedAt },
    });

    // 업로드 경로에서 배치 한 건의 폴더 (이 폴더를 지우면 이 배치의 파일만 없어진다)
    static string BatchFolder(IConfiguration cfg, Batch b)
    {
        var prefix = (cfg["Storage:PathPrefix"] ?? "").Trim('/');
        return $"_landing/{(prefix.Length > 0 ? prefix + "/" : "")}ingest_date={b.IngestDate:yyyy-MM-dd}/batch_id={b.Id}";
    }

    // 2026-11-23(월) [업로드 · 적재 · 확인 단계를 한 목록에서 구분하려고] 건의 상태: uploading(업로드 중) · uploaded(적재 대기) · loading(적재 중) · failed(적재 실패) · review(적재 확인 대기) · working(확인 뒤 진행 중) · unknown(확인 필요)
    static async Task<string> StageOf(Batch b, IFabricGateway fabric, ILogger<Program> log, CancellationToken ct)
    {
        // 2026-11-24(화) [시스템 연동 회원사는 업로드가 아니라 파이프라인이 가져오는 중이라서] 가져오기 실행이 있고 파일 등록 전이면 importing · importFailed로 구분하도록 추가
        if (b.StartedAt is null && b.SubmittedAt is null && b.ImportRunId is not null)
        {
            try { return (await fabric.GetLinkedRunAsync(b.ImportPipelineId ?? "", b.ImportRunId, ct))?.Status == "failed" ? "importFailed" : "importing"; }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogWarning(ex, "가져오는 중인 건의 Fabric 상태를 읽지 못했어요. batch={BatchId}", b.Id);
                return "importing";
            }
        }
        if (b.StartedAt is null) return b.SubmittedAt is null ? "uploading" : "uploaded";
        if (b.ReviewedAt is not null) return "working";
        if (b.FabricRunId is null) return "unknown";
        try
        {
            var run = await fabric.GetRunAsync(b.FabricRunId, ct);
            return run?.Status switch { "running" => "loading", "failed" => "failed", "succeeded" => "review", _ => "unknown" };
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning(ex, "적재 중인 건의 Fabric 상태를 읽지 못했어요. batch={BatchId}", b.Id);
            return "unknown";
        }
    }

    // 2026-11-12(목) [원본 파일명을 그대로 저장 경로에 쓰므로] 경로 구분자 · 제어 문자 · 끝의 점과 공백 · 과도한 길이를 거부하는 검사 추가
    static bool IsValidFileName(string name) =>
        !string.IsNullOrWhiteSpace(name) && name.Length <= 200 && name == name.Trim() && !name.EndsWith('.')
        && !name.Any(c => c is '/' or '\\' || char.IsControl(c)) && name != "." && name != "..";

    static string Ext(string name) => Path.GetExtension(name).TrimStart('.').ToLowerInvariant();

    // 단계 전환과 결정 이력 기록을 한 번에 한다 (이력은 지우지 않는다)
    static async Task<IResult> Advance(MapsDbContext db, Guid id, ClaimsPrincipal u, string stage, string action,
        Func<Batch, string?> guard, Action<Batch> apply, Func<Batch, object> view, bool accepted)
    {
        if (await db.Batches.FindAsync(id) is not { } b) return Results.NotFound();
        if (guard(b) is { } why) return Results.Conflict(new { message = why });
        apply(b);
        db.Decisions.Add(new Decision { BatchId = id, Stage = stage, Action = action, Target = b.RunId, Actor = u.Identity?.Name ?? "" });
        await db.SaveChangesAsync();
        return accepted ? Results.Accepted($"/api/batches/{id}", view(b)) : Results.Ok(view(b));
    }
}
