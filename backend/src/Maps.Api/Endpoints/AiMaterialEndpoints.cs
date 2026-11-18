using System.Security.Claims;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public static class AiMaterialEndpoints
{
    public static void MapAiMaterialUploads(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/ai-materials/batches", async (Guid companyId, MapsDbContext db, ClaimsPrincipal user,
            HttpResponse response, CancellationToken ct) =>
        {
            response.Headers.CacheControl = "no-store";
            var admin = user.IsInRole(Roles.Admin);
            var owner = user.Identity?.Name;
            return Results.Ok(await db.Batches.AsNoTracking()
                .Where(b => b.CompanyId == companyId && (admin || (b.CreatedBy != "" && b.CreatedBy == owner)))
                .OrderByDescending(b => b.CreatedAt).Take(100)
                .Select(b => new { id = b.Id, runId = b.RunId }).ToArrayAsync(ct));
        })
            .WithTags("AI Customer Materials")
            .RequireAuthorization(policy => policy.RequireRole(Roles.Admin, Roles.Requester));
        var group = app.MapGroup("/api/batches/{batchId:guid}/ai-materials").WithTags("AI Customer Materials");
        group.RequireAuthorization(policy => policy.RequireRole(Roles.Admin, Roles.Requester));
        group.MapPost("", (Guid batchId, AiMaterialRequest body, MapsDbContext db, ClaimsPrincipal user,
            AiMaterialUploadService service, HttpResponse response, CancellationToken ct) =>
            Execute(batchId, db, user, response, company => service.RegisterAsync(company, batchId, body, ct), ct))
            .Produces<AiMaterialUploadResult>().Produces(400).Produces(403).Produces(409).Produces(503);
        group.MapPost("/{uploadId:guid}/complete", (Guid batchId, Guid uploadId, MapsDbContext db, ClaimsPrincipal user,
            AiMaterialUploadService service, HttpResponse response, CancellationToken ct) =>
            Execute(batchId, db, user, response, company => service.CompleteAsync(company, batchId, uploadId, ct), ct))
            .Produces<AiMaterialUploadResult>().Produces(404).Produces(409).Produces(503);
        group.MapGet("/{uploadId:guid}", (Guid batchId, Guid uploadId, MapsDbContext db, ClaimsPrincipal user,
            AiMaterialUploadService service, HttpResponse response, CancellationToken ct) =>
            Execute(batchId, db, user, response, company => service.StatusAsync(company, batchId, uploadId, ct), ct))
            .Produces<AiMaterialUploadResult>().Produces(404).Produces(503);
        group.MapGet("/{uploadId:guid}/receipt", (Guid batchId, Guid uploadId, MapsDbContext db, ClaimsPrincipal user,
            AiMaterialUploadService service, HttpResponse response, CancellationToken ct) =>
            Execute(batchId, db, user, response, async company =>
            {
                var receipt = await service.ReceiptAsync(company, batchId, uploadId, ct);
                return receipt is null ? Results.NotFound() : Results.Ok(receipt.Value);
            }, ct)).RequireAuthorization(Policies.AdminOnly);
    }

    static async Task<IResult> Execute<T>(Guid batchId, MapsDbContext db, ClaimsPrincipal user,
        HttpResponse response, Func<Guid, Task<T>> action, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId, ct);
        if (batch is null) return Results.NotFound();
        if (!user.IsInRole(Roles.Admin) &&
            (string.IsNullOrEmpty(batch.CreatedBy) || batch.CreatedBy != user.Identity?.Name)) return Results.Forbid();
        try
        {
            var result = await action(batch.CompanyId);
            return result is IResult http ? http : Results.Ok(result);
        }
        catch (AiMaterialNotConfiguredException) { return Problem(503, "AI_MATERIAL_NOT_CONFIGURED", "고객 자료 저장소와 프로젝트 연결 설정이 필요해요."); }
        catch (KeyNotFoundException) { return Results.NotFound(); }
        catch (AiMaterialConflictException) { return Problem(409, "AI_MATERIAL_CONFLICT", "파일 내용이나 판본을 확인한 뒤 다시 시도해 주세요."); }
        catch (Exception ex) when (ex is ArgumentException or AiPreviewInvalidException)
        { return Problem(400, "AI_MATERIAL_INVALID", "자료 종류·파일 형식·크기를 확인해 주세요."); }
        catch (Exception ex) when (ex is not OperationCanceledException)
        { return Problem(502, "AI_MATERIAL_UNAVAILABLE", "고객 자료의 저장 상태를 확인하지 못했어요."); }
    }

    static IResult Problem(int status, string code, string message) => Results.Json(new { code, message }, statusCode: status);
}
