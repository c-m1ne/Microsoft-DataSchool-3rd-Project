using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public static class AiReviewEndpoints
{
    public static void MapAiReviewResults(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/batches/{batchId:guid}/ai-review", async (
            Guid batchId, MapsDbContext db, IServiceProvider services, HttpResponse response,
            ILogger<AiReviewService> log, CancellationToken ct) =>
        {
            response.Headers.CacheControl = "no-store";
            var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId, ct);
            if (batch is null) return Results.NotFound();
            try
            {
                var result = await services.GetRequiredService<AiReviewService>().ReadAsync(batch.Id, batch.CompanyId, ct);
                response.Headers.ETag = "\"" + result.Revision + "\"";
                return Results.Ok(result);
            }
            catch (AiPreviewMissingException)
            {
                return Results.NotFound(new { code = "AI_PREVIEW_NOT_FOUND", message = "AI 검토 결과가 아직 준비되지 않았어요." });
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // Do not expose result contents, object paths, SDK errors or credentials.
                log.LogWarning("AI review result could not be verified. batch={BatchId}", batchId);
                return Results.Json(new { code = "AI_PREVIEW_UNAVAILABLE", message = "AI 검토 결과를 확인하지 못했어요." },
                    statusCode: StatusCodes.Status502BadGateway);
            }
        }).WithTags("AI Review").WithName("getAiReviewStatus")
          .Produces<AiReviewSnapshot>().Produces(404).Produces(502)
          .RequireAuthorization(Policies.AdminOrViewer);
    }
}
