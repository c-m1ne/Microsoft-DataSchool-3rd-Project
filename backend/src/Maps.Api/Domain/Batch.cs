// 2026-11-04(수) [DB 스키마 3.2 · 3.3 배치 · 파일 · 결정 이력]에 맞춰 엔터티 추가
namespace Maps.Api.Domain;

public class Batch
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string RunId { get; set; } = "";
    // 2026-11-09(월) [팀 개념 제거로 배치가 회원사에 직접 연결되어야 해서] CompanyTeamId를 CompanyId로 수정
    public Guid CompanyId { get; set; }
    public string CreatedBy { get; set; } = "";
    // 2026-11-05(목) [ADLS ingest_date 폴더와 Fabric source_batch_id에 쓸 업로드 기준일(한국 시각)]이 필요해 IngestDate 추가
    public DateOnly IngestDate { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? StartedAt { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public DateTime? ReviewedAt { get; set; }
    public DateTime? FinishedAt { get; set; }
    // 2026-11-18(수) [관리자가 막힌 제출을 반려하면 목록에서 빼고 이력으로 남기려고] RejectedAt 추가 (반려하면 FinishedAt도 함께 채운다)
    public DateTime? RejectedAt { get; set; }
    public string? Domain { get; set; }
    // 2026-11-16(월) [적재 시작 후 새로고침해도 같은 Fabric 실행을 이어서 보려고] FabricRunId 추가
    public string? FabricRunId { get; set; }
    // 2026-11-19(목) [적재와 프로파일링 · DQ를 두 파이프라인으로 나눠서] 관리자가 적재 확인 후 시작한 두 번째 Fabric 실행 ID를 저장하려고 ProfilingRunId 추가
    public string? ProfilingRunId { get; set; }
    // 2026-11-24(화) [시스템 연동 회원사는 업로드 없이 Fabric 파이프라인이 gen2에 적재해서] 가져오기 실행의 파이프라인 ID · 실행 ID · 시작 시각 추가
    public string? ImportPipelineId { get; set; }
    public string? ImportRunId { get; set; }
    public DateTime? ImportStartedAt { get; set; }
    // 2026-11-25(수) [적재 후 프로파일링 전 종료 때 Bronze 데이터까지 지우려고] 종료 후 데이터 삭제를 요청한 시각과 삭제 방식(bronze · landing_only_load_failed · landing_only_not_configured) 추가
    public DateTime? DataDeleteRequestedAt { get; set; }
    public string? DataDeleteMode { get; set; }
    public List<BatchFile> Files { get; set; } = new();
}

public class BatchFile
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid BatchId { get; set; }
    // 2026-11-05(목) [ADLS _landing/{소스}/{데이터셋}/ingest_date=날짜/ 구조]에 맞춰 Source · Dataset · OriginalName 추가
    // 2026-11-10(화) [협의서 경로에 소스가 없어서] Source는 더 쓰지 않고 빈 값으로 둠 (DB 변경을 피하려고 열은 남김)
    public string Source { get; set; } = "";
    // 2026-11-12(목) [원본 파일명 그대로 저장하기로 해서] Dataset은 더 쓰지 않고 빈 값으로 둠 (DB 변경을 피하려고 열은 남김)
    public string Dataset { get; set; } = "";
    public string OriginalName { get; set; } = "";
    public string Name { get; set; } = "";
    public string Format { get; set; } = "";
    public long SizeBytes { get; set; }
    public string BlobPath { get; set; } = "";
    public string Status { get; set; } = "확인 완료";
    public string? ErrorNote { get; set; }
    // 2026-11-25(수) [Bronze 삭제는 적재 때 Fabric에 보낸 파일만 호출해야 해서] 보낸 시각과 Bronze 삭제 실행 ID · 상태(running · succeeded · failed) · 실패 사유 추가
    public DateTime? SentToFabricAt { get; set; }
    public string? DeleteRunId { get; set; }
    public string? DeleteStatus { get; set; }
    public string? DeleteFailure { get; set; }
}

public class Decision
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid BatchId { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
    public string Stage { get; set; } = "";
    public string Action { get; set; } = "";
    public string Target { get; set; } = "";
    public string Actor { get; set; } = "";
    public string? Note { get; set; }
    public Guid? RevertedByDecisionId { get; set; }
}
