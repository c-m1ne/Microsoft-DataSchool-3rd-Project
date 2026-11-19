using Azure;
using Azure.Identity;
using Maps.Api.Auth;
using Maps.Api.Integrations;
using System.Text.Json;

namespace Maps.Api.Endpoints;

public static class AiPublicStandardsEndpoints
{
    public static void MapAiPublicStandards(this IEndpointRouteBuilder app)
    {
        var routes = app.MapGroup("/api/ai/public-standards").RequireAuthorization(Policies.AdminOrViewer);
        routes.MapGet("", (string? query, AzurePublicStandards service, HttpResponse response, CancellationToken ct) =>
            Run(query, 0, response, text => service.SearchAsync(text, ct), ct));
        routes.MapPost("/explain", (PublicStandardsQuery body, AzurePublicStandards service, HttpResponse response, CancellationToken ct) =>
            Run(body.Query, 1, response, text => service.ExplainAsync(text, ct), ct));
    }

    static async Task<IResult> Run<T>(string? query, int minLength, HttpResponse response, Func<string, Task<T>> operation, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        var text = query?.Trim() ?? "";
        if (text.Length < minLength || text.Length > 120 || text.Any(char.IsControl))
            return Results.BadRequest(new { code = "AI_INVALID_QUERY", message = "검색어를 120자 이내로 입력해 주세요." });
        try { return Results.Ok(await operation(text)); }
        catch (AiPublicNotConfiguredException)
        {
            return Problem(503, "AI_NOT_CONFIGURED", "공개 표준사전 연결이 아직 설정되지 않았어요.");
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return Problem(504, "AI_TIMEOUT", "AI 응답 시간이 초과됐어요.");
        }
        catch (Exception ex) when (ex is HttpRequestException or RequestFailedException or AuthenticationFailedException
            or JsonException or InvalidDataException or InvalidOperationException or KeyNotFoundException)
        {
            return Problem(502, "AI_UPSTREAM_FAILED", "공개 표준사전 또는 AI에 연결하지 못했어요.");
        }
    }

    static IResult Problem(int status, string code, string message) => Results.Json(new { code, message }, statusCode: status);

    public sealed record PublicStandardsQuery(string? Query);
}
