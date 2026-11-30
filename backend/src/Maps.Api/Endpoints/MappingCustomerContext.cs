using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;

namespace Maps.Api.Endpoints;

internal sealed record MappingColumnContext(string? FileId, string? SchemaRevision, string? ColumnName,
    string? CustomerMetadata, string? BusinessDefinition);
internal sealed record MappingContextScope(string FileId, string SchemaRevision, string[] Columns);

/// <summary>Optional untrusted reference notes, bound to verified Source revisions before inference.</summary>
internal static class MappingCustomerContext
{
    private const int MaxBodyBytes = 131072;
    private sealed record Request(MappingColumnContext[]? ColumnContexts);

    internal static async Task<MappingColumnContext[]?> ReadAsync(HttpContext context,
        IReadOnlyCollection<MappingContextScope> scopes, CancellationToken ct)
    {
        var request = context.Request;
        if (request.ContentLength == 0 || (request.ContentLength is null &&
            context.Features.Get<IHttpRequestBodyDetectionFeature>()?.CanHaveBody != true)) return [];
        if (!request.HasJsonContentType() || request.ContentLength > MaxBodyBytes) return null;
        if (context.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } feature)
            feature.MaxRequestBodySize = MaxBodyBytes;
        Request? body;
        try { body = await request.ReadFromJsonAsync<Request>(ct); }
        catch (Exception error) when (error is JsonException or BadHttpRequestException or InvalidOperationException)
        { return null; }
        return Validate(body?.ColumnContexts, scopes);
    }

    internal static MappingColumnContext[]? Validate(MappingColumnContext[]? rows,
        IReadOnlyCollection<MappingContextScope> scopes)
    {
        if (rows is null || rows.Length > 64) return null;
        var seen = new HashSet<(string, string)>();
        foreach (var row in rows)
        {
            if (row is null || row.FileId is not { Length: > 0 and <= 64 } file ||
                row.SchemaRevision is not { Length: > 0 and <= 128 } revision ||
                row.ColumnName is not { Length: > 0 and <= 128 } column || column.Any(char.IsControl) ||
                Invalid(row.CustomerMetadata) || Invalid(row.BusinessDefinition) ||
                (string.IsNullOrWhiteSpace(row.CustomerMetadata) && string.IsNullOrWhiteSpace(row.BusinessDefinition)) ||
                !seen.Add((file, column))) return null;
            if (!scopes.Any(scope => scope.FileId == file && scope.SchemaRevision == revision &&
                scope.Columns.Count(name => name == column) == 1)) return null;
        }
        return rows;
    }

    private static bool Invalid(string? note) => note is not null &&
        (note.Length > 240 || note.Any(char.IsControl) || AgentQuestionPrivacy.ContainsIdentifier(note));

    internal static MappingAiSource Attach(MappingAiSource candidate, string fileId, string columnName,
        IReadOnlyList<MappingColumnContext>? rows)
    {
        var note = rows?.SingleOrDefault(item => item.FileId == fileId && item.ColumnName == columnName);
        return note is null ? candidate : candidate with
        { CustomerMetadata = note.CustomerMetadata, BusinessDefinition = note.BusinessDefinition };
    }
}
