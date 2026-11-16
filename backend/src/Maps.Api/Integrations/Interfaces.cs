// 2026-11-04(수) [데이터 · AI 아키텍처 미정]이라 Fabric · AI 연동은 인터페이스 뒤에 두고 빈 구현을 둠
namespace Maps.Api.Integrations;

// 2026-11-16(월) [사이트에서 Fabric 파이프라인을 실행하고 상태를 읽어야 해서] 실행 요청 값과 실행 상태 타입, 상태 조회 추가
/// <summary>파이프라인 매개 변수. 값은 ADLS 경로(ingest_date, batch_id, customer_id, customer_name)와 같다.</summary>
public record PipelineStartRequest(string IngestDate, string BatchId, string CustomerId, string CustomerName);
public record FabricStep(string Name, string Status);
/// <summary>Status: running · succeeded · failed · unknown</summary>
public record FabricRunInfo(string Status, DateTime? StartedAt, DateTime? EndedAt, string? FailureReason, IReadOnlyList<FabricStep> Steps);

public interface IFabricGateway
{
    /// <summary>Fabric 파이프라인 실행을 요청하고 실행 ID를 돌려준다. 설정이 없으면 null.</summary>
    Task<string?> StartPipelineAsync(PipelineStartRequest request, CancellationToken ct);
    /// <summary>실행 상태와 단계별 상태를 읽는다. 설정이 없으면 null.</summary>
    Task<FabricRunInfo?> GetRunAsync(string fabricRunId, CancellationToken ct);
}

public interface IAiMappingService
{
    Task<object?> SuggestMappingAsync(string runId, CancellationToken ct);
}

public class NotConfiguredFabricGateway : IFabricGateway
{
    public Task<string?> StartPipelineAsync(PipelineStartRequest request, CancellationToken ct) => Task.FromResult<string?>(null);
    public Task<FabricRunInfo?> GetRunAsync(string fabricRunId, CancellationToken ct) => Task.FromResult<FabricRunInfo?>(null);
}

public class NotConfiguredAiMappingService : IAiMappingService
{
    public Task<object?> SuggestMappingAsync(string runId, CancellationToken ct) => Task.FromResult<object?>(null);
}
