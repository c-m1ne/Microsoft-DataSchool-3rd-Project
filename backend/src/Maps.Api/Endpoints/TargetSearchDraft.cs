using System.Text.Json;
using Maps.Api.Integrations;

namespace Maps.Api.Endpoints;

internal sealed class TargetSearchDraft
{
    readonly Dictionary<DirectCsvNative.Selection, PublicSearchCandidate> verified = new();

    internal PublicSearchCandidate? Find(DirectCsvNative.Selection selection) => verified.GetValueOrDefault(selection);

    internal static async Task<TargetSearchDraft?> VerifyAsync(HttpContext context, DirectCsvNative.Draft? draft,
        (Guid BatchId, string FileId)? binding)
    {
        if (draft?.Selections is not { Length: >= 1 and <= 64 }) return null;
        var result = new TargetSearchDraft();
        foreach (var selection in draft.Selections)
        {
            if (selection?.CandidateId?.StartsWith(TargetPublicSearch.Prefix, StringComparison.Ordinal) != true) continue;
            if (!selection.ReviewAcknowledged || selection.AiTerm is not null ||
                ReadOwnedPreview(context.RequestServices, context.User, selection.SearchPreviewId) is not { } preview ||
                TargetPublicSearch.Text(preview.Result, "revision") != draft.SourceRevision ||
                DirectCsvAssistant.BoundSource(preview.Result) != binding ||
                preview.Candidate(selection.SourceId, selection.CandidateId) is not { } candidate ||
                selection.Version != candidate.Version ||
                !Matches(candidate, selection.Name, selection.Type, selection.PhysicalDataType, selection.LogicalLabel))
                throw new DirectCsvNative.InvalidPreview("INVALID_DRAFT");
            result.verified.TryAdd(selection, candidate);
        }
        if (!await TargetPublicSearch.RevalidateAsync(context, result.verified.Values))
            throw new DirectCsvNative.InvalidPreview("SEARCH_CANDIDATE_STALE", 409);
        return result;
    }

    internal static DirectCsvPreviewCache.Preview? ReadOwnedPreview(IServiceProvider services,
        System.Security.Claims.ClaimsPrincipal owner, string? previewId)
    {
        if (previewId is not { Length: 64 } || !previewId.All(Uri.IsHexDigit)) return null;
        return services.GetRequiredService<DirectCsvPreviewCache>().TryGet(previewId, out var preview) &&
            preview?.Owner == DirectCsvAssistant.Owner(owner) ? preview : null;
    }

    internal static bool Matches(PublicSearchCandidate candidate, string? name, string? logicalDataType,
        string? physicalType, string? logicalLabel) =>
        candidate.LogicalName == logicalLabel && TargetPublicSearch.Text(candidate.Standard, "physicalName") == name &&
        TargetPublicSearch.Text(candidate.Standard, "sqlType") == physicalType &&
        logicalDataType is not null && TargetDesignSelectionStore.NormalizePhysicalType(logicalDataType, physicalType) == physicalType &&
        physicalType is not null;
}
