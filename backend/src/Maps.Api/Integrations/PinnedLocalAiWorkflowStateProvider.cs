using System.Text.Json;
using System.Text.Json.Serialization;

namespace Maps.Api.Integrations;

public sealed class PinnedLocalAiWorkflowStateProvider : IAiWorkflowStateProvider
{
    readonly LocalAiPreviewObjectReader reader;
    readonly string key;
    readonly string expectedFingerprint;
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
    };

    public PinnedLocalAiWorkflowStateProvider(string snapshotPath, string expectedFingerprint)
    {
        AiPreviewValidator.Check(Path.IsPathFullyQualified(snapshotPath), "Absolute workflow snapshot path required");
        AiPreviewValidator.Fingerprint(expectedFingerprint);
        var path = Path.GetFullPath(snapshotPath);
        key = Path.GetFileName(path);
        AiPreviewReadLimits.CheckKey(key);
        reader = new LocalAiPreviewObjectReader(Path.GetDirectoryName(path)!);
        this.expectedFingerprint = expectedFingerprint;
    }

    public async Task<AiWorkflowState?> ReadAsync(Guid batchId, Guid companyId, CancellationToken ct)
    {
        var bytes = await reader.ReadAsync(key, ct) ?? throw new AiPreviewInvalidException("Workflow snapshot missing");
        using var document = JsonDocument.Parse(bytes);
        AiPreviewValidator.Check(AiPreviewValidator.Digest(document.RootElement) == expectedFingerprint,
            "Workflow snapshot fingerprint mismatch");
        var state = JsonSerializer.Deserialize<AiWorkflowState>(bytes, Json) ??
            throw new AiPreviewInvalidException("Invalid workflow snapshot");
        return state.BatchId == batchId && state.CompanyId == companyId ? state : null;
    }
}
