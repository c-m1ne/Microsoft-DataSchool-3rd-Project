using Maps.Api.Data;
using Maps.Api.Endpoints;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Integrations;

public sealed record TargetSourceReference(string? FileId, string? SchemaRevision);

/// <summary>Resolves Source references from the batch, Bronze physical table and current schema registry.
/// </summary>
public static class TargetSourceBinding
{
    public const string SystemId = "fabric_bronze";
    public const string SystemLabel = "FABRIC_BRONZE";

    internal static bool IsIndependentMapping(TargetDesignSelectionStore.StoredDesign? design) =>
        design is not null && design.Tables.Count == 1 &&
        design.Policy is { Sources: { Length: 2 }, TableSources: null,
            DesignColumnSources: null, Join: null, Mapping: null };

    internal static Stage12SourceBinding? SelectForMapping(TargetDesignSelectionStore.StoredDesign? design, Guid? fileId)
    {
        if (design?.Policy?.Sources is not { } sources ||
            design.Tables.Any(t => t.PrimaryKeyColumnId is null || t.Columns is null)) return null;
        if (sources.Length == 1 && fileId is null) return sources[0];
        if (fileId is null || !IsIndependentMapping(design)) return null;
        return sources.SingleOrDefault(source => source.FileId == fileId.Value.ToString("D"));
    }

    public static async Task<Stage12SourceBinding[]?> ResolveAsync(Guid batchId,
        IReadOnlyList<TargetSourceReference> references, MapsDbContext db, IBronzeReader bronze,
        ISourceSchemaReader schemas, CancellationToken ct)
    {
        if (references.Count is < 1 or > 32 || references.Any(r => r is null ||
            !Guid.TryParseExact(r.FileId, "D", out var id) || id == Guid.Empty ||
            id.ToString("D") != r.FileId || r.SchemaRevision is not { Length: 64 } ||
            !r.SchemaRevision.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f')) ||
            references.Select(r => r.FileId).Distinct(StringComparer.Ordinal).Count() != references.Count)
            return null;
        var files = await db.BatchFiles.AsNoTracking().Where(f => f.BatchId == batchId)
            .Select(f => f.Id).ToListAsync(ct);
        var known = files.Select(id => id.ToString("D")).ToHashSet(StringComparer.Ordinal);
        if (references.Any(r => !known.Contains(r.FileId!))) return null;
        var tables = await bronze.GetTablesAsync(batchId, ct);
        if (tables is null) return null;
        var resolved = new List<Stage12SourceBinding>();
        foreach (var reference in references.OrderBy(r => r.FileId, StringComparer.Ordinal))
        {
            var matches = tables.Where(t => t.FileId == reference.FileId).ToArray();
            if (matches.Length != 1) return null;
            var view = await BronzeSourceEndpoints.CurrentViewAsync(batchId, reference.FileId!, schemas, ct);
            if (view is null || view.State != SourceSchemaEvaluator.Ready ||
                view.Revision != reference.SchemaRevision || view.Columns.Count == 0 ||
                !matches[0].Columns.SequenceEqual(view.Columns.Select(c => c.Name), StringComparer.Ordinal)) return null;
            // The system label is storage provenance, not an invented upstream customer system.
            // Use the actual Bronze table name, not a customer file name or guessed Silver table.
            resolved.Add(new(SystemId, reference.FileId!, reference.FileId!, view.Revision,
                SystemLabel, matches[0].Name));
        }
        return resolved.ToArray();
    }
}
