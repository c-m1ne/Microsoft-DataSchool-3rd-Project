using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.RegularExpressions;
using Azure.Core;
using Azure.Identity;

namespace Maps.Api.Endpoints;

internal static class ProjectDictionarySearch
{
    const string Edition = "maps-project-standard-v1";
    const string Prefix = "maps-project-";
    static readonly ManagedIdentityCredential Managed = Maps.Api.Integrations.OperationTimeouts.CreateManagedCredential();
    static readonly DefaultAzureCredential Local = Maps.Api.Integrations.OperationTimeouts.CreateCredential();
    static readonly TokenRequestContext Scope = new(["https://search.azure.com/.default"]);
    static string ReferenceId(MapsDictionaryEndpoints.Row row) => Prefix + Guid.Parse(row.Id).ToString("N");
    static string Quote(string value) => "'" + value.Replace("'", "''", StringComparison.Ordinal) + "'";
    internal sealed record SyncResult(string Status, HashSet<string> IndexedIds, int Total)
    {
        internal string For(string id) => IndexedIds.Contains(id) ? "indexed" : Status == "disabled" ? "disabled" : "pending";
    }
    internal sealed record LookupResult(string Status, HashSet<string> ReferenceIds);

    static (Uri Endpoint, string Index, string Key)? Settings(HttpContext context)
    {
        var config = context.RequestServices.GetRequiredService<IConfiguration>();
        var index = config["Ai:SearchIndex"];
        var key = config["Ai:ProjectDictionaryKeyField"];
        if (!config.GetValue("Ai:SearchEnabled", true) || !config.GetValue("Ai:ProjectDictionarySearchEnabled", false) ||
            string.IsNullOrWhiteSpace(index) || !Regex.IsMatch(index, @"\A[a-z0-9][a-z0-9-]{1,126}[a-z0-9]\z") ||
            key is not ("reference_id" or "id") ||
            !Uri.TryCreate(config["Ai:SearchEndpoint"], UriKind.Absolute, out var endpoint) ||
            endpoint.Scheme != Uri.UriSchemeHttps || !endpoint.Host.EndsWith(".search.windows.net", StringComparison.OrdinalIgnoreCase) ||
            !endpoint.IsDefaultPort || !string.IsNullOrEmpty(endpoint.UserInfo) || endpoint.PathAndQuery != "/" || endpoint.Fragment.Length != 0)
            return null;
        return (endpoint, index, key);
    }

    static async Task<JsonElement> SendAsync(HttpContext context, (Uri Endpoint, string Index, string Key) settings,
        string action, object body)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
        var credential = string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WEBSITE_INSTANCE_ID"))
            ? context.RequestServices.GetService<TokenCredential>() ?? Local : Managed;
        var token = await credential.GetTokenAsync(Scope, timeout.Token);
        using var request = new HttpRequestMessage(HttpMethod.Post,
            new Uri(settings.Endpoint, $"indexes/{settings.Index}/docs/{action}?api-version=2024-07-01"))
        { Content = JsonContent.Create(body) };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
        var client = context.RequestServices.GetRequiredService<IHttpClientFactory>().CreateClient("maps-search");
        using var response = await client.SendAsync(request, timeout.Token);
        response.EnsureSuccessStatusCode();
        using var json = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: timeout.Token);
        if (json is null) throw new InvalidOperationException("Missing search response.");
        return json.RootElement.Clone();
    }

    internal static async Task<SyncResult> SyncAsync(HttpContext context, IReadOnlyCollection<MapsDictionaryEndpoints.Row> rows)
    {
        var settings = Settings(context);
        var indexed = new HashSet<string>(StringComparer.Ordinal);
        if (settings is null) return new("disabled", indexed, rows.Count);
        foreach (var chunk in rows.Chunk(100))
        {
            var byKey = chunk.ToDictionary(ReferenceId, row => row.Id, StringComparer.Ordinal);
            var documents = chunk.Select(row =>
            {
                var id = ReferenceId(row);
                var document = new Dictionary<string, object?>
                {
                    ["@search.action"] = "mergeOrUpload", ["reference_id"] = id,
                    ["reference_type"] = row.Kind, ["origin"] = "project_standard",
                    ["label"] = row.Label, ["aliases"] = new[] { row.PhysicalName! },
                    ["definition"] = "Registered MAPS project standard.",
                    ["customer_id"] = row.CompanyId!.Value.ToString("D"), ["project_id"] = null,
                    ["active"] = true, ["license_verified"] = false,
                    ["standardization_candidate_enabled"] = false,
                    ["catalog_version"] = Edition, ["reference_version"] = Edition,
                };
                document[settings.Value.Key] = id;
                return document;
            }).ToArray();
            try
            {
                var response = await SendAsync(context, settings.Value, "index", new { value = documents });
                if (!response.TryGetProperty("value", out var values) || values.ValueKind != JsonValueKind.Array) continue;
                foreach (var group in values.EnumerateArray().Where(item => item.ValueKind == JsonValueKind.Object &&
                    TargetPublicSearch.Text(item, "key") is not null).GroupBy(item => TargetPublicSearch.Text(item, "key")!))
                {
                    if (group.Count() != 1 || !byKey.TryGetValue(group.Key, out var id)) continue;
                    var item = group.Single();
                    if (item.TryGetProperty("status", out var status) && status.ValueKind == JsonValueKind.True &&
                        item.TryGetProperty("statusCode", out var code) && code.TryGetInt32(out var number) && number is >= 200 and < 300)
                        indexed.Add(id);
                }
            }
            catch (Exception ex) when (!context.RequestAborted.IsCancellationRequested &&
                ex is AuthenticationFailedException or HttpRequestException or OperationCanceledException or JsonException or InvalidOperationException)
            { /* SQL is authoritative; explicit sync can retry. */ }
        }
        return new(indexed.Count == rows.Count ? "ok" : indexed.Count == 0 ? "unavailable" : "partial", indexed, rows.Count);
    }

    internal static async Task<LookupResult> LookupAsync(HttpContext context, IReadOnlyCollection<string> queries)
    {
        var settings = Settings(context);
        var ids = new HashSet<string>(StringComparer.Ordinal);
        if (settings is null) return new("disabled", ids);
        try
        {
            foreach (var chunk in queries.Chunk(16))
            {
                var terms = chunk.SelectMany(q => new[] { q.Trim(), MapsDictionaryEndpoints.Normalize(q), MapsDictionaryEndpoints.ComparisonKey(q) })
                    .Distinct(StringComparer.Ordinal).ToArray();
                var exact = string.Join(" or ", terms.Select(q => "label eq " + Quote(q) + " or aliases/any(a: a eq " + Quote(q) + ")"));
                var filter = "active eq true and origin eq 'project_standard' and catalog_version eq " + Quote(Edition) +
                    " and reference_version eq " + Quote(Edition) + " and (reference_type eq 'standard_word' or reference_type eq 'standard_term') and (" + exact + ")";
                var response = await SendAsync(context, settings.Value, "search", new
                { search = "*", filter, select = "reference_id", top = 100, count = true });
                if (!response.TryGetProperty("value", out var rows) || rows.ValueKind != JsonValueKind.Array ||
                    !response.TryGetProperty("@odata.count", out var count) || !count.TryGetInt64(out var total) || total != rows.GetArrayLength())
                    return new("partial", ids);
                foreach (var row in rows.EnumerateArray())
                {
                    var id = TargetPublicSearch.Text(row, "reference_id");
                    if (id is null || !id.StartsWith(Prefix, StringComparison.Ordinal) || !Guid.TryParseExact(id[Prefix.Length..], "N", out var decisionId))
                        return new("partial", ids);
                    ids.Add(decisionId.ToString("D"));
                }
            }
            return new("ok", ids);
        }
        catch (Exception ex) when (!context.RequestAborted.IsCancellationRequested &&
            ex is AuthenticationFailedException or HttpRequestException or OperationCanceledException or JsonException or InvalidOperationException)
        { return new("unavailable", ids); }
    }
}
