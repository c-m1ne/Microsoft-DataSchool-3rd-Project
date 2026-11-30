using System.Text.Json;

namespace Maps.Api.Endpoints;

internal static class ReferenceCatalogBrowse
{
    private const int PageSize = 20;
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);
    private sealed record Item(string Id, string Label, string[] Aliases, string Kind, string Source,
        string? Definition, string? PhysicalName, string? DataType, string Revision);

    internal static bool IsCategory(string? category) => category is "standard_domain" or "standard_code";

    internal static async Task<IResult> ReadAsync(HttpContext context, string category, string query,
        int page, CancellationToken ct)
    {
        var config = context.RequestServices.GetRequiredService<IConfiguration>();
        var path = config["Ai:ReferenceCatalogPath"];
        if (string.IsNullOrWhiteSpace(path) || !Path.IsPathFullyQualified(path))
            return Results.Json(new { code = "REFERENCE_CATALOG_UNAVAILABLE" }, statusCode: 503);
        try
        {
            await using var stream = File.OpenRead(path);
            if (stream.Length > 8 * 1024 * 1024)
                return Results.Json(new { code = "REFERENCE_CATALOG_UNAVAILABLE" }, statusCode: 503);
            var items = await JsonSerializer.DeserializeAsync<Item[]>(stream, Options, ct);
            if (items is null || items.Any(x => x is null || string.IsNullOrWhiteSpace(x.Id) ||
                    string.IsNullOrWhiteSpace(x.Label) || x.Aliases is null || x.Aliases.Any(a => a is null) ||
                    !IsCategory(x.Kind) || x.Source is not ("public_standard" or "reference_standard") ||
                    string.IsNullOrWhiteSpace(x.Revision)) || items.Select(x => x.Id).Distinct(StringComparer.Ordinal).Count() != items.Length)
                return Results.Json(new { code = "REFERENCE_CATALOG_UNAVAILABLE" }, statusCode: 503);
            var matched = items.Where(x => x.Kind == category && (query.Length == 0 ||
                new[] { x.Label, x.PhysicalName, x.Definition, x.DataType }.Concat(x.Aliases)
                    .Any(v => v?.Contains(query, StringComparison.OrdinalIgnoreCase) == true)))
                .OrderBy(x => x.Source, StringComparer.Ordinal).ThenBy(x => x.Label, StringComparer.Ordinal)
                .ThenBy(x => x.Id, StringComparer.Ordinal).ToArray();
            var terms = matched.Skip((page - 1) * PageSize).Take(PageSize).Select(x =>
                new MapsDictionaryEndpoints.Row(x.Id, x.Label, x.Aliases, x.Kind, x.Source, x.Definition,
                    x.PhysicalName, x.DataType, null, null, x.Revision, null)).ToArray();
            return Results.Ok(new { source = "maps_dictionary", catalog = "MAPS", version = "reference-catalog-v1",
                page, pageSize = PageSize, total = matched.Length,
                projectTotal = matched.Count(x => x.Source == "reference_standard"),
                publicTotal = matched.Count(x => x.Source == "public_standard"), publicStatus = "ok",
                terms, companies = Array.Empty<object>() });
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException or ArgumentException or NotSupportedException)
        {
            return Results.Json(new { code = "REFERENCE_CATALOG_UNAVAILABLE" }, statusCode: 503);
        }
    }
}
