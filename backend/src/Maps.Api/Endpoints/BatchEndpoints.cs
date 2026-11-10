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
public record FileRequest(string Name, long Size, string Dataset);

public static class BatchEndpoints
{
    static readonly HashSet<string> Allowed = ["csv", "xlsx", "json", "txt", "zip"];
    // 2026-11-10(화) [데이터 팀 협의서 ST-02]에 맞춰 허용 데이터셋을 3종으로 수정
    static readonly HashSet<string> Datasets = ["consultation", "code", "customer"];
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
        g.MapPost("{batchId:guid}/files/sas", async (Guid batchId, List<FileRequest> files, MapsDbContext db, IUploadUrlIssuer issuer, IConfiguration cfg) =>
        {
            if (await db.Batches.FindAsync(batchId) is not { } batch) return Results.NotFound();
            var bad = files.Where(f => !Allowed.Contains(Ext(f.Name))).ToList();
            if (bad.Count > 0)
                return Results.UnprocessableEntity(new { code = "MSG-30", message = Audio.Contains(Ext(bad[0].Name)) ? "음성 파일은 올릴 수 없어요." : "지원하지 않는 형식이에요.", files = bad.Select(f => f.Name) });

            var invalid = files.Where(f => !Datasets.Contains(f.Dataset ?? "")).ToList();
            if (invalid.Count > 0)
                return Results.UnprocessableEntity(new { code = "DATASET", message = "데이터 종류를 골라 주세요.", files = invalid.Select(f => f.Name) });
            if (files.GroupBy(f => f.Dataset).Any(g => g.Count() > 1))
                return Results.UnprocessableEntity(new { code = "DUPLICATE", message = "같은 데이터 종류의 파일은 하나만 올릴 수 있어요." });

            var company = await db.Companies.FindAsync(batch.CompanyId);
            if (company is null || !CompanyEndpoints.IsValidName(company.Name))
                return Results.UnprocessableEntity(new { code = "NAME", message = "회원사 이름에 쓸 수 없는 문자가 있어요. 회원사 관리에서 이름을 고쳐 주세요." });

            var prefix = (cfg["Storage:PathPrefix"] ?? "").Trim('/');
            var dir = $"_landing/{(prefix.Length > 0 ? prefix + "/" : "")}ingest_date={batch.IngestDate:yyyy-MM-dd}/customer_id={company.Id}/customer_name={company.Name}";
            var plan = files.Select(f => (File: f, Ext: Ext(f.Name), Stem: $"{dir}/{f.Dataset}.")).ToList();

            // 같은 날짜 · 회원사 · 데이터 종류가 이미 있으면(확장자가 달라도) 덮어쓰지 않고 거부한다
            var exists = new List<string>();
            foreach (var p in plan)
            {
                var inOtherBatch = await db.BatchFiles.AnyAsync(x => x.BatchId != batchId && x.BlobPath.StartsWith(p.Stem));
                if (inOtherBatch || await issuer.ExistsWithPrefixAsync(p.Stem)) exists.Add(p.File.Name);
            }
            if (exists.Count > 0)
                return Results.Conflict(new { code = "ALREADY_EXISTS", message = "이미 같은 데이터가 올라가 있어요.", files = exists });

            var result = new List<object>();
            foreach (var p in plan)
            {
                // 같은 배치에서 다시 요청하면(재시도) 이전 요청 기록을 새로 바꾼다
                db.BatchFiles.RemoveRange(db.BatchFiles.Where(x => x.BatchId == batchId && x.BlobPath.StartsWith(p.Stem)));
                var name = $"{p.File.Dataset}.{p.Ext}";
                var path = $"{dir}/{name}";
                var file = new BatchFile { BatchId = batchId, Dataset = p.File.Dataset, OriginalName = p.File.Name, Name = name, Format = p.Ext.ToUpperInvariant(), SizeBytes = p.File.Size, BlobPath = path };
                var issued = await issuer.IssueAsync(batchId, file.Id, path);
                db.BatchFiles.Add(file);
                result.Add(new { fileId = file.Id, uploadUrl = issued?.Url, blobPath = path, expiresAt = issued?.ExpiresAt });
            }
            await db.SaveChangesAsync();
            return Results.Ok(result);
        }).RequireAuthorization(Policies.RequesterOnly);

        g.MapPost("{batchId:guid}/start", async (Guid batchId, MapsDbContext db, IFabricGateway fabric, CancellationToken ct) =>
        {
            if (await db.Batches.FindAsync(batchId) is not { } b) return Results.NotFound();
            if (b.StartedAt is not null) return Results.Conflict(new { message = "이미 시작했어요." });
            b.StartedAt = DateTime.UtcNow;
            await db.SaveChangesAsync(ct);
            // Fabric 연동 전에는 null → 작업 번호 없이 접수만 한다
            var fabricRunId = await fabric.StartPipelineAsync(b.RunId, "bronze", ct);
            return Results.Accepted($"/api/batches/{batchId}", new { taskId = (Guid?)null, fabricRunId });
        }).RequireAuthorization(Policies.RequesterOnly);

        g.MapPost("{batchId:guid}/bronze/submit", (Guid batchId, MapsDbContext db, ClaimsPrincipal u) =>
            Advance(db, batchId, u, "Bronze 적재", "제출", b => b.SubmittedAt is not null ? "이미 제출했어요." : b.StartedAt is null ? "적재를 먼저 시작해 주세요." : null,
                b => b.SubmittedAt = DateTime.UtcNow, b => new { submittedAt = b.SubmittedAt }, accepted: false))
            .RequireAuthorization(Policies.RequesterOnly);

        g.MapPost("{batchId:guid}/bronze/confirm", (Guid batchId, MapsDbContext db, ClaimsPrincipal u) =>
            Advance(db, batchId, u, "Bronze 적재", "적재 확인", b => b.ReviewedAt is not null ? "이미 확인했어요." : b.SubmittedAt is null ? "요청사가 아직 제출하지 않았어요." : null,
                b => b.ReviewedAt = DateTime.UtcNow, b => new { reviewedAt = b.ReviewedAt }, accepted: true))
            .RequireAuthorization(Policies.AdminOnly);
    }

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
