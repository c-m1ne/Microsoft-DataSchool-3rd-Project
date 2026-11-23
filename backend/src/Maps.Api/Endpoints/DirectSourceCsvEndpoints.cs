using Maps.Api.Auth;

namespace Maps.Api.Endpoints;

public static class DirectSourceCsvEndpoints
{
    public static void MapDirectSourceCsv(this WebApplication app)
    {
        var settings = app.Configuration.GetSection("DirectSourceCsv");
        var entra = !string.IsNullOrWhiteSpace(app.Configuration["Entra:TenantId"]) &&
            !string.IsNullOrWhiteSpace(app.Configuration["Entra:ClientId"]);
        var localValidation = app.Environment.IsDevelopment() &&
            string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WEBSITE_INSTANCE_ID")) &&
            settings.GetValue<bool>("AllowDevelopmentAuth");

        if (!settings.GetValue<bool>("Enabled") || (!entra && !localValidation)) return;
        var routes = app.MapGroup("/api/ai-validation/source-csv").RequireAuthorization(Policies.AdminOnly);
        Func<HttpContext, Task<IResult>> analyze = DirectCsvNative.RunAsync;
        Func<HttpContext, Task<IResult>> assistant = DirectCsvAssistant.AskAsync;
        Func<HttpContext, Task<IResult>> mappingSuggestions = DirectCsvAssistant.SuggestMappingsAsync;
        routes.MapPost("", analyze);
        routes.MapPost("/assistant", assistant);
        routes.MapPost("/mapping-suggestions", mappingSuggestions);
    }
}
