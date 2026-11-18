using System.Text.Json;
using System.Text.Json.Serialization;

namespace Maps.Api.Integrations;

public record AiDesignJournal(Guid BatchId, Guid CompanyId, int Sequence, string? ParentRevision,
    string RequestId, string RequestFingerprint, string SourceSetFingerprint,
    AiTargetDesign[] Targets, string? CompletedTargetSetFingerprint, string Revision = "");
public record AiDesignWriteResult(AiDesignJournal Snapshot, bool Reused);

public interface IAiTargetDesignStore
{
    bool Configured { get; }
    Task<AiDesignJournal?> ReadAsync(Guid batchId, Guid companyId, CancellationToken ct);
    Task<AiDesignWriteResult> AppendAsync(Guid batchId, Guid companyId, string requestId,
        string requestFingerprint, string? expectedRevision,
        Func<AiDesignJournal?, AiDesignJournal> change, CancellationToken ct);
}

public sealed class UnconfiguredAiTargetDesignStore : IAiTargetDesignStore
{
    public bool Configured => false;
    public Task<AiDesignJournal?> ReadAsync(Guid batchId, Guid companyId, CancellationToken ct) =>
        Task.FromResult<AiDesignJournal?>(null);
    public Task<AiDesignWriteResult> AppendAsync(Guid batchId, Guid companyId, string requestId,
        string requestFingerprint, string? expectedRevision, Func<AiDesignJournal?, AiDesignJournal> change,
        CancellationToken ct) => throw new AiDesignNotConfiguredException();
}

public sealed class LocalAiTargetDesignStore : IAiTargetDesignStore
{
    readonly string root;
    readonly LocalAiPreviewObjectReader reader;
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
    };
    public bool Configured => true;

    public LocalAiTargetDesignStore(string root)
    {
        AiPreviewValidator.Check(Path.IsPathFullyQualified(root), "Absolute design root required");
        this.root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));
        reader = new(this.root);
    }

    static string Prefix(Guid batchId, Guid companyId) => $"ai/target-designs/{companyId:N}/{batchId:N}";
    static string Hash(AiDesignJournal snapshot) => AiPreviewValidator.Digest(
        JsonSerializer.SerializeToElement(snapshot with { Revision = "" }, Json));

    string[] Versions(Guid batchId, Guid companyId)
    {
        var folder = Path.Combine(root, Prefix(batchId, companyId).Replace('/', Path.DirectorySeparatorChar));
        if (!Directory.Exists(folder)) return [];
        // Enumerate only this explicitly scoped server directory, never a caller path.
        var files = Directory.GetFiles(folder, "*.json").Order(StringComparer.Ordinal).ToArray();
        AiPreviewValidator.Check(files.Length <= 1024 && files.All(file =>
            System.Text.RegularExpressions.Regex.IsMatch(Path.GetFileName(file), "^[0-9]{10}\\.json$")),
            "Invalid design journal directory");
        return files.Select(file => Prefix(batchId, companyId) + "/" + Path.GetFileName(file)).ToArray();
    }

    async Task<AiDesignJournal> LoadAsync(string key, Guid batchId, Guid companyId, CancellationToken ct)
    {
        var bytes = await reader.ReadAsync(key, ct) ?? throw new AiPreviewInvalidException("Incomplete design journal");
        var result = JsonSerializer.Deserialize<AiDesignJournal>(bytes, Json) ??
            throw new AiPreviewInvalidException("Invalid design journal");
        AiPreviewValidator.Check(result.BatchId == batchId && result.CompanyId == companyId &&
            result.Sequence > 0 && result.Sequence.ToString("D10") + ".json" == Path.GetFileName(key) &&
            Hash(result) == result.Revision, "Design journal scope or revision mismatch");
        return result;
    }

    public async Task<AiDesignJournal?> ReadAsync(Guid batchId, Guid companyId, CancellationToken ct)
    {
        var versions = Versions(batchId, companyId);
        return versions.Length == 0 ? null : await LoadAsync(versions[^1], batchId, companyId, ct);
    }

    public async Task<AiDesignWriteResult> AppendAsync(Guid batchId, Guid companyId, string requestId,
        string requestFingerprint, string? expectedRevision,
        Func<AiDesignJournal?, AiDesignJournal> change, CancellationToken ct)
    {
        AiPreviewValidator.Identifier(requestId);
        AiPreviewValidator.Fingerprint(requestFingerprint);
        var versions = Versions(batchId, companyId);
        AiDesignJournal? previous = null;
        for (var index = versions.Length - 1; index >= 0; index--)
        {
            var item = await LoadAsync(versions[index], batchId, companyId, ct);
            previous ??= item;
            if (item.RequestId == requestId)
            {
                if (item.RequestFingerprint != requestFingerprint) throw new AiDesignConflictException();
                return new(item, true);
            }
        }
        if (previous?.Revision != expectedRevision) throw new AiDesignConflictException();
        var next = change(previous);
        AiPreviewValidator.Check(next.BatchId == batchId && next.CompanyId == companyId &&
            next.Sequence == (previous?.Sequence ?? 0) + 1 && next.Sequence <= 1024 &&
            next.ParentRevision == previous?.Revision && next.RequestId == requestId &&
            next.RequestFingerprint == requestFingerprint, "Invalid design journal transition");
        next = next with { Revision = Hash(next) };
        var key = Prefix(batchId, companyId) + "/" + next.Sequence.ToString("D10") + ".json";
        AiPreviewReadLimits.CheckKey(key);
        var destination = Path.Combine(root, key.Replace('/', Path.DirectorySeparatorChar));
        var folder = Path.GetDirectoryName(destination)!;
        var check = new DirectoryInfo(folder);
        while (check is not null)
        {
            if (check.Exists) AiPreviewValidator.Check((check.Attributes & FileAttributes.ReparsePoint) == 0,
                "Design storage redirection rejected");
            if (check.FullName == root) break;
            check = check.Parent;
        }
        AiPreviewValidator.Check(check is not null, "Design outside configured root");
        Directory.CreateDirectory(folder);
        // Check configured-root descendants before writing; external redirection is unsupported.
        var current = new DirectoryInfo(folder);
        while (true)
        {
            AiPreviewValidator.Check((current.Attributes & FileAttributes.ReparsePoint) == 0,
                "Design storage redirection rejected");
            if (current.FullName == root) break;
            current = current.Parent ?? throw new AiPreviewInvalidException("Design outside configured root");
        }
        var temporary = Path.Combine(folder, ".pending-" + Guid.NewGuid().ToString("N"));
        try
        {
            var bytes = JsonSerializer.SerializeToUtf8Bytes(next, Json);
            AiPreviewValidator.Check(bytes.Length <= AiPreviewReadLimits.MaxBytes, "Oversized design journal");
            await using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write,
                FileShare.None, 16384, FileOptions.Asynchronous | FileOptions.WriteThrough))
            {
                await stream.WriteAsync(bytes, ct);
                await stream.FlushAsync(ct);
            }
            try { File.Move(temporary, destination, overwrite: false); }
            catch (IOException) when (File.Exists(destination)) { throw new AiDesignConflictException(); }
            return new(next, false);
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }
}

public sealed class AiDesignConflictException : Exception;
public sealed class AiDesignNotConfiguredException : Exception;
