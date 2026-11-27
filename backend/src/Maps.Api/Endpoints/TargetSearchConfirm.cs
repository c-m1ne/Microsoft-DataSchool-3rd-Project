using System.Security.Claims;
using System.Text.Json;
using Maps.Api.Integrations;

namespace Maps.Api.Endpoints;

public static partial class TargetEndpoints
{
    static async Task<(TargetConfirmBody Body, IResult? Failure)> VerifySearchSelectionsAsync(Guid batchId,
        TargetConfirmBody body, Stage12TargetPolicy? policy, IServiceProvider services, ClaimsPrincipal user,
        HttpContext context)
    {
        var failure = Conflict("SEARCH_CANDIDATE_STALE", "공공표준 후보의 판본이나 미리보기가 달라졌어요. 다시 추천받고 검토해 주세요.");
        if (body.Tables is not { Count: > 0 and <= 64 }) return (body, Bad("타겟 테이블을 확인해 주세요."));
        var verifiedTables = new List<TargetTableBody>();
        var expected = new HashSet<PublicSearchCandidate>();
        foreach (var table in body.Tables)
        {
            if (table?.Columns is not { Count: > 0 and <= 512 }) return (body, Bad("타겟 컬럼을 확인해 주세요."));
            var columns = new List<TargetColumnBody>();
            foreach (var column in table.Columns)
            {
                if (column is null) return (body, Bad("타겟 컬럼을 확인해 주세요."));
                if (column.CandidateId?.StartsWith(TargetPublicSearch.Prefix, StringComparison.Ordinal) != true)
                {
                    if (column.SearchPreviewId is not null) return (body, failure);
                    columns.Add(column);
                    continue;
                }
                var preview = TargetSearchDraft.ReadOwnedPreview(services, user, column.SearchPreviewId);
                if (preview is null || !preview.Result.TryGetProperty("targetDraft", out var draft) ||
                    draft.ValueKind != JsonValueKind.Object || !column.Reviewed || column.IsNew)
                    return (body, failure);

                if (DirectCsvAssistant.BoundSource(preview.Result) is { } bound &&
                    (bound.BatchId != batchId ||
                     policy?.Sources?.Any(source => source.FileId == bound.FileId &&
                         source.SchemaRevision == TargetPublicSearch.Text(preview.Result, "revision")) != true ||
                     policy.TableSources?.Any(source => source.TargetTableId == table.TableId && source.FileId == bound.FileId) != true))
                    return (body, failure);

                var saved = draft.GetProperty("columns").EnumerateArray()
                    .FirstOrDefault(row => TargetPublicSearch.Text(row, "id") == column.ColumnId);
                if (saved.ValueKind != JsonValueKind.Object || !saved.TryGetProperty("searchCandidate", out var savedSearch) ||
                    TargetPublicSearch.Text(savedSearch, "candidateId") != column.CandidateId ||
                    preview.Candidate(TargetPublicSearch.Text(saved, "sourceId"), column.CandidateId) is not { } candidate ||
                    column.DictionaryVersion != candidate.Version ||
                    !TargetSearchDraft.Matches(candidate, column.Name, column.DataType, column.PhysicalDataType, column.LogicalLabel))
                    return (body, failure);
                expected.Add(candidate);
                columns.Add(column with { CandidateId = TargetPublicSearch.CanonicalId(candidate.CandidateId), SearchPreviewId = null });
            }
            verifiedTables.Add(table with { Columns = columns });
        }
        if (!await TargetPublicSearch.RevalidateAsync(context, expected)) return (body, failure);
        return (body with { Tables = verifiedTables }, null);
    }
}
