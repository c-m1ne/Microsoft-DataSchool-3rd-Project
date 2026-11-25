using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using Maps.Api.Domain;
using Maps.Api.Endpoints;

namespace Maps.Api.Integrations;

public sealed record TargetDesignColumnSelection(string ColumnId, string DataType, string LogicalLabel);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record TargetKeyPolicy(string? Strategy, string? OnDuplicateInBatch)
{
    internal bool IsSupported() => Strategy == "FROM_SOURCE" && OnDuplicateInBatch == "QUARANTINE_ALL";
}

public sealed record TargetKeySelection(string TableId, string? PrimaryKeyColumnId,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] TargetDesignColumnSelection[]? Columns = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] TargetKeyPolicy? KeyPolicy = null);

/// <summary>
/// Captures the key and physical type/label choices already made in the existing Target design.
/// It is not a physical model, a load-order approval, Source proof, or permission to execute.
/// </summary>
public static class TargetDesignSelectionStore
{
    const string Schema = "maps-target-design-selection-1";
    const int MaxBytes = 4 * 1024 * 1024;
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        MaxDepth = 8,
    };

    sealed record Document(string SchemaVersion, string CustomerId, string ProjectId, string TargetVersion,
        string StructureFingerprint, TargetKeySelection[] Tables,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Stage12TargetPolicy? Stage12Policy = null);

    public static string ObjectKey(TargetScope scope, string revision)
    {
        if (!TargetEndpoints.Id(scope.CustomerId) || !TargetEndpoints.Id(scope.ProjectId) || !TargetEndpoints.Id(revision))
            throw new TargetStoreException("Invalid Target design selection scope.");
        return $"customers/{scope.CustomerId}/projects/{scope.ProjectId}/target_design_selection/{revision}.json";
    }

    // Validate the reviewed spelling without substituting a different physical type.
    // Existing uppercase stored documents remain valid; engine compatibility is separate.
    public static string? NormalizePhysicalType(string logical, string? physical)
    {
        if (string.IsNullOrWhiteSpace(physical) || physical.Length > 128 || physical.Any(char.IsControl)) return null;
        var type = physical.Trim().ToUpperInvariant();
        return Stage12PhysicalReviewStore.Compatible(logical, type) ? type : null;
    }

    public static bool ValidLabel(string? label) => !string.IsNullOrWhiteSpace(label) &&
        label.Length <= 256 && label == label.Trim() && !label.Any(char.IsControl);

    static byte[] Encode(TargetScope scope, string revision, string fingerprint,
        IReadOnlyList<(string TableId, string ColumnId, string DataType, string TermId)> columns, IReadOnlyList<TargetKeySelection> tables,
        Stage12TargetPolicy? policy)
    {
        _ = ObjectKey(scope, revision);
        var expected = columns.GroupBy(c => c.TableId).ToArray();
        if (expected.Length == 0 || tables.Count != expected.Length ||
            (policy is null && !tables.Any(t => t is not null && (t.PrimaryKeyColumnId is not null || t.Columns is not null))))
            throw new TargetStoreException("Invalid Target design selection coverage.");
        var canonical = new List<TargetKeySelection>();
        for (var i = 0; i < expected.Length; i++)
        {
            var group = expected[i];
            var selection = tables[i];
            if (selection is null || selection.TableId != group.Key ||
                (selection.PrimaryKeyColumnId is not null &&
                 !group.Any(c => c.ColumnId == selection.PrimaryKeyColumnId)))
                throw new TargetStoreException("Invalid Target primary key selection.");
            if (selection.KeyPolicy is { } keyPolicy &&
                (selection.PrimaryKeyColumnId is null || !keyPolicy.IsSupported()))
                throw new TargetStoreException("Invalid Target key policy.");
            TargetDesignColumnSelection[]? physical = null;
            if (selection.Columns is not null)
            {
                var logical = group.ToArray();
                if (selection.Columns.Length != logical.Length)
                    throw new TargetStoreException("Invalid Target physical design coverage.");
                physical = new TargetDesignColumnSelection[logical.Length];
                for (var j = 0; j < logical.Length; j++)
                {
                    var item = selection.Columns[j];
                    if (item is null || item.ColumnId != logical[j].ColumnId || string.IsNullOrWhiteSpace(item.DataType) ||
                        NormalizePhysicalType(logical[j].DataType, item.DataType) != item.DataType ||
                        !ValidLabel(item.LogicalLabel))
                        throw new TargetStoreException("Invalid Target physical design selection.");
                    physical[j] = item;
                }
            }
            canonical.Add(new(group.Key, selection.PrimaryKeyColumnId, physical, selection.KeyPolicy));
        }
        if (policy is not null && !Stage12TargetPolicyValidator.Valid(policy,
            columns.Select(c => (c.TableId, c.ColumnId, c.TermId)).ToArray(), canonical))
            throw new TargetStoreException("Invalid Stage 12 policy.");
        var bytes = JsonSerializer.SerializeToUtf8Bytes(new Document(Schema, scope.CustomerId, scope.ProjectId,
            revision, fingerprint, canonical.ToArray(), policy), Json);
        if (bytes.Length > MaxBytes) throw new TargetStoreException("Target design selection is too large.");
        return bytes;
    }

    // UUID version 8 distinguishes selection-bound decisions from legacy random version 4 IDs.
    // Guid's default byte layout stores the version nibble in byte 7.
    static Guid Identity(byte[] bytes)
    {
        var id = SHA256.HashData(bytes).AsSpan(0, 16).ToArray();
        id[7] = (byte)((id[7] & 0x0f) | 0x80);
        id[8] = (byte)((id[8] & 0x3f) | 0x80);
        return new Guid(id);
    }

    public static bool IsSelectionDecision(Guid decisionId)
    {
        var id = decisionId.ToByteArray();
        return (id[7] & 0xf0) == 0x80 && (id[8] & 0xc0) == 0x80;
    }

    public static byte[] Encode(TargetSaveRequest request)
    {
        if (request.DesignSelections is null) throw new TargetStoreException("Target design selection is missing.");
        return Encode(request.Scope, request.Revision, request.StructureFingerprint,
            request.Structure.Tables.SelectMany(t => t.Columns.Select(c => (t.TableId, c.ColumnId, c.DataType, c.TermId))).ToArray(),
            request.DesignSelections, request.Stage12Policy);
    }

    // The decision ID is a deterministic binding to the selection bytes and confirmed logical fingerprint.
    // This also allows an identical retry after a partial ADLS write to use the same decision ID.
    public static Guid DecisionId(TargetSaveRequest request) => Identity(Encode(request));

    public static async Task SaveAsync(IJsonObjectStore objects, TargetSaveRequest request, CancellationToken ct)
    {
        var bytes = Encode(request);
        if (Identity(bytes) != request.DecisionId) throw new TargetStoreException("Target design selection decision mismatch.");
        await objects.PutAsync(ObjectKey(request.Scope, request.Revision), bytes, ct);
    }

    /// <summary>Reads only the scope of an active, server-verified confirmation.
    /// Null means a legacy confirmation without a sidecar. Invalid bytes fail closed.
    /// Table order here is only design order, not a reviewed load order.</summary>
    public static async Task<IReadOnlyList<TargetKeySelection>?> ReadAsync(Batch batch, Decision active,
        ConfirmedTarget target, ITargetDocumentReader objects, CancellationToken ct) =>
        (await ReadDesignAsync(batch, active, target, objects, ct))?.Tables;

    public sealed record StoredDesign(IReadOnlyList<TargetKeySelection> Tables, Stage12TargetPolicy? Policy);

    public static async Task<StoredDesign?> ReadDesignAsync(Batch batch, Decision active,
        ConfirmedTarget target, ITargetDocumentReader objects, CancellationToken ct)
    {
        if (active.BatchId != batch.Id || active.RevertedByDecisionId is not null ||
            active.Stage != TargetEndpoints.StageTarget || active.Action != TargetEndpoints.Confirm ||
            active.Target != target.Version || active.Note != target.StructureFingerprint)
            throw new TargetStoreException("Inactive or mismatched Target confirmation.");
        var scope = new TargetScope(batch.CompanyId.ToString("D"), batch.Id.ToString("D"));
        var bytes = await objects.GetAsync(ObjectKey(scope, target.Version), ct);
        if (bytes is null)
        {
            if (IsSelectionDecision(active.Id)) throw new TargetStoreException("Target design selection document is missing.");
            return null;
        }
        if (!IsSelectionDecision(active.Id) || bytes.Length == 0 || bytes.Length > MaxBytes || Identity(bytes) != active.Id)
            throw new TargetStoreException("Target design selection integrity mismatch.");
        Document? doc;
        try { doc = JsonSerializer.Deserialize<Document>(bytes, Json); }
        catch (JsonException) { throw new TargetStoreException("Invalid Target design selection document."); }
        if (doc?.Tables is null) throw new TargetStoreException("Invalid Target design selection document.");
        var expected = Encode(scope, target.Version, target.StructureFingerprint,
            target.Columns.Select(c => (c.TableId, c.ColumnId, c.DataType, c.TermId)).ToArray(), doc.Tables, doc.Stage12Policy);
        if (!expected.AsSpan().SequenceEqual(bytes))
            throw new TargetStoreException("Target design selection scope or content mismatch.");
        return new StoredDesign(doc.Tables, doc.Stage12Policy);
    }
}
