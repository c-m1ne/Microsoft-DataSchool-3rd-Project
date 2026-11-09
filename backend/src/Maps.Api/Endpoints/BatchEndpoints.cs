// 2026-11-04(수) [OpenAPI 데이터 등록 · Bronze 제출 · 확인]에 맞춰 배치 엔드포인트 추가
using System.Security.Claims;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public record CreateBatch(Guid MemberTeamId);
// 2026-11-05(목) [업로드 경로에 소스 · 데이터셋이 필요]해 요청에 Source · Dataset 추가
public record FileRequest(string Name, long Size, string Source, string Dataset);

public static class BatchEndpoints
{
    static readonly HashSet<string> Allowed = ["csv", "xlsx", "json", "txt", "zip"];
    // 2026-11-05(목) [ADLS _landing 소스 폴더 이름 기준]으로 허용 소스 추가 (homepage_complaint 표기는 데이터 팀 확인 중)
    static readonly HashSet<string> Sources = ["inbound", "outbound", "salesforce", "homepage_complaint", "chatbot"];
    static readonly System.Text.RegularExpressions.Regex DatasetRx = new(@"^[a-z0-9_]{1,50}$");
    static readonly HashSet<string> Audio = ["mp3", "wav", "m4a", "aac", "flac", "ogg", "wma"];

    public static void MapBatches(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/batches");

        g.MapPost("", async (CreateBatch body, MapsDbContext db, ClaimsPrincipal u) =>
        {
            var team = await db.CompanyTeams.FirstOrDefaultAsync(t => t.Id == body.MemberTeamId);
            if (team is null) return Results.ValidationProblem(new Dictionary<string, string[]> { ["memberTeamId"] = ["회원사를 선택해 주세요."] });
            var c = await db.Companies.FindAsync(team.CompanyId);
            if (c is null || c.Status != "활성" || c.Archived) return Results.ValidationProblem(new Dictionary<string, string[]> { ["memberTeamId"] = ["사용할 수 없는 회원사예요."] });

            var today = DateTime.UtcNow.ToString("yyyyMMdd");
            var seq = await db.Batches.CountAsync(b => b.RunId.StartsWith($"MIG-{today}-")) + 1;
            // 2026-11-05(목) [ingest_date는 한국 시각 기준(데이터 팀 확인 중)]으로 IngestDate 저장
            var batch = new Batch { RunId = $"MIG-{today}-{seq:000}", CompanyTeamId = team.Id, CreatedBy = u.Identity?.Name ?? "", IngestDate = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(9)) };
            db.Batches.Add(batch);
            await db.SaveChangesAsync();
            return Results.Created($"/api/batches/{batch.Id}", new { id = batch.Id, runId = batch.RunId, company = c.Name, team = team.Name });
        }).RequireAuthorization(Policies.RequesterOnly);

        g.MapPost("{batchId:guid}/files/sas", async (Guid batchId, List<FileRequest> files, MapsDbContext db, IUploadUrlIssuer issuer) =>
        {
            if (!await db.Batches.AnyAsync(b => b.Id == batchId)) return Results.NotFound();
            var bad = files.Where(f => !Allowed.Contains(Ext(f.Name))).ToList();
            if (bad.Count > 0)
                return Results.UnprocessableEntity(new { code = "MSG-30", message = Audio.Contains(Ext(bad[0].Name)) ? "음성 파일은 올릴 수 없어요." : "지원하지 않는 형식이에요.", files = bad.Select(f => f.Name) });

            // 2026-11-05(목) [ADLS 경로 규칙 · 같은 폴더 덮어쓰기 방지]로 소스 · 데이터셋 검사와 충돌 검사 추가
            var invalid = files.Where(f => !Sources.Contains(f.Source) || !DatasetRx.IsMatch(f.Dataset ?? "")).ToList();
            if (invalid.Count > 0)
                return Results.UnprocessableEntity(new { code = "SOURCE", message = "데이터 종류(소스 · 데이터셋)를 확인해 주세요.", files = invalid.Select(f => f.Name) });
            if (files.GroupBy(f => (f.Source, f.Dataset)).Any(g => g.Count() > 1))
                return Results.UnprocessableEntity(new { code = "DUPLICATE", message = "같은 데이터 종류의 파일은 하나만 올릴 수 있어요." });

            var batch = await db.Batches.FindAsync(batchId);
            var pairs = files.Select(f => f.Source + "/" + f.Dataset).ToList();
            var busy = await db.BatchFiles.Where(x => x.BatchId != batchId)
                .Join(db.Batches.Where(b => b.IngestDate == batch!.IngestDate && b.FinishedAt == null), x => x.BatchId, b => b.Id, (x, b) => x.Source + "/" + x.Dataset)
                .Where(k => pairs.Contains(k)).AnyAsync();
            if (busy) return Results.Conflict(new { message = "같은 날짜에 같은 데이터 종류를 처리 중인 다른 배치가 있어요." });

            var result = new List<object>();
            foreach (var f in files)
            {
                var ext = Ext(f.Name);
                var name = $"{f.Dataset}.{ext}";
                var path = $"_landing/{f.Source}/{f.Dataset}/ingest_date={batch!.IngestDate:yyyy-MM-dd}/{name}";
                var file = new BatchFile { BatchId = batchId, Source = f.Source, Dataset = f.Dataset, OriginalName = f.Name, Name = name, Format = ext.ToUpperInvariant(), SizeBytes = f.Size, BlobPath = path };
                // 2026-11-09(월) [사용자 위임 키 SAS 발급이 비동기라서] await로 수정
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
