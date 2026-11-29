using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.RegularExpressions;
using Azure.Core;
using Azure.Identity;

namespace Maps.Api.Endpoints;

internal sealed record PublicSearchCandidate(string? SourceId, string CandidateId, string Version,
    string LogicalName, JsonElement Standard, int Rank);
internal sealed record PublicSearchResult(string? SourceId, string Status, PublicSearchCandidate[] Candidates,
    string? SelectedCandidateId = null, bool Searched = false);

internal static partial class TargetPublicSearch
{
    internal const string Prefix = "search-public-";
    internal static string CanonicalId(string candidateId) => "public-" + candidateId[Prefix.Length..];
    static readonly ManagedIdentityCredential ManagedCredential = new(ManagedIdentityId.SystemAssigned);
    static readonly DefaultAzureCredential LocalCredential = new();
    static readonly TokenRequestContext Scope = new(["https://search.azure.com/.default"]);
    const string PublicFilter = "active eq true and license_verified eq true and origin eq 'public_standard' " +
        "and customer_id eq null and project_id eq null and reference_type eq 'standard_term' " +
        "and standardization_candidate_enabled eq true";
    const string Fields = "reference_id,label,catalog_version,reference_version,domain_reference_id,domain_name";
    const string NoMatch = "no_match";

    internal static string? RequestedConcept(string text)
    {
        var match = Concept().Match(text);
        var label = match.Success ? match.Groups["label"].Value.Trim() : null;
        return label is "전체" or "공통" or "Target" or "타겟" ? null : label;
    }

    internal static async Task<PublicSearchResult> RecommendAsync(HttpContext context, string concept,
        string? sourceId, string? sourceName, string? metadata, string? definition, bool requireContextForBinding)
    {
        var intent = string.Join(' ', new[] { concept, metadata, definition }.Where(value => !string.IsNullOrWhiteSpace(value)));
        var searched = false;
        try
        {
            // Query the literal requested term and its aliases before considering lexical matches.
            var exact = $" and (label eq {Quote(concept)} or aliases/any(a: a eq {Quote(concept.ToUpperInvariant())} or a eq {Quote(concept)}))";
            var hits = await FindAsync(context, "*", exact, 8);
            searched = true;
            if (hits.Length == 0)
            {
                // Distinguish a wrong edition from a missing term, even on an empty scoped result.
                if ((await FindAsync(context, "*", "", 1, scopeEdition: false)).Any(row => !CorrectEdition(row)))
                    return new(sourceId, "version_mismatch", [], Searched: true);
                var keywords = string.Join(' ', Keyword().Matches(intent).Select(match => match.Value)
                    .Where(value => value.Length >= 2).Distinct(StringComparer.OrdinalIgnoreCase).Take(24));
                if (keywords.Length == 0) return new(sourceId, NoMatch, [], Searched: true);
                hits = await FindAsync(context, keywords, "", 8);
            }
            var candidates = hits.Select((row, index) => Resolve(row, sourceId, index + 1)).ToArray();
            if (candidates.Any(candidate => candidate is null) ||
                candidates.Select(candidate => candidate!.CandidateId).Distinct().Count() != candidates.Length)
                return new(sourceId, "version_mismatch", [], Searched: true);
            var verified = candidates.Cast<PublicSearchCandidate>().ToArray();
            if (verified.Length == 0) return new(sourceId, NoMatch, [], Searched: true);

            var exactMatches = verified.Where(candidate => IsExact(candidate, concept)).ToArray();
            string? selected = exactMatches.Length == 1 ? exactMatches[0].CandidateId : null;
            var hasBusinessContext = !string.IsNullOrWhiteSpace(metadata) || !string.IsNullOrWhiteSpace(definition);
            if (selected is null && (exactMatches.Length > 1 || !Equal(concept, sourceName) || hasBusinessContext || sourceId is null))
                selected = await AzureOpenAiCandidateAssistant.ChoosePublicAsync(context, intent, verified);
            if (selected is null) return new(sourceId, "held", [], Searched: true);

            var chosen = verified.Single(candidate => candidate.CandidateId == selected);
            var verifiedAlias = IsExact(chosen, sourceName);
            var bound = sourceId is not null && (verifiedAlias || (hasBusinessContext && (!requireContextForBinding ||
                new[] { metadata, definition }.Any(value => value?.Contains(concept, StringComparison.OrdinalIgnoreCase) == true))));
            return new(sourceId, "suggested", [chosen with { SourceId = bound ? sourceId : null }], selected, true);
        }
        catch (SearchFailure failure) { return new(sourceId, failure.Code, [], Searched: searched); }
    }

    internal static async Task<bool> RevalidateAsync(HttpContext context, IReadOnlyCollection<PublicSearchCandidate> expected)
    {
        if (expected.Count == 0) return true;
        var ids = expected.Select(candidate => candidate.CandidateId[Prefix.Length..]).Distinct().ToArray();
        try
        {
            foreach (var batch in ids.Chunk(64))
            {
                var filter = $" and search.in(reference_id, {Quote(string.Join(',', batch))}, ',')";
                var rows = await FindAsync(context, "*", filter, batch.Length);
                if (rows.Length != batch.Length || rows.Select(row => Text(row, "reference_id")).Distinct().Count() != batch.Length ||
                    rows.Any(row => Resolve(row, null, 1) is not { } resolved || !batch.Contains(resolved.CandidateId[Prefix.Length..])))
                    return false;
            }
            return true;
        }
        catch (SearchFailure) { return false; }
    }

    static PublicSearchCandidate? Resolve(JsonElement row, string? sourceId, int rank)
    {
        var id = Text(row, "reference_id");
        if (!CorrectEdition(row) || DirectCsvNative.FindPublicTerm(id) is not { } term ||
            term.Label != Text(row, "label") || Text(term.Standard, "domainReferenceId") != Text(row, "domain_reference_id") ||
            Text(term.Standard, "domainName") != Text(row, "domain_name"))
            return null;
        return new(sourceId, Prefix + id, DirectCsvNative.Edition, term.Label, term.Standard, rank);
    }

    static bool CorrectEdition(JsonElement row) => Text(row, "catalog_version") == DirectCsvNative.Catalog &&
        Text(row, "reference_version") == DirectCsvNative.Edition;

    static async Task<JsonElement[]> FindAsync(HttpContext context, string search, string filter, int top, bool scopeEdition = true)
    {
        var config = context.RequestServices.GetRequiredService<IConfiguration>();
        var index = config["Ai:SearchIndex"];
        if (!config.GetValue("Ai:SearchEnabled", true)) throw new SearchFailure("disabled");
        if (string.IsNullOrWhiteSpace(index) || !IndexName().IsMatch(index) ||
            !Uri.TryCreate(config["Ai:SearchEndpoint"], UriKind.Absolute, out var endpoint) ||
            endpoint.Scheme != Uri.UriSchemeHttps || !endpoint.Host.EndsWith(".search.windows.net", StringComparison.OrdinalIgnoreCase) ||
            !endpoint.IsDefaultPort || !string.IsNullOrEmpty(endpoint.UserInfo) || endpoint.PathAndQuery != "/" || endpoint.Fragment.Length != 0)
            throw new SearchFailure("disabled");
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
            timeout.CancelAfter(TimeSpan.FromSeconds(8));
            TokenCredential credential = string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WEBSITE_INSTANCE_ID"))
                ? context.RequestServices.GetService<TokenCredential>() ?? LocalCredential
                : ManagedCredential;
            var token = await credential.GetTokenAsync(Scope, timeout.Token);
            var edition = scopeEdition
                ? $" and catalog_version eq {Quote(DirectCsvNative.Catalog)} and reference_version eq {Quote(DirectCsvNative.Edition)}"
                : "";
            using var request = new HttpRequestMessage(HttpMethod.Post,
                new Uri(endpoint, $"indexes/{index}/docs/search?api-version=2024-07-01"))
            {
                Content = JsonContent.Create(new
                {
                    search, filter = PublicFilter + edition + filter, top, select = Fields,
                    queryType = "simple", searchFields = "label,aliases,definition",
                })
            };
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
            var client = context.RequestServices.GetRequiredService<IHttpClientFactory>().CreateClient("maps-search");
            using var response = await client.SendAsync(request, timeout.Token);
            if (response.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized) throw new SearchFailure("permission_denied");
            response.EnsureSuccessStatusCode();
            using var document = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: timeout.Token);
            if (document is null || !document.RootElement.TryGetProperty("value", out var rows) ||
                rows.ValueKind != JsonValueKind.Array || rows.GetArrayLength() > top)
                throw new SearchFailure("unavailable");
            return rows.EnumerateArray().Select(row => row.Clone()).ToArray();
        }
        catch (AuthenticationFailedException) { throw new SearchFailure("permission_denied"); }
        catch (Exception ex) when (!context.RequestAborted.IsCancellationRequested &&
            ex is HttpRequestException or OperationCanceledException or JsonException or InvalidOperationException)
        { throw new SearchFailure("unavailable"); }
    }


    // Dictionary browsing is read-only and deliberately excludes raw source records.
    internal sealed record CatalogResult(string Status, long Total, JsonElement[] Rows);
    internal static async Task<CatalogResult> BrowseCatalogAsync(HttpContext context, string kind,
        string query, int skip, int top, IReadOnlyList<string>? exact = null)
    {
        if (kind is not ("standard_word" or "standard_term") || skip < 0 || top is < 1 or > 100)
            throw new ArgumentException("Invalid dictionary request.");
        var config = context.RequestServices.GetRequiredService<IConfiguration>();
        var index = config["Ai:SearchIndex"];
        if (!config.GetValue("Ai:SearchEnabled", true) || string.IsNullOrWhiteSpace(index) || !IndexName().IsMatch(index) ||
            !Uri.TryCreate(config["Ai:SearchEndpoint"], UriKind.Absolute, out var endpoint) ||
            endpoint.Scheme != Uri.UriSchemeHttps || !endpoint.Host.EndsWith(".search.windows.net", StringComparison.OrdinalIgnoreCase) ||
            !endpoint.IsDefaultPort || !string.IsNullOrEmpty(endpoint.UserInfo) || endpoint.PathAndQuery != "/" || endpoint.Fragment.Length != 0)
            return new("disabled", 0, []);
        var filter = "active eq true and license_verified eq true and origin eq 'public_standard' " +
            "and customer_id eq null and project_id eq null and reference_type eq " + Quote(kind) +
            " and catalog_version eq " + Quote(DirectCsvNative.Catalog) +
            " and reference_version eq " + Quote(DirectCsvNative.Edition);
        // A word is not necessarily an eligible whole-column recommendation.
        if (exact is { Count: > 0 })
            filter += " and (" + string.Join(" or ", exact.Select(value =>
                "label eq " + Quote(value) + " or aliases/any(a: a eq " + Quote(value) + ")")) + ")";
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
            timeout.CancelAfter(TimeSpan.FromSeconds(8));
            TokenCredential credential = string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WEBSITE_INSTANCE_ID"))
                ? context.RequestServices.GetService<TokenCredential>() ?? LocalCredential : ManagedCredential;
            var token = await credential.GetTokenAsync(Scope, timeout.Token);
            using var request = new HttpRequestMessage(HttpMethod.Post,
                new Uri(endpoint, $"indexes/{index}/docs/search?api-version=2024-07-01"))
            {
                Content = JsonContent.Create(new
                {
                    search = string.IsNullOrWhiteSpace(query) ? "*" : query,
                    filter, skip, top, count = true, queryType = "simple",
                    searchFields = "label,aliases,definition",
                    select = "reference_id,reference_type,label,aliases,definition,catalog_version,reference_version",
                })
            };
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
            var client = context.RequestServices.GetRequiredService<IHttpClientFactory>().CreateClient("maps-search");
            using var response = await client.SendAsync(request, timeout.Token);
            if (response.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized)
                return new("permission_denied", 0, []);
            response.EnsureSuccessStatusCode();
            using var document = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: timeout.Token);
            if (document is null || !document.RootElement.TryGetProperty("value", out var rows) ||
                rows.ValueKind != JsonValueKind.Array || rows.GetArrayLength() > top ||
                !document.RootElement.TryGetProperty("@odata.count", out var count) ||
                !count.TryGetInt64(out var total) || total < 0)
                return new("unavailable", 0, []);
            var values = rows.EnumerateArray().Select(row => row.Clone()).ToArray();
            if (values.Any(row => Text(row, "reference_type") != kind || !CorrectEdition(row) ||
                string.IsNullOrWhiteSpace(Text(row, "reference_id")) || string.IsNullOrWhiteSpace(Text(row, "label"))))
                return new("version_mismatch", 0, []);
            return new("ok", total, values);
        }
        catch (AuthenticationFailedException) { return new("permission_denied", 0, []); }
        catch (Exception ex) when (!context.RequestAborted.IsCancellationRequested &&
            ex is HttpRequestException or OperationCanceledException or JsonException or InvalidOperationException)
        { return new("unavailable", 0, []); }
    }

    internal static string? Text(JsonElement item, string key) => item.ValueKind == JsonValueKind.Object &&
        item.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
    static bool IsExact(PublicSearchCandidate candidate, string? text) => text is not null &&
        (Equal(candidate.LogicalName, text) || DirectCsvNative.FindPublicTerm(candidate.CandidateId[Prefix.Length..])!
            .Aliases.Contains(text, StringComparer.OrdinalIgnoreCase));
    static bool Equal(string? a, string? b) => StringComparer.OrdinalIgnoreCase.Equals(a, b);
    static string Quote(string value) => "'" + value.Replace("'", "''", StringComparison.Ordinal) + "'";
    sealed class SearchFailure(string code) : Exception { internal string Code { get; } = code; }

    [GeneratedRegex(@"^(?<label>[\p{L}\p{N} _·()\-]{2,40}?)\s*(?:컬럼|필드|항목)?\s*(?:추천해줘|제안해줘|추가해줘)$")]
    private static partial Regex Concept();
    [GeneratedRegex(@"[\p{L}\p{N}_]+")]
    private static partial Regex Keyword();
    [GeneratedRegex(@"\A[a-z0-9][a-z0-9-]{1,126}[a-z0-9]\z")]
    private static partial Regex IndexName();
}
