// 2026-11-04(수) [DB 스키마 3.2 · 3.3 배치 · 파일 · 결정 이력]에 맞춰 엔터티 추가
namespace Maps.Api.Domain;

public class Batch
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string RunId { get; set; } = "";
    public Guid CompanyTeamId { get; set; }
    public string CreatedBy { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? StartedAt { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public DateTime? ReviewedAt { get; set; }
    public DateTime? FinishedAt { get; set; }
    public string? Domain { get; set; }
    public List<BatchFile> Files { get; set; } = new();
}

public class BatchFile
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid BatchId { get; set; }
    public string Name { get; set; } = "";
    public string Format { get; set; } = "";
    public long SizeBytes { get; set; }
    public string BlobPath { get; set; } = "";
    public string Status { get; set; } = "확인 완료";
    public string? ErrorNote { get; set; }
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
