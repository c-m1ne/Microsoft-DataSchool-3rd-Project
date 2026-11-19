using Maps.Api.Auth;

namespace Maps.Api.Endpoints;

public static class PublicTermSnapshotEndpoints
{
    public static void MapPublicTermSnapshot(this WebApplication app)
    {
        var entra = !string.IsNullOrWhiteSpace(app.Configuration["Entra:TenantId"]) &&
            !string.IsNullOrWhiteSpace(app.Configuration["Entra:ClientId"]);
        var local = app.Environment.IsDevelopment() &&
            string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WEBSITE_INSTANCE_ID")) &&
            app.Configuration.GetValue<bool>("DirectSourceCsv:AllowDevelopmentAuth");
        if (!entra && !local) return;

        var group = app.MapGroup("/api/ai/public-standards/snapshot").RequireAuthorization(Policies.AdminOrViewer);
        group.MapGet("", (string? query, int? page, HttpResponse response) =>
        {
            response.Headers.CacheControl = "no-store";
            var text = query?.Trim() ?? "";
            if (text.Length > 120 || text.Any(char.IsControl) || page is < 1 or > 1000)
                return Results.BadRequest(new { code = "INVALID_QUERY" });
            return Results.Ok(DirectCsvNative.BrowseTerms(text, page ?? 1));
        });
        group.MapPost("/explain", (TermQuestion request, HttpResponse response) =>
        {
            response.Headers.CacheControl = "no-store";
            if (request.ReferenceId is not { Length: > 0 and <= 128 } ||
                request.Kind is not ("overview" or "scope"))
                return Results.BadRequest(new { code = "INVALID_QUESTION" });
            var answer = DirectCsvNative.DescribeTerm(request.ReferenceId, request.Kind);
            return answer is null ? Results.NotFound(new { code = "TERM_NOT_FOUND" }) : Results.Ok(answer);
        });
    }
    public sealed record TermQuestion(string? ReferenceId, string? Kind);
}
