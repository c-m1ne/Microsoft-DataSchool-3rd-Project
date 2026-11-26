// 2026-11-26(목) [골드 파이프라인의 mapping_run_id 출처를 데이터 팀이 아직 확정하지 않아서] 값을 정하는 자리만 인터페이스로 두고 빈 구현 추가
using Maps.Api.Domain;

namespace Maps.Api.Integrations;

public interface IGoldMappingRunResolver
{
    /// <summary>골드 적재에 넘길 mapping_run_id. 출처가 확정되지 않으면 null.</summary>
    string? Resolve(MappingExecutionRelease release);
}

public sealed class NotConfirmedGoldMappingRunResolver : IGoldMappingRunResolver
{
    public string? Resolve(MappingExecutionRelease release) => null;
}
