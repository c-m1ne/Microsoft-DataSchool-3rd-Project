using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.VisualBasic.FileIO;
using Maps.Api.Integrations;

namespace Maps.Api.Endpoints;

internal static partial class DirectCsvNative
{
    const int MaxFile = 1024 * 1024;
    internal const string Edition = "maps-conversion-2026-11-11";
    internal const string Catalog = "public-standard-2025-11";
    static readonly UTF8Encoding Utf8 = new(false, true);
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    static readonly HashSet<string> Types = ["string", "integer", "decimal", "boolean", "date", "datetime"];
    static readonly Lazy<ILookup<string, Term>> Terms = new(LoadTerms);
    internal sealed record Request(string Csv, string? BusinessContext, string? ReferenceProvider, string? Target, string? TargetFormat, Draft? Draft);
    internal sealed record Draft(string SourceRevision, Selection[] Selections);
    internal sealed record Selection(string? SourceId, string? CandidateId, string Name, string Type,
        string? Version, string? AiTerm = null, bool ReviewAcknowledged = false,
        string? SearchPreviewId = null, string? PhysicalDataType = null, string? LogicalLabel = null);
    // Public reference fields: MOIS common standard terms and domains, 2025-11 edition.
    // https://www.data.go.kr/data/15156379/fileData.do
    // https://www.data.go.kr/data/15156442/fileData.do
    internal sealed record Term(string Id, string Label, string[] Aliases, JsonElement Standard);
    static readonly Lazy<Term[]> CatalogTerms = new(() => Terms.Value.SelectMany(group => group)
        .DistinctBy(term => term.Id).OrderBy(term => term.Label, StringComparer.Ordinal).ThenBy(term => term.Id, StringComparer.Ordinal).ToArray());

    static readonly Lazy<Dictionary<string, Term>> TermsById = new(() =>
        CatalogTerms.Value.ToDictionary(term => term.Id, StringComparer.Ordinal));

    internal static Term? FindPublicTerm(string? id) => id is null ? null : TermsById.Value.GetValueOrDefault(id);

    static readonly Lazy<HashSet<string>> PublicTermNames = new(() => CatalogTerms.Value
        .SelectMany(term => term.Aliases.Append(term.Label).Append(term.Standard.GetProperty("physicalName").GetString()!))
        .Select(MapsDictionaryEndpoints.ComparisonKey).ToHashSet(StringComparer.Ordinal));

    internal static bool HasPublicTermName(string label, string physicalName) =>
        PublicTermNames.Value.Contains(MapsDictionaryEndpoints.ComparisonKey(label)) ||
        PublicTermNames.Value.Contains(MapsDictionaryEndpoints.ComparisonKey(physicalName));

    internal static object BrowseTerms(string query, int page)
    {
        const int pageSize = 20;
        var normalized = Normalize(query);
        var filtered = (normalized.Length == 0 ? CatalogTerms.Value : CatalogTerms.Value.Where(term =>
            Normalize(term.Label).Contains(normalized, StringComparison.OrdinalIgnoreCase) ||
            term.Aliases.Any(alias => Normalize(alias).Contains(normalized, StringComparison.OrdinalIgnoreCase))).ToArray());
        return new { catalog = Catalog, version = Edition, source = "server_snapshot",
            page, pageSize, total = filtered.Length, terms = filtered.Skip((page - 1) * pageSize).Take(pageSize) };
    }

    internal static object? DescribeTerm(string id, string kind)
    {
        var term = CatalogTerms.Value.FirstOrDefault(row => row.Id == id);
        if (term is null) return null;
        var text = kind == "scope"
            ? $"{term.Label}은 공개 스냅샷의 표준용어입니다. 프로젝트 승인과 실제 업무 적합성은 이 항목에서 확인할 수 없습니다."
            : $"{term.Label} · {(term.Aliases.Length == 0 ? "등록된 별칭 없음" : $"별칭 {string.Join(", ", term.Aliases)}")}";
        return new { text, term, version = Edition, modelUsed = false };
    }
    sealed record Inferred(string Id, string Type, string Status, bool Nullable);
    sealed record Candidate(string Id, string Basis, string LogicalName, string Version,
        string[] MatchEvidence, string[] Evidence, object Confidence, JsonElement Standard);
    sealed record Review(string Id, string TableId, string SourceName, string State,
        string? SelectedCandidateId, Candidate[] Candidates);
    sealed record Target(string Id, string Name, string Type, string? SourceId, string? CandidateId, string? Term, bool ExplicitlyUnbound = false, PublicSearchCandidate? SearchCandidate = null);
    sealed record Link(string SourceId, string Evidence, string? TermVersion, string? Transform);
    sealed record Mapped(string Id, string Name, string Type, string Status, Link[] Candidates);
    internal sealed record NativeError(string Code, int Status = 400);
    internal sealed class InvalidPreview(string code, int status = 400) : Exception
    {
        internal NativeError Error { get; } = new(code, status);
    }

    internal static async Task<IResult> RunAsync(HttpContext context)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!context.Request.HasJsonContentType()) return Error("INVALID_CSV", 415);
        if (context.Request.ContentLength > 1_500_000) return Error("INVALID_SIZE", 413);
        if (context.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } max)
            max.MaxRequestBodySize = 1_500_000;
        try
        {
            var request = await context.Request.ReadFromJsonAsync<Request>(context.RequestAborted);
            if (request is null) return Error("INVALID_CSV");
            var verified = await TargetSearchDraft.VerifyAsync(context, request.Draft, null);
            return DirectCsvAssistant.Publish(context, Analyze(request, context.RequestAborted, verified));
        }
        catch (InvalidPreview ex) { return Results.Json(ex.Error, statusCode: ex.Error.Status); }
        catch (JsonException) { return Error("INVALID_CSV"); }
        catch (InvalidDataException) { return Error("REFERENCE_UNAVAILABLE", 503); }
    }

    internal static JsonElement Analyze(Request request, CancellationToken ct, TargetSearchDraft? verified = null)
    {
        if (request.ReferenceProvider is not (null or "local"))
            throw new InvalidPreview("AZURE_SEARCH_DISABLED", 503);
        if (request.BusinessContext is { Length: > 512 } || request.BusinessContext?.Contains('\0') is true)
            throw new InvalidPreview("INVALID_CONTEXT");
        if (request.Target is not null && request.Draft is not null) throw new InvalidPreview("INVALID_TARGET");
        var bytes = Decode(request.Csv, MaxFile, "INVALID_CSV", "INVALID_SIZE");
        var grid = ParseCsv(bytes, 2001, 64, ct);
        if (grid.Count < 2) throw new InvalidPreview("INVALID_CSV");
        var names = grid[0].Select(Normalize).ToArray();
        if (names.Any(name => !ValidHeader(name))) throw new InvalidPreview("INVALID_HEADER");
        if (names.Distinct(StringComparer.OrdinalIgnoreCase).Count() != names.Length)
            throw new InvalidPreview("DUPLICATE_HEADER");
        var rows = grid.Skip(1).ToArray();
        if (rows.Any(row => row.Length != names.Length) || !rows.Any(row => row.Any(cell => !string.IsNullOrWhiteSpace(cell))))
            throw new InvalidPreview("INVALID_CSV");

        var columns = new Inferred[names.Length];
        var review = new Review[names.Length];
        for (var index = 0; index < names.Length; index++)
        {
            ct.ThrowIfCancellationRequested();
            var id = $"column-{index + 1}";
            var values = rows.Select(row => row[index].Trim()).ToArray();
            var kinds = values.Where(value => value.Length != 0).Select(ValueKind).ToHashSet();
            var kind = kinds.Count switch
            {
                0 => "unknown",
                1 => kinds.Single(),
                _ when kinds.SetEquals(["integer", "decimal"]) => "decimal",
                _ => "string"
            };
            var status = kinds.Count == 0 ? "empty" : kinds.Count > 1 && kind == "string" ? "mixed" : "inferred";
            columns[index] = new Inferred(id, kind, status, values.Any(value => value.Length == 0));
            review[index] = ReviewFor(id, "Source CSV", names[index], kind, request.BusinessContext);
        }
        var revision = Convert.ToHexStringLower(SHA256.HashData(bytes));
        return Compose("direct_csv", names, columns, review, rows.Length, revision, request, ct, verified);
    }

    // 2026-11-23(Mon) [Fabric Bronze sources must reuse the same public-term candidate rules as direct CSV] extracted per-column candidate building
    static Review ReviewFor(string id, string tableId, string name, string kind, string? businessContext)
    {
        var score = new { value = (double?)null, status = "not_measured", validated = false };
        var matches = Terms.Value[name].Take(11).ToArray();
        return new Review(id, tableId, name, "held", null, matches.Take(10).Select(term =>
        {
            var evidence = new List<string> { "business_meaning_not_validated", "source_domain_compatibility_not_validated" };
            if (matches.Length > 1) evidence.Add("ambiguous_public_term");
            if (kind is "integer" or "decimal") evidence.Add("numeric_precision_not_verified");
            if (string.IsNullOrWhiteSpace(businessContext)) evidence.Add("business_context_missing");
            return new Candidate("public-" + term.Id, "public", term.Label, Edition,
                ["source_name_alias_match"], [.. evidence], new { publicStandard = score, businessConcept = score }, term.Standard);
        }).ToArray());
    }

    // 2026-11-23(Mon) [Fabric Bronze sources have no CSV rows, only verified schema metadata] added a schema-only entry point that shares candidate, draft and mapping rules
    internal sealed record SchemaColumn(string Name, string Type, string Status, bool Nullable);

    internal static JsonElement AnalyzeSchema(IReadOnlyList<SchemaColumn> source, long? rowCount, string revision,
        string? businessContext, Draft? draft, CancellationToken ct, TargetSearchDraft? verified = null)
    {
        if (businessContext is { Length: > 512 } || businessContext?.Contains('\0') is true)
            throw new InvalidPreview("INVALID_CONTEXT");
        if (source.Count is 0 or > 64 || !SchemaRevision().IsMatch(revision) || rowCount is < 0)
            throw new InvalidPreview("INVALID_SOURCE");
        var names = source.Select(column => Normalize(column.Name)).ToArray();
        if (names.Any(name => !ValidHeader(name))) throw new InvalidPreview("INVALID_HEADER");
        if (names.Distinct(StringComparer.OrdinalIgnoreCase).Count() != names.Length)
            throw new InvalidPreview("DUPLICATE_HEADER");
        var columns = new Inferred[names.Length];
        var review = new Review[names.Length];
        for (var index = 0; index < names.Length; index++)
        {
            ct.ThrowIfCancellationRequested();
            var id = $"column-{index + 1}";
            var column = source[index];
            var inferred = column.Status == "inferred" && Types.Contains(column.Type);
            var kind = inferred ? column.Type : "unknown";
            columns[index] = new Inferred(id, kind, inferred ? "inferred" : column.Status == "inferred" ? "unresolved" : column.Status, column.Nullable);
            review[index] = ReviewFor(id, "Fabric Bronze", names[index], kind, businessContext);
        }
        var request = new Request("", businessContext, "local", null, null, draft);
        return Compose("fabric_bronze", names, columns, review, rowCount, revision, request, ct, verified);
    }

    internal static IResult PublishSchema(HttpContext context, IReadOnlyList<SchemaColumn> source,
        long? rowCount, string revision, string? businessContext, Draft? draft, Func<JsonElement, JsonElement> decorate, CancellationToken ct)
    {
        try { return DirectCsvAssistant.Publish(context, decorate(AnalyzeSchema(source, rowCount, revision, businessContext, draft, ct))); }
        catch (InvalidPreview ex) { return Results.Json(ex.Error, statusCode: ex.Error.Status); }
        catch (InvalidDataException) { return Error("REFERENCE_UNAVAILABLE", 503); }
    }

    // 2026-11-24(Tue) [Bronze analysis results must carry ResultVersion and ResultFingerprint] added PublishSchemaAsync, which registers the final result before publishing it; the analysis itself is unchanged
    internal static async Task<IResult> PublishSchemaAsync(HttpContext context, IReadOnlyList<SchemaColumn> source,
        long? rowCount, string revision, string? businessContext, Draft? draft, Func<JsonElement, JsonElement> decorate,
        Func<JsonElement, Task<IReadOnlyDictionary<string, object?>?>> register, CancellationToken ct,
        (Guid BatchId, string FileId)? binding = null)
    {
        try
        {
            var verified = await TargetSearchDraft.VerifyAsync(context, draft, binding);
            var result = decorate(AnalyzeSchema(source, rowCount, revision, businessContext, draft, ct, verified));
            return DirectCsvAssistant.Publish(context, result, await register(result));
        }
        catch (InvalidPreview ex) { return Results.Json(ex.Error, statusCode: ex.Error.Status); }
        catch (InvalidDataException) { return Error("REFERENCE_UNAVAILABLE", 503); }
    }

    static JsonElement Compose(string mode, string[] names, Inferred[] columns, Review[] review, long? rowCount,
        string revision, Request request, CancellationToken ct, TargetSearchDraft? verified)
    {
        Target[]? targets = request.Draft is not null ? DraftTargets(request.Draft, revision, columns, review, verified)
            : request.Target is not null ? ParseTargets(request.Target, request.TargetFormat, ct) : null;
        var mapped = targets is null ? null : Map(targets, columns, review);
        object? targetDraft = request.Draft is null ? null : new
        {
            columns = targets!.Select(row => new DraftColumn(row.Id, row.SourceId, row.Name, row.Type,
                row.Term, row.CandidateId, row.CandidateId is not null, row.SearchCandidate)),
            confirmed = false
        };
        var linked = mapped?.SelectMany(row => row.Candidates).Select(row => row.SourceId).ToHashSet();
        return JsonSerializer.SerializeToElement(new
        {
            mode, revision, rowCount, azureSearchUsed = false, modelUsed = false,
            referenceProvider = "local", searchedColumns = names, approvalEligible = false, executionAllowed = false,
            inferredColumns = columns, standardization = review, references = new { @public = Edition, project = (string?)null },
            newStandardColumnIds = review.Where(row => row.Candidates.Length == 0).Select(row => row.Id),
            targetDraft, mapping = mapped is null ? null : new { targets = mapped,
                unmappedSourceIds = review.Where(row => !linked!.Contains(row.Id)).Select(row => row.Id) }
        }, Json);
    }

    sealed record DraftColumn(string Id, string? SourceId, string Name, string Type, string? LogicalName,
        string? StandardCandidateId, bool StandardVerified,
        [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
        PublicSearchCandidate? SearchCandidate);

    static Target[] DraftTargets(Draft draft, string revision, Inferred[] columns, Review[] review, TargetSearchDraft? verified)
    {
        if (draft.SourceRevision != revision || draft.Selections is null || draft.Selections.Length is < 1 or > 64)
            throw new InvalidPreview("INVALID_DRAFT");
        var sourceIds = new HashSet<string>();
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        return draft.Selections.Select((item, index) =>
        {
            if (item is null || item.Name is null || !Identifier().IsMatch(item.Name) ||
                !Types.Contains(item.Type) || !names.Add(item.Name) ||
                (item.SourceId is not null && !sourceIds.Add(item.SourceId)))
                throw new InvalidPreview("INVALID_DRAFT");

            if (item.CandidateId?.StartsWith(TargetPublicSearch.Prefix, StringComparison.Ordinal) == true)
            {
                var searchCandidate = verified?.Find(item);
                if (searchCandidate is null || (item.SourceId is not null &&
                    !columns.Any(row => row.Id == item.SourceId && row.Status == "inferred")))
                    throw new InvalidPreview("INVALID_DRAFT");
                var canonicalId = TargetPublicSearch.CanonicalId(searchCandidate.CandidateId);
                return new Target($"target-{index + 1}", item.Name, item.Type, item.SourceId, canonicalId,
                    searchCandidate.LogicalName, item.SourceId is null, searchCandidate);
            }
            if (item.SearchPreviewId is not null) throw new InvalidPreview("INVALID_DRAFT");

            // An explicitly unbound Target is a reviewed schema proposal, not a Source mapping.
            if (item.SourceId is null && item.AiTerm is null)
                throw new InvalidPreview("INVALID_DRAFT");

            if (item.AiTerm is not null)
            {
                var term = item.AiTerm.Trim();
                if (!item.ReviewAcknowledged || item.CandidateId is not null || item.Version is not null ||
                    term.Length is < 2 or > 40 || !term.Any(char.IsLetter) ||
                    term.Any(ch => !(char.IsLetterOrDigit(ch) || ch is ' ' or '-' or '_' or '(' or ')' or '·')))
                    throw new InvalidPreview("INVALID_DRAFT");
                if (item.SourceId is null)
                    return new Target($"target-{index + 1}", item.Name, item.Type, null, null, term, true);
            }

            var pos = Array.FindIndex(columns, row => row.Id == item.SourceId);
            if (pos < 0 || columns[pos].Status != "inferred") throw new InvalidPreview("INVALID_DRAFT");
            if (item.AiTerm is not null)
                return new Target($"target-{index + 1}", item.Name, item.Type, item.SourceId, null, item.AiTerm.Trim());
            if (item.CandidateId is null || item.Version is null || item.ReviewAcknowledged)
                throw new InvalidPreview("INVALID_DRAFT");
            var candidate = review[pos].Candidates.SingleOrDefault(hit => hit.Id == item.CandidateId && hit.Version == item.Version);
            if (candidate is null) throw new InvalidPreview("INVALID_DRAFT");
            return new Target($"target-{index + 1}", item.Name, item.Type, item.SourceId, candidate.Id, candidate.LogicalName);
        }).ToArray();
    }

    static Target[] ParseTargets(string file, string? format, CancellationToken ct)
    {
        try
        {
            var bytes = Decode(file, 64 * 1024, "INVALID_TARGET", "INVALID_TARGET");
            string[][] rows;
            if (format == "csv")
            {
                var csv = ParseCsv(bytes, 65, 3, ct);
                if (csv.Count < 2 || !csv[0].Select(Normalize).SequenceEqual(["column_name", "data_type", "standard_term"]))
                    throw new InvalidPreview("INVALID_TARGET");
                rows = csv.Skip(1).ToArray();
            }
            else if (format == "json")
            {
                using var document = JsonDocument.Parse(bytes);
                if (document.RootElement.ValueKind != JsonValueKind.Array || document.RootElement.GetArrayLength() > 64)
                    throw new InvalidPreview("INVALID_TARGET");
                rows = document.RootElement.EnumerateArray().Select(row => new[] {
                    row.GetProperty("column_name").GetString()!, row.GetProperty("data_type").GetString()!,
                    row.TryGetProperty("standard_term", out var term) ? term.GetString() ?? "" : ""
                }).ToArray();
            }
            else throw new InvalidPreview("INVALID_TARGET");
            if (rows.Length == 0) throw new InvalidPreview("INVALID_TARGET");
            var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            return rows.Select((row, index) =>
            {
                if (row.Length != 3 || row[0] is null || row[1] is null) throw new InvalidPreview("INVALID_TARGET");
                var name = Normalize(row[0]);
                var type = row[1].Trim().ToLowerInvariant();
                var term = Normalize(row[2]);
                if (!ValidHeader(name) || !names.Add(name) || !Types.Contains(type) || term.Length > 128 || term.Any(char.IsControl))
                    throw new InvalidPreview("INVALID_TARGET");
                return new Target($"target-{index + 1}", name, type, null, null, term);
            }).ToArray();
        }
        catch (Exception ex) when (ex is JsonException or InvalidPreview or KeyNotFoundException or InvalidOperationException)
        { throw new InvalidPreview("INVALID_TARGET"); }
    }

    // Reuse the existing dictionary/type rules against persisted Target columns. A new term
    // without a persisted Source association remains a manual review, never an inferred link.
    internal static (JsonElement Response, IReadOnlyList<TargetBinding> Bindings) BuildConfirmedMapping(
        SourceSchemaView source, ConfirmedTarget target, CancellationToken ct)
    {
        var ordered = source.Columns.OrderBy(c => c.Position).ToArray();
        var columns = ordered.Select(c =>
        {
            var inferred = c.Status == "inferred" && Types.Contains(c.InferredType ?? "");
            return new Inferred($"column-{c.Position}", inferred ? c.InferredType! : "unknown",
                inferred ? "inferred" : "unresolved", c.Nullable);
        }).ToArray();
        var review = ordered.Select((c, index) =>
        {
            ct.ThrowIfCancellationRequested();
            return ReviewFor(columns[index].Id, "Fabric Bronze", Normalize(c.Name), columns[index].Type, null);
        }).ToArray();
        var bindings = target.Columns.Select((c, index) =>
            new TargetBinding($"confirmed-{index + 1}", c.TableId, c.ColumnId)).ToArray();
        var targets = target.Columns.Select((c, index) => new Target(bindings[index].TargetId,
            c.Name, c.DataType, null, c.TermId.Length == 0 ? null : PublicCandidatePrefix + c.TermId,
            c.TermId.Length == 0 ? null : c.TermId, c.TermId.Length == 0)).ToArray();
        var mapped = Map(targets, columns, review);
        var linked = mapped.SelectMany(row => row.Candidates).Select(row => row.SourceId).ToHashSet();
        var response = JsonSerializer.SerializeToElement(new
        {
            mode = "confirmed_target_rule_preview", modelUsed = false, approvalEligible = false,
            executionAllowed = false, revision = source.Revision, references = new { @public = Edition },
            mapping = new { targets = mapped, unmappedSourceIds = columns.Where(c => !linked.Contains(c.Id)).Select(c => c.Id) }
        }, Json);
        return (response, bindings);
    }

    static Mapped[] Map(Target[] targets, Inferred[] columns, Review[] review)
    {
        var results = targets.Select(target =>
        {
            if (target.ExplicitlyUnbound)
                return new Mapped(target.Id, target.Name, target.Type, "unmapped", []);
            // A reviewed Target draft keeps its selected Source identity as a pending mapping.
            // This is a candidate, not evidence of dictionary registration or approval.
            if (target.SourceId is not null)
            {
                var source = columns.Single(row => row.Id == target.SourceId);
                var transform = source.Status != "inferred" ? null : source.Type == target.Type ? "identity"
                    : source.Type == "integer" && target.Type == "decimal" ? "integer_to_decimal" : null;
                var evidence = target.CandidateId is null ? "reviewed_source_binding" : "dictionary_term";
                return new Mapped(target.Id, target.Name, target.Type,
                    transform is null ? "type_review" : "candidate",
                    [new Link(source.Id, evidence, target.CandidateId is null ? null : Edition, transform)]);
            }
            var links = new List<Link>();
            var ambiguous = false;
            for (var pos = 0; pos < columns.Length; pos++)
            {
                var col = columns[pos];
                var source = review[pos];
                var matches = source.Candidates.Where(hit => target.CandidateId is not null
                    ? hit.Id == target.CandidateId
                    : target.Term?.Length > 0 && StringComparer.OrdinalIgnoreCase.Equals(Normalize(hit.LogicalName), target.Term)).ToArray();
                if (matches.Length == 0 && (target.Term?.Length > 0 ||
                    !StringComparer.OrdinalIgnoreCase.Equals(target.Name, source.SourceName))) continue;
                ambiguous |= matches.Length > 1 || matches.Any(hit => hit.Evidence.Contains("ambiguous_public_term"));
                var conversion = col.Status != "inferred" ? null : col.Type == target.Type ? "identity"
                    : col.Type == "integer" && target.Type == "decimal" ? "integer_to_decimal" : null;
                links.Add(new Link(col.Id, matches.Length == 0 ? "exact_column_name" : "dictionary_term",
                    matches.FirstOrDefault()?.Version, conversion));
            }
            var status = links.Count == 0 ? "unmapped" : links.Count > 1 || ambiguous ? "ambiguous"
                : links[0].Transform is not null ? "candidate" : "type_review";
            return new Mapped(target.Id, target.Name, target.Type, status, [.. links]);
        }).ToArray();
        var duplicates = results.Where(row => row.Status == "candidate").GroupBy(row => row.Candidates[0].SourceId)
            .Where(group => group.Count() > 1).Select(group => group.Key).ToHashSet();
        return results.Select(row => row.Status == "candidate" && duplicates.Contains(row.Candidates[0].SourceId)
            ? row with { Status = "ambiguous" } : row).ToArray();
    }

    static ILookup<string, Term> LoadTerms()
    {
        using var embedded = typeof(DirectCsvNative).Assembly.GetManifestResourceStream("Maps.PublicTerms.json.gz")
            ?? throw new InvalidDataException("Public dictionary resource is unavailable.");
        using var gzip = new GZipStream(embedded, CompressionMode.Decompress);
        using var document = JsonDocument.Parse(gzip);
        var root = document.RootElement;
        if (root.GetProperty("version").GetString() != Edition || root.GetProperty("catalog").GetString() != Catalog ||
            root.GetProperty("terms").GetArrayLength() != 13159) throw new InvalidDataException("Wrong public dictionary edition.");
        return root.GetProperty("terms").EnumerateArray().SelectMany(row =>
        {
            if (row.GetArrayLength() != 4 || row[3].ValueKind != JsonValueKind.Object ||
                new[] { "physicalName", "domainName", "dataType", "sqlType", "domainReferenceId" }.Any(key =>
                    !row[3].TryGetProperty(key, out var field) || field.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(field.GetString())))
                throw new InvalidDataException("Public standard metadata is incomplete.");
            var term = new Term(row[0].GetString()!, row[1].GetString()!, row[2].EnumerateArray().Select(alias => alias.GetString()!).ToArray(), row[3].Clone());
            return term.Aliases.Select(Normalize).Append(Normalize(term.Label))
                .Where(alias => alias.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).Select(alias => (alias, term));
        }).ToLookup(pair => pair.alias, pair => pair.term, StringComparer.OrdinalIgnoreCase);
    }

    static List<string[]> ParseCsv(byte[] bytes, int rowLimit, int columnLimit, CancellationToken ct)
    {
        string content;
        try { content = Utf8.GetString(bytes); }
        catch (DecoderFallbackException) { throw new InvalidPreview("INVALID_ENCODING"); }
        if (content.StartsWith('\uFEFF')) content = content[1..];
        if (content.Contains('\0')) throw new InvalidPreview("INVALID_CSV");
        using var parser = new TextFieldParser(new StringReader(content)) { HasFieldsEnclosedInQuotes = true, TrimWhiteSpace = false };
        parser.SetDelimiters(",");
        var rows = new List<string[]>();
        var cells = 0;
        try
        {
            while (!parser.EndOfData)
            {
                ct.ThrowIfCancellationRequested();
                var fields = parser.ReadFields();
                if (fields is null) break;
                cells += fields.Length;
                if (rows.Count >= rowLimit || fields.Length > columnLimit || cells > 100_000)
                    throw new InvalidPreview("CSV_LIMIT");
                rows.Add(fields);
            }
        }
        catch (MalformedLineException) { throw new InvalidPreview("INVALID_CSV"); }
        if (rows.Count == 0) throw new InvalidPreview("INVALID_CSV");
        return rows;
    }

    static byte[] Decode(string? input, int size, string formatError, string sizeError)
    {
        if (string.IsNullOrEmpty(input) || input.Length > 4 * ((size + 2) / 3)) throw new InvalidPreview(sizeError, 413);
        try
        {
            var bytes = Convert.FromBase64String(input);
            if (bytes.Length == 0 || bytes.Length > size) throw new InvalidPreview(sizeError, 413);
            return bytes;
        }
        catch (FormatException) { throw new InvalidPreview(formatError); }
    }

    static string Normalize(string value) => value.Trim().Normalize(NormalizationForm.FormKC);
    static bool ValidHeader(string name) => name.Length is > 0 and <= 128 && !name.Any(char.IsControl) &&
        !name.StartsWith("__maps_meta_", StringComparison.OrdinalIgnoreCase);
    static string ValueKind(string value)
    {
        if (bool.TryParse(value, out _)) return "boolean";
        if (Integer().IsMatch(value)) return "integer";
        if (Decimal().IsMatch(value)) return "decimal";
        if (DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _)) return "date";
        if (Timestamp().IsMatch(value) &&
            DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.None, out _)) return "datetime";
        return "string";
    }

    static IResult Error(string code, int status = 400) => Results.Json(new { code }, statusCode: status);
    [GeneratedRegex(@"\A[A-Za-z][A-Za-z0-9_]{0,127}\z")] private static partial Regex Identifier();
    [GeneratedRegex(@"\A[0-9a-f]{64}\z")] private static partial Regex SchemaRevision();
    [GeneratedRegex(@"\A[+-]?(?:0|[1-9][0-9]{0,17})\z")] private static partial Regex Integer();
    [GeneratedRegex(@"\A[+-]?(?:0|[1-9][0-9]{0,17})\.[0-9]{1,18}\z")] private static partial Regex Decimal();
    [GeneratedRegex(@"\A[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:Z|[+-][0-9]{2}:[0-9]{2})?\z")] private static partial Regex Timestamp();
}
