// 2026-11-22(일) [표준화 확정 · 타겟 확정 · DQ 판본 검증이 아직 없어서] 매핑을 바꿀 수 있는지와 현재 판본을 돌려주는 인터페이스 추가 (기본 구현은 항상 막음)
namespace Maps.Api.Integrations;

public record MappingBinding(string ResultVersion, string ResultFingerprint, string TargetVersion, string TargetFingerprint);
public record MappingAuthorityResult(bool Allowed, MappingBinding? Binding, MappingReviewScope? Scope = null);

public interface IMappingAuthority
{
    /// <summary>현재 배치의 표준화 확정, 타겟 전체 확정, DQ 판본을 검증하고 승인이 묶일 현재 판본을 돌려준다.</summary>
    Task<MappingAuthorityResult> CheckAsync(Guid batchId, CancellationToken ct);

    Task<MappingAuthorityResult> CheckAsync(Guid batchId, Guid? fileId, CancellationToken ct) =>
        fileId is null ? CheckAsync(batchId, ct) : Task.FromResult(new MappingAuthorityResult(false, null));
}

public class NotConfiguredMappingAuthority : IMappingAuthority
{
    public Task<MappingAuthorityResult> CheckAsync(Guid batchId, CancellationToken ct) =>
        Task.FromResult(new MappingAuthorityResult(false, null));
}

// 2026-11-22(일) [일괄 승인 대상은 AI 결과에서 서버가 계산해야 해서] 적격 후보를 돌려주는 인터페이스 추가 (기본 구현은 미연결 = null)
public record SureCandidate(string SystemId, string TableId, string ColumnId, string TargetId, string? TargetTableId,
    string MappingType, string ProcessType, string? TransformationRule = null, string? CodeMappingRule = null);

public interface IMappingCandidateSource
{
    /// <summary>needsReview=false이면서 아직 결정하지 않은 후보. AI 결과가 연결되지 않았으면 null.</summary>
    Task<IReadOnlyList<SureCandidate>?> GetSureAsync(Guid batchId, string scope, string? tableId, CancellationToken ct);
}

public class NotConfiguredMappingCandidateSource : IMappingCandidateSource
{
    public Task<IReadOnlyList<SureCandidate>?> GetSureAsync(Guid batchId, string scope, string? tableId, CancellationToken ct) =>
        Task.FromResult<IReadOnlyList<SureCandidate>?>(null);
}
