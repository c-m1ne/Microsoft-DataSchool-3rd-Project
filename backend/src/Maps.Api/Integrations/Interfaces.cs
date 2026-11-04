// 2026-11-04(수) [데이터 · AI 아키텍처 미정]이라 Fabric · AI 연동은 인터페이스 뒤에 두고 빈 구현을 둠
namespace Maps.Api.Integrations;

public interface IFabricGateway
{
    /// <summary>Fabric 파이프라인 실행을 요청한다. 구현은 데이터팀 아키텍처 확정 후.</summary>
    Task<string?> StartPipelineAsync(string runId, string stage, CancellationToken ct);
}

public interface IAiMappingService
{
    Task<object?> SuggestMappingAsync(string runId, CancellationToken ct);
}

public class NotConfiguredFabricGateway : IFabricGateway
{
    public Task<string?> StartPipelineAsync(string runId, string stage, CancellationToken ct) => Task.FromResult<string?>(null);
}

public class NotConfiguredAiMappingService : IAiMappingService
{
    public Task<object?> SuggestMappingAsync(string runId, CancellationToken ct) => Task.FromResult<object?>(null);
}
