// 2026-11-04(수) [OpenAPI 데이터 등록 · Bronze 제출 · 확인]에 맞춰 배치 엔드포인트 추가
using System.Security.Claims;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

// 2026-11-09(월) [팀 개념 제거]로 요청을 팀 ID에서 회원사 ID로 수정
public record CreateBatch(Guid CompanyId);
// 2026-11-10(화) [데이터 팀 협의서 경로 규칙에 소스가 없어서] 요청에서 Source를 빼고 Dataset(consultation, code, customer)만 받도록 수정
// 2026-11-12(목) [데이터 팀 요청으로 원본 파일명 그대로 저장]해서 요청에서 Dataset을 제거
public record FileRequest(string Name, long Size);

public static class BatchEndpoints
{
    static readonly HashSet<string> Allowed = ["csv", "xlsx", "json", "txt", "zip"];
    static readonly HashSet<string> Audio = ["mp3", "wav", "m4a", "aac", "flac", "ogg", "wma"];

    public static void MapBatches(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/batches");

        g.MapPost("", async (CreateBatch body, MapsDbContext db, ClaimsPrincipal u) =>
        {
            var c = await db.Companies.FindAsync(body.CompanyId);
            if (c is null) return Results.ValidationProblem(new Dictionary<string, string[]> { ["companyId"] = ["회원사를 선택해 주세요."] });
            if (c.Status != "활성" || c.Archived) return Results.ValidationProblem(new Dictionary<string, string[]> { ["companyId"] = ["사용할 수 없는 회원사예요."] });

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
            var bad = files.Where(f => !Allowed.Contains(Ext(f.Name))).ToList();
            if (bad.Count > 0)
                return Results.UnprocessableEntity(new { code = "MSG-30", message = Audio.Contains(Ext(bad[0].Name)) ? "음성 파일은 올릴 수 없어요." : "지원하지 않는 형식이에요.", files = bad.Select(f => f.Name) });

            var badName = files.Where(f => !IsValidFileName(f.Name)).ToList();
            if (badName.Count > 0)
                return Results.UnprocessableEntity(new { code = "FILENAME", message = "파일 이름에 쓸 수 없는 문자가 있어요.", files = badName.Select(f => f.Name) });
            if (files.GroupBy(f => f.Name, StringComparer.OrdinalIgnoreCase).Any(g => g.Count() > 1))
                return Results.UnprocessableEntity(new { code = "DUPLICATE", message = "같은 이름의 파일은 하나만 올릴 수 있어요." });

            var company = await db.Companies.FindAsync(batch.CompanyId);
            if (company is null || !CompanyEndpoints.IsValidName(company.Name))
                return Results.UnprocessableEntity(new { code = "NAME", message = "회원사 이름에 쓸 수 없는 문자가 있어요. 회원사 관리에서 이름을 고쳐 주세요." });

            var prefix = (cfg["Storage:PathPrefix"] ?? "").Trim('/');
            var dir = $"_landing/{(prefix.Length > 0 ? prefix + "/" : "")}ingest_date={batch.IngestDate:yyyy-MM-dd}/batch_id={batch.Id}/customer_id={company.Id}/customer_name={company.Name}";
            var plan = files.Select(f => (File: f, Ext: Ext(f.Name), Path: $"{dir}/{f.Name}")).ToList();

            // 같은 배치 폴더에 같은 이름의 파일이 이미 저장소에 있으면 덮어쓰지 않고 거부한다 (배치마다 폴더가 달라 다른 배치와는 겹치지 않는다)
            var exists = new List<string>();
            foreach (var p in plan)
                if (await issuer.ExistsWithPrefixAsync(p.Path)) exists.Add(p.File.Name);
            if (exists.Count > 0)
                return Results.Conflict(new { code = "ALREADY_EXISTS", message = "이미 같은 이름의 파일이 올라가 있어요.", files = exists });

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
        g.MapPost("{batchId:guid}/start", async (Guid batchId, MapsDbContext db, IFabricGateway fabric, ILogger<Program> log, CancellationToken ct) =>
        {
            if (await db.Batches.FindAsync([batchId], ct) is not { } b) return Results.NotFound();
            if (b.StartedAt is not null) return Results.Conflict(new { message = "이미 시작했어요." });
            var company = await db.Companies.FindAsync([b.CompanyId], ct);
            if (company is null) return Results.NotFound();

            string? fabricRunId;
            try
            {
                fabricRunId = await fabric.StartPipelineAsync(
                    new PipelineStartRequest(b.IngestDate.ToString("yyyy-MM-dd"), b.Id.ToString(), company.Id.ToString(), company.Name), ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "Fabric 적재 시작에 실패했어요. batch={BatchId}", batchId);
                return Results.Json(new { message = "적재를 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
            }

            b.StartedAt = DateTime.UtcNow;
            b.FabricRunId = fabricRunId;
            await db.SaveChangesAsync(ct);
            // Fabric 설정이 없으면 null → 작업 번호 없이 접수만 한다
            return Results.Accepted($"/api/batches/{batchId}", new { taskId = (Guid?)null, fabricRunId });
        }).RequireAuthorization(Policies.RequesterOnly);

        // 2026-11-16(월) [화면이 적재 진행 상태를 보여주려고] Fabric 실행 상태 조회 추가 (Fabric 오류 원문은 개인정보가 섞일 수 있어 화면에 주지 않고 로그에만 남김)
        g.MapGet("{batchId:guid}/run", async (Guid batchId, MapsDbContext db, IFabricGateway fabric, ILogger<Program> log, CancellationToken ct) =>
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
                    message = run.Status == "failed" ? "적재하지 못했어요. 관리자에게 문의해 주세요." : null,
                    steps = run.Steps.Select(x => new { name = x.Name, status = x.Status }),
                });
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "Fabric 상태 조회에 실패했어요. batch={BatchId}", batchId);
                return Results.Json(new { message = "적재 상태를 읽지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
            }
        }).RequireAuthorization();

        // 2026-11-16(월) [적재 결과 화면(SCR-005 · SCR-012)에 실제 데이터를 보여주려고] 배치 ID로 Bronze 적재 결과를 읽는 조회 추가 (적재가 성공하기 전에는 부분 건수를 주지 않는다)
        g.MapGet("{batchId:guid}/bronze", async (Guid batchId, MapsDbContext db, IFabricGateway fabric, IBronzeReader bronze, ILogger<Program> log, CancellationToken ct) =>
        {
            if (await db.Batches.FindAsync([batchId], ct) is not { } b) return Results.NotFound();
            if (b.StartedAt is null) return Results.NotFound(new { message = "아직 적재하지 않았어요." });
            try
            {
                var run = b.FabricRunId is null ? null : await fabric.GetRunAsync(b.FabricRunId, ct);
                if (run is null || run.Status != "succeeded") return Results.NotFound(new { message = "적재가 아직 끝나지 않았어요." });
                var tables = await bronze.GetTablesAsync(batchId, ct);
                if (tables is null || tables.Count == 0) return Results.NotFound(new { message = "적재 결과를 아직 읽을 수 없어요. 잠시 뒤 다시 확인해 주세요." });

                var company = await db.Companies.FindAsync([b.CompanyId], ct);
                var files = tables.Select(t =>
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
                var elapsed = run.StartedAt is { } s && run.EndedAt is { } e ? Elapsed(e - s) : "";
                return Results.Ok(new
                {
                    company = company?.Name ?? "",
                    fileCount = files.Count,
                    originalRows = tables.Sum(t => t.RowCount),
                    tableCount = tables.Count,
                    // 적재 오류 건수는 아직 읽을 곳이 없어 성공한 실행이면 0으로 둔다 (가정값)
                    errorCount = 0,
                    elapsed,
                    files,
                    submittedAt = b.SubmittedAt is { } sub ? sub.AddHours(9).ToString("yyyy-MM-dd HH:mm") : null,
                    reviewedAt = b.ReviewedAt is { } rev ? rev.AddHours(9).ToString("yyyy-MM-dd HH:mm") : null,
                });
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "Bronze 적재 결과 조회에 실패했어요. batch={BatchId}", batchId);
                return Results.Json(new { message = "적재 결과를 읽지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
            }
        }).RequireAuthorization();

        g.MapPost("{batchId:guid}/bronze/submit", (Guid batchId, MapsDbContext db, ClaimsPrincipal u) =>
            Advance(db, batchId, u, "Bronze 적재", "제출", b => b.SubmittedAt is not null ? "이미 제출했어요." : b.StartedAt is null ? "적재를 먼저 시작해 주세요." : null,
                b => b.SubmittedAt = DateTime.UtcNow, b => new { submittedAt = b.SubmittedAt }, accepted: false))
            .RequireAuthorization(Policies.RequesterOnly);

        g.MapPost("{batchId:guid}/bronze/confirm", (Guid batchId, MapsDbContext db, ClaimsPrincipal u) =>
            Advance(db, batchId, u, "Bronze 적재", "적재 확인", b => b.ReviewedAt is not null ? "이미 확인했어요." : b.SubmittedAt is null ? "요청사가 아직 제출하지 않았어요." : null,
                b => b.ReviewedAt = DateTime.UtcNow, b => new { reviewedAt = b.ReviewedAt }, accepted: true))
            .RequireAuthorization(Policies.AdminOnly);
    }

    // 2026-11-12(목) [원본 파일명을 그대로 저장 경로에 쓰므로] 경로 구분자 · 제어 문자 · 끝의 점과 공백 · 과도한 길이를 거부하는 검사 추가
    static bool IsValidFileName(string name) =>
        !string.IsNullOrWhiteSpace(name) && name.Length <= 200 && name == name.Trim() && !name.EndsWith('.')
        && !name.Any(c => c is '/' or '\\' || char.IsControl(c)) && name != "." && name != "..";

    static string Ext(string name) => Path.GetExtension(name).TrimStart('.').ToLowerInvariant();

    // 2026-11-16(월) [적재 결과 화면의 소요 시간 문구]를 "4분 12초" 형태로 만드는 함수 추가
    static string Elapsed(TimeSpan t)
    {
        var s = (int)Math.Max(0, t.TotalSeconds);
        return s >= 3600 ? $"{s / 3600}시간 {s % 3600 / 60}분" : s >= 60 ? $"{s / 60}분 {s % 60}초" : $"{s}초";
    }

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
