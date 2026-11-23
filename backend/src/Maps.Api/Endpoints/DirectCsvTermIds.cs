// 2026-11-23(월) [타겟 확정 때 후보 ID를 원본 표준용어 ID로 바꿔야 해서] 공개 표준용어 ID 변환 함수 추가
namespace Maps.Api.Endpoints;

internal static partial class DirectCsvNative
{
    const string PublicCandidatePrefix = "public-";
    static readonly Lazy<HashSet<string>> TermIdSet = new(() => CatalogTerms.Value.Select(term => term.Id).ToHashSet(StringComparer.Ordinal));

    /// <summary>공개 표준용어 후보 ID를 원본 용어 ID(term.Id)로 바꾼다. 판본이 다르거나 카탈로그에 없으면 null.</summary>
    internal static string? ResolvePublicTermId(string? candidateId, string? dictionaryVersion)
    {
        if (candidateId is null || dictionaryVersion != Edition || !candidateId.StartsWith(PublicCandidatePrefix, StringComparison.Ordinal))
            return null;
        var id = candidateId[PublicCandidatePrefix.Length..];
        return TermIdSet.Value.Contains(id) ? id : null;
    }
}
