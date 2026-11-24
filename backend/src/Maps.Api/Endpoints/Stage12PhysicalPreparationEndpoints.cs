using System.Text.Json;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Integrations;

namespace Maps.Api.Endpoints;

public static class Stage12PhysicalPreparationEndpoints
{
    public static void MapStage12PhysicalPreparation(this IEndpointRouteBuilder app)
    {
        // Backend-to-backend preparation only; no UI or model/receipt download route.
        app.MapPost("/api/batches/{batchId:guid}/mapping/stage12/prepare-physical", PrepareAsync)
            .RequireAuthorization(Policies.AdminOnly).ExcludeFromDescription();
    }

    static async Task<IResult> PrepareAsync(Guid batchId, MapsDbContext db, IMappingAuthority authority,
        ITargetDocumentReader targets, IMappingResultReader results, ISourceSchemaReader schemas,
        IServiceProvider services, IConfiguration settings, HttpResponse response, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        if (!settings.GetValue<bool>("Stage12PhysicalReview:AllowWrites"))
            return Results.Json(new { code = "stage12_physical_writes_disabled" }, statusCode: 503);
        var store = services.GetService<Stage12PhysicalReviewStore>() ?? Stage12PhysicalReviewStore.Create(settings);
        if (store is null)
            return Results.Json(new { code = "stage12_physical_store_unavailable" }, statusCode: 503);
        try
        {
            var result = await Stage12PhysicalPreparation.PrepareAsync(batchId, db, authority, targets, results, schemas, store, ct);
            return result.State == "prepared" ? Results.NoContent() :
                Results.Conflict(new { code = result.Code });
        }
        catch (Exception e) when (e is TargetStoreException or ResultStoreException)
        {
            return Results.Json(new { code = "stage12_physical_store_failed" }, statusCode: 503);
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or ArgumentException or KeyNotFoundException)
        {
            // Never expose document paths, constants, or internal exception messages.
            return Results.Conflict(new { code = "stage12_physical_evidence_invalid" });
        }
    }
}
