using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public static class AiTargetDesignEndpoints
{
    public static void MapAiTargetDesigns(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/batches/{batchId:guid}/ai-target-designs").WithTags("AI Target Designs");
        group.MapGet("", (Guid batchId, MapsDbContext db, IServiceProvider services, HttpResponse response, CancellationToken ct) =>
            Execute(batchId, db, services, response, (s, company) => s.ReadAsync(batchId, company, ct), ct))
            .Produces<AiTargetDesignResponse>().Produces(404).Produces(503).RequireAuthorization(Policies.AdminOrViewer);
        group.MapPost("", (Guid batchId, AiSaveTargetRequest body, MapsDbContext db, IServiceProvider services,
            HttpResponse response, CancellationToken ct) => Execute(batchId, db, services, response,
                (s, company) => s.SaveAsync(batchId, company, body, ct), ct))
            .Produces<AiTargetDesignResponse>().Produces(400).Produces(409).Produces(503).RequireAuthorization(Policies.AdminOnly);
        group.MapPost("/complete", (Guid batchId, AiCompleteTargetsRequest body, MapsDbContext db,
            IServiceProvider services, HttpResponse response, CancellationToken ct) => Execute(batchId, db, services,
                response, (s, company) => s.CompleteAsync(batchId, company, body, ct), ct))
            .Produces<AiTargetDesignResponse>().Produces(400).Produces(409).Produces(503).RequireAuthorization(Policies.AdminOnly);
    }

    static async Task<IResult> Execute(Guid batchId, MapsDbContext db, IServiceProvider services,
        HttpResponse response, Func<AiTargetDesignService, Guid, Task<AiTargetDesignResponse>> action, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId, ct);
        if (batch is null) return Results.NotFound();
        try
        {
            var result = await action(services.GetRequiredService<AiTargetDesignService>(), batch.CompanyId);
            if (result.Revision is not null) response.Headers.ETag = "\"" + result.Revision + "\"";
            return Results.Ok(result);
        }
        catch (AiDesignNotConfiguredException) { return Problem(503, "AI_DESIGN_NOT_CONFIGURED", "Target 설계 저장 연결을 확인해 주세요."); }
        catch (AiDesignConflictException) { return Problem(409, "AI_DESIGN_REVISION_CONFLICT", "입력 또는 설계 판본이 바뀌었어요. 다시 조회해 주세요."); }
        catch (Exception ex) when (ex is AiPreviewInvalidException or ArgumentException)
        { return Problem(400, "AI_DESIGN_INVALID", "Target 설계 입력을 확인해 주세요."); }
        catch (Exception ex) when (ex is not OperationCanceledException)
        { return Problem(502, "AI_DESIGN_UNAVAILABLE", "Target 설계를 저장하거나 조회하지 못했어요."); }
    }

    static IResult Problem(int status, string code, string message) => Results.Json(new { code, message }, statusCode: status);
}
