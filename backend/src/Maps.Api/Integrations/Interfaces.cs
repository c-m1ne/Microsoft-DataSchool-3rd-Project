// 2026-11-04(수) [데이터 · AI 아키텍처 미정]이라 Fabric · AI 연동은 인터페이스 뒤에 두고 빈 구현을 둠
namespace Maps.Api.Integrations;

// 2026-11-16(월) [사이트에서 Fabric 파이프라인을 실행하고 상태를 읽어야 해서] 실행 요청 값과 실행 상태 타입, 상태 조회 추가
/// <summary>파이프라인 매개 변수. 값은 ADLS 경로(ingest_date, batch_id, customer_id, customer_name)와 같다.</summary>
// 2026-11-20(금) [Bronze가 file_id를 만들지 않고 웹이 정한 값을 그대로 저장하게 되어] 적재 시작 때 파일별 file_id · file_name을 함께 넘기도록 Files 추가
public record PipelineFile([property: System.Text.Json.Serialization.JsonPropertyName("file_id")] string FileId, [property: System.Text.Json.Serialization.JsonPropertyName("file_name")] string FileName);
public record PipelineStartRequest(string IngestDate, string BatchId, string CustomerId, string CustomerName, IReadOnlyList<PipelineFile>? Files = null);
public record FabricStep(string Name, string Status);
/// <summary>Status: running · succeeded · failed · unknown</summary>
public record FabricRunInfo(string Status, DateTime? StartedAt, DateTime? EndedAt, string? FailureReason, IReadOnlyList<FabricStep> Steps);

public interface IFabricGateway
{
    /// <summary>Fabric 파이프라인 실행을 요청하고 실행 ID를 돌려준다. 설정이 없으면 null.</summary>
    Task<string?> StartPipelineAsync(PipelineStartRequest request, CancellationToken ct);
    /// <summary>실행 상태와 단계별 상태를 읽는다. 설정이 없으면 null.</summary>
    Task<FabricRunInfo?> GetRunAsync(string fabricRunId, CancellationToken ct);
    // 2026-11-19(목) [적재와 프로파일링 · DQ를 두 파이프라인으로 나눠서] 관리자가 적재 확인을 누르면 파일별로 도는 두 번째 파이프라인을 시작하고 상태를 읽는 함수 추가
    /// <summary>프로파일링 · DQ 파이프라인 실행을 요청한다. fileIds는 이 배치에서 적재된 파일 ID 목록이다. 설정이 없으면 null.</summary>
    Task<string?> StartProfilingAsync(PipelineStartRequest request, IReadOnlyList<string> fileIds, CancellationToken ct);
    /// <summary>프로파일링 · DQ 파이프라인의 실행 상태를 읽는다. 설정이 없으면 null.</summary>
    Task<FabricRunInfo?> GetProfilingRunAsync(string runId, CancellationToken ct);
    // 2026-11-20(금) [승인한 파일만 Silver에 반영하려고] Silver 적재 파이프라인을 시작하고 상태를 읽는 함수 추가
    /// <summary>승인한 파일만 Silver에 반영하는 파이프라인 실행을 요청한다. fileIds는 반영할 파일 ID 목록이다. 설정이 없으면 null.</summary>
    Task<string?> StartSilverLoadAsync(string batchId, IReadOnlyList<string> fileIds, CancellationToken ct);
    /// <summary>Silver 적재 파이프라인의 실행 상태를 읽는다. 설정이 없으면 null.</summary>
    Task<FabricRunInfo?> GetSilverRunAsync(string runId, CancellationToken ct);
}

public interface IAiMappingService
{
    Task<object?> SuggestMappingAsync(string runId, CancellationToken ct);
}

public class NotConfiguredFabricGateway : IFabricGateway
{
    public Task<string?> StartPipelineAsync(PipelineStartRequest request, CancellationToken ct) => Task.FromResult<string?>(null);
    public Task<FabricRunInfo?> GetRunAsync(string fabricRunId, CancellationToken ct) => Task.FromResult<FabricRunInfo?>(null);
    public Task<string?> StartProfilingAsync(PipelineStartRequest request, IReadOnlyList<string> fileIds, CancellationToken ct) => Task.FromResult<string?>(null);
    public Task<FabricRunInfo?> GetProfilingRunAsync(string runId, CancellationToken ct) => Task.FromResult<FabricRunInfo?>(null);
    public Task<string?> StartSilverLoadAsync(string batchId, IReadOnlyList<string> fileIds, CancellationToken ct) => Task.FromResult<string?>(null);
    public Task<FabricRunInfo?> GetSilverRunAsync(string runId, CancellationToken ct) => Task.FromResult<FabricRunInfo?>(null);
}

public class NotConfiguredAiMappingService : IAiMappingService
{
    public Task<object?> SuggestMappingAsync(string runId, CancellationToken ct) => Task.FromResult<object?>(null);
}
