using System.Data;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Maps.Api.Endpoints;

public static class MapsDictionaryEndpoints
{
    internal const string Stage = "맵스사전";
    internal const string Register = "신규 표준 적재";
    internal const string RecordAddition = "타겟 신규 표준 후보 기록";
    const int PageSize = 20;
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    internal sealed record Entry(string Kind, string Label, string PhysicalName, string DataType,
        string TargetRevision, string TableId, string ColumnId);
    public sealed record Candidate(string ColumnId, string Label, string PhysicalName, string DataType, string Origin);
    sealed record Addition(string TableId, string ColumnId, string Origin);
    public sealed record Selection(string ColumnId, string Kind);
    public sealed record Registration(string Revision, string TableId, Selection[] Selections);
    public sealed record MatchQuery(string[] Queries);
    sealed record RegistrationReceipt(string ColumnId, string Label, string Status, string? SearchStatus = null);
    internal sealed record Row(string Id, string Label, string[] Aliases, string Kind, string Source,
        string? Definition, string? PhysicalName, string? DataType, Guid? CompanyId, string? CompanyName,
        string? Revision, DateTime? RegisteredAt);
    sealed record CompanyOption(Guid Id, string Name);
    sealed record Stored(Guid Id, Guid CompanyId, string CompanyName, DateTime At, Entry Entry);

    public static void MapMapsDictionary(this WebApplication app)
    {
        var entra = !string.IsNullOrWhiteSpace(app.Configuration["Entra:TenantId"]) &&
            !string.IsNullOrWhiteSpace(app.Configuration["Entra:ClientId"]);
        var local = app.Environment.IsDevelopment() &&
            string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WEBSITE_INSTANCE_ID")) &&
            app.Configuration.GetValue<bool>("DirectSourceCsv:AllowDevelopmentAuth");
        if (!entra && !local) return;
        // All cross-company catalog reads are restricted to IT roles.
        var group = app.MapGroup("/api/ai/maps-dictionary").RequireAuthorization(Policies.AdminOrViewer);
        group.MapGet("", BrowseAsync);
        group.MapPost("matches", MatchAsync).RequireAuthorization(Policies.AdminOnly);
        group.MapPost("sync-search", SyncSearchAsync).RequireAuthorization(Policies.AdminOnly);
        var registration = app.MapGroup("/api/batches/{batchId:guid}/maps-dictionary").RequireAuthorization(Policies.AdminOnly);
        registration.MapGet("candidates", CandidatesAsync);
        registration.MapPost("register", RegisterAsync);
    }

    static IResult Error(int status, string code) => Results.Json(new { code }, statusCode: status);
    internal static bool Kind(string? value) => value is "standard_word" or "standard_term";
    internal static bool ValidOrigin(string? value) => value is "manual" or "ai_new";

    // Persist UI review provenance in the same SQL transaction as the confirmation.
    // Keep the established target structure, sidecar and Fabric delivery contracts unchanged.
    internal static string? AdditionNote(TargetConfirmBody body)
    {
        var additions = body.Tables!.SelectMany(table => table.Columns!
            .Where(column => ValidOrigin(column.DictionaryAdditionOrigin))
            .Select(column => new Addition(table.TableId!, column.ColumnId!, column.DictionaryAdditionOrigin!))).ToArray();
        return additions.Length == 0 ? null : JsonSerializer.Serialize(additions, Json);
    }

    static IQueryable<Decision> AdditionRecords(MapsDbContext db, Guid batchId, Guid decisionId)
    {
        var key = decisionId.ToString("D");
        return db.Decisions.AsNoTracking().Where(row => row.BatchId == batchId && row.Stage == Stage &&
            row.Action == RecordAddition && row.Target == key);
    }

    internal static async Task<bool> SameAdditionAsync(MapsDbContext db, Guid batchId, Guid decisionId,
        string? expected, CancellationToken ct)
    {
        var notes = await AdditionRecords(db, batchId, decisionId).Select(row => row.Note).Take(2).ToListAsync(ct);
        return expected is null ? notes.Count == 0 : notes.Count == 1 && notes[0] == expected;
    }

    static async Task<Dictionary<(string TableId, string ColumnId), string>> ReadAdditionsAsync(
        MapsDbContext db, Guid batchId, Guid decisionId, CancellationToken ct)
    {
        var notes = await AdditionRecords(db, batchId, decisionId).Where(row => row.RevertedByDecisionId == null)
            .Select(row => row.Note).Take(2).ToListAsync(ct);
        if (notes.Count == 0) return [];
        if (notes.Count != 1 || notes[0] is null) throw new InvalidOperationException("Invalid dictionary addition record.");
        var additions = JsonSerializer.Deserialize<Addition[]>(notes[0]!, Json);
        if (additions is null || additions.Any(row => row is null || !TargetEndpoints.Id(row.TableId) ||
            !TargetEndpoints.Id(row.ColumnId) || !ValidOrigin(row.Origin)) ||
            additions.DistinctBy(row => (row.TableId, row.ColumnId)).Count() != additions.Length)
            throw new InvalidOperationException("Invalid dictionary addition provenance.");
        return additions.ToDictionary(row => (row.TableId, row.ColumnId), row => row.Origin);
    }
    internal static string Normalize(string value) => value.Trim().Normalize(NormalizationForm.FormKC).ToUpperInvariant();
    internal static string ComparisonKey(string value) => string.Concat(Normalize(value).Where(ch => !char.IsWhiteSpace(ch)));
    internal static bool ValidName(string? value) => value is { Length: >= 2 and <= 120 } &&
        value == value.Trim() && value.Any(char.IsLetter) &&
        value.All(ch => char.IsLetterOrDigit(ch) || ch is ' ' or '_' or '-' or '(' or ')' or '·');
    internal static bool ValidPhysical(string? value) => value is { Length: > 0 and <= 128 } &&
        Regex.IsMatch(value, @"\A[A-Za-z_][A-Za-z0-9_]*\z", RegexOptions.CultureInvariant);
    internal static bool Matches(Entry entry, string query) =>
        ComparisonKey(entry.Label) == ComparisonKey(query) || ComparisonKey(entry.PhysicalName) == ComparisonKey(query);
    internal static bool Conflicts(Entry left, Entry right) =>
        SharesName(left.Label, left.PhysicalName, right.Label, right.PhysicalName);
    static bool SharesName(string leftLabel, string leftPhysical, string rightLabel, string rightPhysical) =>
        new[] { ComparisonKey(leftLabel), ComparisonKey(leftPhysical) }
            .Intersect(new[] { ComparisonKey(rightLabel), ComparisonKey(rightPhysical) }, StringComparer.Ordinal).Any();
    internal static bool Same(Entry left, Entry right) => left.Kind == right.Kind &&
        ComparisonKey(left.Label) == ComparisonKey(right.Label) && ComparisonKey(left.PhysicalName) == ComparisonKey(right.PhysicalName) &&
        StringComparer.OrdinalIgnoreCase.Equals(left.DataType, right.DataType);

    static Entry? Parse(string? note)
    {
        if (note is null) return null;
        try
        {
            var entry = JsonSerializer.Deserialize<Entry>(note, Json);
            return entry is not null && Kind(entry.Kind) && ValidName(entry.Label) && ValidPhysical(entry.PhysicalName) &&
                !string.IsNullOrWhiteSpace(entry.DataType) ? entry : null;
        }
        catch (JsonException) { return null; }
    }

    static async Task<List<Stored>> ReadAsync(MapsDbContext db, Guid? companyId, CancellationToken ct)
    {
        var records = await (from d in db.Decisions.AsNoTracking()
            join b in db.Batches.AsNoTracking() on d.BatchId equals b.Id
            join c in db.Companies.AsNoTracking() on b.CompanyId equals c.Id
            where d.Stage == Stage && d.Action == Register && d.RevertedByDecisionId == null &&
                (companyId == null || c.Id == companyId)
            select new { d.Id, CompanyId = c.Id, c.Name, d.At, d.Note }).ToListAsync(ct);
        return records.Select(record => (Record: record, Entry: Parse(record.Note)))
            .Where(item => item.Entry is not null)
            .Select(item => new Stored(item.Record.Id, item.Record.CompanyId, item.Record.Name, item.Record.At, item.Entry!))
            .ToList();
    }

    static Row ProjectRow(Stored record) => new(record.Id.ToString("D"), record.Entry.Label,
        [record.Entry.PhysicalName], record.Entry.Kind, "project_standard", null, record.Entry.PhysicalName,
        record.Entry.DataType, record.CompanyId, record.CompanyName, record.Entry.TargetRevision, record.At);

    static Row PublicRow(JsonElement row, string kind)
    {
        var aliases = row.TryGetProperty("aliases", out var values) && values.ValueKind == JsonValueKind.Array
            ? values.EnumerateArray().Where(value => value.ValueKind == JsonValueKind.String)
                .Select(value => value.GetString()!).ToArray() : [];
        var id = TargetPublicSearch.Text(row, "reference_id")!;
        var term = kind == "standard_term" ? DirectCsvNative.FindPublicTerm(id) : null;
        return new("public-" + id, TargetPublicSearch.Text(row, "label")!, aliases, kind, "public_standard",
            TargetPublicSearch.Text(row, "definition"), term is null ? null : TargetPublicSearch.Text(term.Standard, "physicalName"),
            term is null ? null : TargetPublicSearch.Text(term.Standard, "sqlType"), null, null, null, null);
    }

    static async Task<IResult> BrowseAsync(HttpContext context, MapsDbContext db, string? category,
        string? query, int? page, Guid? companyId, CancellationToken ct)
    {
        context.Response.Headers.CacheControl = "no-store";
        var text = query?.Trim() ?? "";
        if ((category != "project" && !Kind(category) && !ReferenceCatalogBrowse.IsCategory(category)) || text.Length > 120 ||
            text.Any(char.IsControl) || page is < 1 or > 5000)
            return Error(400, "INVALID_DICTIONARY_QUERY");
        var number = page ?? 1;
        if (ReferenceCatalogBrowse.IsCategory(category))
        {
            if (companyId is not null) return Error(400, "INVALID_COMPANY");
            return await ReferenceCatalogBrowse.ReadAsync(context, category!, text, number, ct);
        }
        var companies = await db.Companies.AsNoTracking().OrderBy(c => c.Name)
            .Select(c => new CompanyOption(c.Id, c.Name)).ToListAsync(ct);
        if (companyId is not null && !companies.Any(c => c.Id == companyId))
            return Error(400, "INVALID_COMPANY");
        var normalized = Normalize(text);
        var records = (await ReadAsync(db, companyId, ct))
            .Where(row => (category == "project" || row.Entry.Kind == category) &&
                (normalized.Length == 0 || Normalize(row.Entry.Label).Contains(normalized, StringComparison.Ordinal) ||
                 Normalize(row.Entry.PhysicalName).Contains(normalized, StringComparison.Ordinal) ||
                 Normalize(row.CompanyName).Contains(normalized, StringComparison.Ordinal)))
            .OrderBy(row => row.CompanyName, StringComparer.Ordinal)
            .ThenBy(row => row.Entry.Label, StringComparer.Ordinal).ThenBy(row => row.Id).ToArray();
        var offset = (number - 1) * PageSize;
        var rows = records.Skip(offset).Take(PageSize).Select(ProjectRow).ToList();
        long publicTotal = 0;
        var publicStatus = "not_requested";
        if (category != "project" && companyId is null)
        {
            // Fetch the public page even when project rows fill this page, to report its real count.
            var publicSkip = Math.Max(0, offset - records.Length);
            var remaining = PageSize - rows.Count;
            var publicPage = await TargetPublicSearch.BrowseCatalogAsync(context, category!, text, publicSkip, Math.Max(1, remaining));
            publicStatus = publicPage.Status;
            if (publicStatus == "ok")
            {
                publicTotal = publicPage.Total;
                rows.AddRange(publicPage.Rows.Take(remaining).Select(row => PublicRow(row, category!)));
            }
        }
        return Results.Ok(new { source = "maps_dictionary", catalog = "MAPS", version = DirectCsvNative.Edition,
            page = number, pageSize = PageSize, total = records.LongLength + publicTotal,
            projectTotal = records.LongLength, publicTotal, publicStatus, terms = rows, companies });
    }

    static async Task<IResult> MatchAsync(HttpContext context, MapsDbContext db, MatchQuery request, CancellationToken ct)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (request.Queries is not { Length: > 0 and <= 64 } ||
            request.Queries.Any(q => q is null || q.Length is < 1 or > 120 || q.Any(char.IsControl)))
            return Error(400, "INVALID_DICTIONARY_QUERY");
        var queries = request.Queries.Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        var records = await ReadAsync(db, null, ct);
        var lookup = await ProjectDictionarySearch.LookupAsync(context, queries);
        return Results.Ok(queries.Select(query =>
        {
            // SQL remains authoritative for active registrations and exact matches.
            var matches = records.Where(row => Matches(row.Entry, query)).ToArray();
            var indexed = matches.Where(row => lookup.ReferenceIds.Contains(row.Id.ToString("D"))).ToArray();
            return new
            {
                query, searchStatus = lookup.Status != "ok" ? lookup.Status : indexed.Length != matches.Length ? "pending" : "ok",
                terms = matches.OrderByDescending(row => lookup.ReferenceIds.Contains(row.Id.ToString("D")))
                    .ThenBy(row => row.CompanyName, StringComparer.Ordinal).ThenBy(row => row.Entry.Label, StringComparer.Ordinal)
                    .ThenBy(row => row.Id).Take(8).Select(ProjectRow).ToArray()
            };
        }).ToArray());
    }

    static async Task<IResult> SyncSearchAsync(HttpContext context, MapsDbContext db, CancellationToken ct)
    {
        context.Response.Headers.CacheControl = "no-store";
        var rows = (await ReadAsync(db, null, ct)).Select(ProjectRow).ToArray();
        var result = await ProjectDictionarySearch.SyncAsync(context, rows);
        return Results.Ok(new { status = result.Status, total = result.Total, indexed = result.IndexedIds.Count });
    }

    static async Task<(Batch? Batch, Candidate[]? Candidates)> ReadCandidatesAsync(Guid batchId,
        string revision, string tableId, MapsDbContext db, ITargetDocumentReader targets, CancellationToken ct)
    {
        if (!TargetEndpoints.Id(revision) || !TargetEndpoints.Id(tableId)) return (null, null);
        var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId && b.RejectedAt == null, ct);
        if (batch is null) return (null, null);
        var confirmations = await db.Decisions.AsNoTracking().Where(d => d.BatchId == batchId &&
            d.Stage == TargetEndpoints.StageTarget && d.Action == TargetEndpoints.Confirm &&
            d.Target == revision && d.RevertedByDecisionId == null).Take(2).ToListAsync(ct);
        if (confirmations.Count != 1) return (batch, null);
        var decision = confirmations[0];
        var target = await ConfirmedTargetReader.ReadAsync(batch, decision, targets, ct);
        if (target?.Structure is not { } structure || structure.Version != revision) return (batch, null);
        var table = structure.Tables.SingleOrDefault(t => t.TableId == tableId);
        if (table is null) return (batch, null);
        // A missing term_id is not evidence that a row was added by the user or an autonomous model.
        var additions = await ReadAdditionsAsync(db, batchId, decision.Id, ct);
        if (!additions.Keys.Any(key => key.TableId == tableId)) return (batch, []);
        var design = await TargetDesignSelectionStore.ReadDesignAsync(batch, decision, target, targets, ct);
        var physical = design?.Tables.SingleOrDefault(t => t.TableId == tableId)?.Columns;
        if (physical is null) return (batch, null);
        var result = table.Columns.Where(c => string.IsNullOrEmpty(c.TermId) &&
            additions.ContainsKey((tableId, c.ColumnId))).Select(c =>
        {
            var reviewed = physical.SingleOrDefault(p => p.ColumnId == c.ColumnId);
            return reviewed is null || !ValidName(reviewed.LogicalLabel) || !ValidPhysical(c.Name) ||
                TargetDesignSelectionStore.NormalizePhysicalType(c.DataType, reviewed.DataType) is null ? null :
                new Candidate(c.ColumnId, reviewed.LogicalLabel, c.Name, reviewed.DataType, additions[(tableId, c.ColumnId)]);
        }).OfType<Candidate>().ToArray();
        return (batch, result);
    }

    // Check both visible public categories. Never interpret failed or truncated Search as an empty dictionary.
    static async Task<HashSet<string>?> PublicNamesAsync(HttpContext context, IEnumerable<Candidate> candidates)
    {
        var names = new HashSet<string>(StringComparer.Ordinal);
        foreach (var chunk in candidates.Where(candidate => !DirectCsvNative.HasPublicTermName(candidate.Label, candidate.PhysicalName)).Chunk(16))
        {
            var exact = chunk.SelectMany(candidate => new[] { candidate.Label, Normalize(candidate.Label),
                ComparisonKey(candidate.Label), candidate.PhysicalName, Normalize(candidate.PhysicalName) })
                .Distinct(StringComparer.Ordinal).ToArray();
            foreach (var kind in new[] { "standard_term", "standard_word" })
            {
                var check = await TargetPublicSearch.BrowseCatalogAsync(context, kind, "", 0, 100, exact);
                if (check.Status != "ok" || check.Total != check.Rows.LongLength) return null;
                foreach (var row in check.Rows)
                {
                    names.Add(ComparisonKey(TargetPublicSearch.Text(row, "label")!));
                    if (row.TryGetProperty("aliases", out var aliases) && aliases.ValueKind == JsonValueKind.Array)
                        foreach (var alias in aliases.EnumerateArray().Where(value => value.ValueKind == JsonValueKind.String))
                            names.Add(ComparisonKey(alias.GetString()!));
                }
            }
        }
        return names;
    }

    static bool InPublic(HashSet<string> names, string label, string physicalName) =>
        DirectCsvNative.HasPublicTermName(label, physicalName) ||
        names.Contains(ComparisonKey(label)) || names.Contains(ComparisonKey(physicalName));

    static async Task<IResult> CandidatesAsync(Guid batchId, string revision, string tableId,
        HttpContext context, MapsDbContext db, ITargetDocumentReader targets, CancellationToken ct)
    {
        context.Response.Headers.CacheControl = "no-store";
        try
        {
            var (batch, candidates) = await ReadCandidatesAsync(batchId, revision, tableId, db, targets, ct);
            if (batch is null) return Error(404, "TARGET_NOT_FOUND");
            if (candidates is null) return Error(409, "TARGET_DICTIONARY_METADATA_UNAVAILABLE");
            var existing = (await ReadAsync(db, null, ct)).Select(row => row.Entry).ToArray();
            var remaining = candidates.Where(candidate => !existing.Any(entry =>
                SharesName(entry.Label, entry.PhysicalName, candidate.Label, candidate.PhysicalName))).ToArray();
            var publicNames = await PublicNamesAsync(context, remaining);
            if (publicNames is null) return Error(503, "PUBLIC_DICTIONARY_CHECK_UNAVAILABLE");
            return Results.Ok(remaining.Where(candidate => !InPublic(publicNames, candidate.Label, candidate.PhysicalName)).ToArray());
        }
        catch (Exception ex) when (ex is TargetStoreException or ResultStoreException or InvalidOperationException or JsonException)
        { return Error(503, "TARGET_DICTIONARY_METADATA_UNAVAILABLE"); }
    }

    static async Task<IResult> RegisterAsync(Guid batchId, Registration request, HttpContext context,
        MapsDbContext db, ITargetDocumentReader targets, CancellationToken ct)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (request.Selections is not { Length: > 0 and <= 64 } ||
            request.Selections.Any(s => s is null || !Kind(s.Kind) || !TargetEndpoints.Id(s.ColumnId)) ||
            request.Selections.DistinctBy(s => s.ColumnId).Count() != request.Selections.Length)
            return Error(400, "INVALID_DICTIONARY_SELECTION");
        try
        {
            List<Entry>? committedEntries = null;
            List<RegistrationReceipt>? committedReceipts = null;
            var response = await db.Database.CreateExecutionStrategy().ExecuteAsync<IResult>(async () =>
            {
                committedEntries = null;
                committedReceipts = null;
                db.ChangeTracker.Clear();
                await using var transaction = db.Database.IsRelational()
                    ? await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct) : null;
                var (batch, candidates) = await ReadCandidatesAsync(batchId, request.Revision, request.TableId, db, targets, ct);
                if (batch is null) return Error(404, "TARGET_NOT_FOUND");
                if (candidates is null) return Error(409, "TARGET_DICTIONARY_METADATA_UNAVAILABLE");
                var entries = new List<Entry>();
                foreach (var selection in request.Selections)
                {
                    var candidate = candidates.SingleOrDefault(c => c.ColumnId == selection.ColumnId);
                    if (candidate is null) return Error(409, "TARGET_DICTIONARY_SELECTION_CHANGED");
                    entries.Add(new(selection.Kind, candidate.Label, candidate.PhysicalName, candidate.DataType,
                        request.Revision, request.TableId, candidate.ColumnId));
                }
                var previous = (await ReadAsync(db, null, ct)).Select(row => row.Entry).ToList();
                var publicNames = await PublicNamesAsync(context, entries.Where(entry => !previous.Any(row => Conflicts(row, entry)))
                    .Select(entry => new Candidate(entry.ColumnId, entry.Label, entry.PhysicalName, entry.DataType, "")));
                if (publicNames is null) return Error(503, "PUBLIC_DICTIONARY_CHECK_UNAVAILABLE");
                var results = new List<RegistrationReceipt>();
                foreach (var entry in entries)
                {
                    if (previous.Any(row => Same(row, entry)))
                    { results.Add(new(entry.ColumnId, entry.Label, "existing_project")); continue; }
                    if (previous.Any(row => Conflicts(row, entry)))
                    { results.Add(new(entry.ColumnId, entry.Label, "conflict")); continue; }
                    if (InPublic(publicNames, entry.Label, entry.PhysicalName))
                    { results.Add(new(entry.ColumnId, entry.Label, "existing_public")); continue; }
                    db.Decisions.Add(new Decision
                    {
                        BatchId = batchId, Stage = Stage, Action = Register,
                        Target = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(
                            entry.Kind + ":" + Normalize(entry.Label) + ":" + Normalize(entry.PhysicalName)))),
                        Actor = context.User.Identity?.Name ?? "", Note = JsonSerializer.Serialize(entry, Json),
                    });
                    previous.Add(entry);
                    results.Add(new(entry.ColumnId, entry.Label, "registered"));
                }
                await db.SaveChangesAsync(ct);
                if (transaction is not null) await transaction.CommitAsync(ct);
                committedEntries = entries;
                committedReceipts = results;
                return Results.Ok(results);
            });
            if (committedEntries is null || committedReceipts is null) return response;
            // Search writes are outside the SQL transaction and its retry strategy.
            var selected = committedEntries.Where(entry => committedReceipts.Any(receipt =>
                receipt.ColumnId == entry.ColumnId && (receipt.Status is "registered" or "existing_project"))).ToArray();
            if (selected.Length == 0) return response;
            try
            {
                var records = (await ReadAsync(db, null, ct)).Where(row => selected.Any(entry => Same(row.Entry, entry))).ToArray();
                var sync = await ProjectDictionarySearch.SyncAsync(context, records.Select(ProjectRow).ToArray());
                return Results.Ok(committedReceipts.Select(receipt =>
                {
                    if (receipt.Status is not ("registered" or "existing_project")) return receipt;
                    var entry = selected.Single(value => value.ColumnId == receipt.ColumnId);
                    var matching = records.Where(row => Same(row.Entry, entry)).ToArray();
                    var status = matching.Length == 1 ? sync.For(matching[0].Id.ToString("D")) : "pending";
                    return receipt with { SearchStatus = status };
                }).ToArray());
            }
            catch (Exception ex) when (!ct.IsCancellationRequested && ex is InvalidOperationException or System.Data.Common.DbException)
            {
                return Results.Ok(committedReceipts.Select(receipt => receipt.Status is "registered" or "existing_project"
                    ? receipt with { SearchStatus = "pending" } : receipt).ToArray());
            }
        }
        catch (Exception ex) when (ex is TargetStoreException or ResultStoreException or InvalidOperationException or JsonException)
        { return Error(503, "TARGET_DICTIONARY_METADATA_UNAVAILABLE"); }
    }
}
