using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public record QueueRecommendationBody(Guid RequestId, string? SourceRevision);

public static class AiReviewEndpoints
{
    public static void MapAiReviewResults(this IEndpointRouteBuilder app)
    {
        var jobs = app.MapGroup("/api/batches/{batchId:guid}/ai-recommendations/jobs");
        jobs.AddEndpointFilter<RequesterBatchOwnerFilter>();
        jobs.MapGet("", (Guid batchId, Guid? requestId, MapsDbContext db, AiRecommendationJobs service,
            HttpResponse response, CancellationToken ct) =>
            RunJobAsync(batchId, db, response, ct, async company =>
                Results.Ok(await service.StatusAsync(company, batchId, ct, requestId))))
            .RequireAuthorization(Policies.AdminOrViewer);
        jobs.MapPost("", (Guid batchId, QueueRecommendationBody body, MapsDbContext db,
            AiRecommendationJobs service, HttpResponse response, CancellationToken ct) =>
            RunJobAsync(batchId, db, response, ct, async company =>
            {
                if (body.RequestId == Guid.Empty || body.SourceRevision is not { Length: 64 } ||
                    body.SourceRevision.Any(value => value is not (>= '0' and <= '9' or >= 'a' and <= 'f')))
                    return Results.BadRequest(new { code = "INVALID_RECOMMENDATION_REQUEST" });
                var state = await service.QueueAsync(company, batchId, body.RequestId, body.SourceRevision, ct);
                return Results.Json(state, statusCode: state.State == "not_configured" ? 503 :
                    state.State is "queued" or "running" ? 202 : 200);
            }, writing: true)).RequireAuthorization(Policies.AdminOnly);
        app.MapGet("/api/batches/{batchId:guid}/ai-workflow-readiness", async (
            Guid batchId, string? targetId, MapsDbContext db, IServiceProvider services,
            HttpResponse response, CancellationToken ct) =>
        {
            response.Headers.CacheControl = "no-store";
            if (targetId is not null)
            {
                try { AiPreviewValidator.Identifier(targetId); }
                catch (AiPreviewInvalidException)
                {
                    return Results.BadRequest(new { code = "INVALID_TARGET_ID", message = "Target 식별자를 확인해 주세요." });
                }
            }
            var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId, ct);
            if (batch is null) return Results.NotFound();
            try
            {
                var result = await services.GetRequiredService<AiWorkflowReadinessService>()
                    .ReadAsync(batch.Id, batch.CompanyId, targetId, ct);
                return Results.Ok(result);
            }
            catch (AiWorkflowTargetMissingException) { return Results.NotFound(); }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                return Results.Json(new { code = "AI_WORKFLOW_STATE_UNAVAILABLE", message = "AI 작업 준비 상태를 확인하지 못했어요." },
                    statusCode: StatusCodes.Status502BadGateway);
            }
        }).WithTags("AI Review").WithName("getAiWorkflowReadiness")
          .Produces<AiWorkflowReadiness>().Produces(400).Produces(404).Produces(502)
          .RequireAuthorization(Policies.AdminOrViewer);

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

    static async Task<IResult> RunJobAsync(Guid batchId, MapsDbContext db, HttpResponse response,
        CancellationToken ct, Func<Guid, Task<IResult>> operation, bool writing = false)
    {
        response.Headers.CacheControl = "no-store";
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(item => item.Id == batchId, ct);
        if (batch is null) return Results.NotFound();
        if (writing && (batch.FinishedAt is not null || batch.RejectedAt is not null))
            return Results.Conflict(new { code = "RECOMMENDATION_BATCH_CLOSED" });
        try { return await operation(batch.CompanyId); }
        catch (AiRecommendationJobConflictException)
        {
            return Results.Conflict(new { code = "RECOMMENDATION_INPUT_CONFLICT" });
        }
        catch (Exception ex) when (ex is Azure.RequestFailedException { Status: 401 or 403 } or Azure.Identity.AuthenticationFailedException)
        {
            return Results.Json(new AiRecommendationJobState("not_configured", Code: "RECOMMENDATION_STORAGE_ACCESS_REQUIRED"),
                statusCode: writing ? 503 : 200);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return Results.Json(new { code = "RECOMMENDATION_STATE_UNAVAILABLE" }, statusCode: 502);
        }
    }
}
