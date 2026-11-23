// 2026-11-22(일) [매핑 승인 내용을 Decision 옆에 구조화해 저장하려고] MappingApproval 엔터티 추가
namespace Maps.Api.Domain;

public class MappingApproval
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid DecisionId { get; set; }
    public Guid BatchId { get; set; }
    public string SourceSystemId { get; set; } = "";
    public string SourceTableId { get; set; } = "";
    public string SourceColumnId { get; set; } = "";
    public string? TargetTableId { get; set; }
    public string? TargetColumnId { get; set; }
    public string SelectionKind { get; set; } = "recommended";
    public string? OverrideReason { get; set; }
    public string? MappingType { get; set; }
    public string? ProcessType { get; set; }
    public string? TransformationRule { get; set; }
    public string? CodeMappingRule { get; set; }
    public string ResultVersion { get; set; } = "";
    public string ResultFingerprint { get; set; } = "";
    public string TargetVersion { get; set; } = "";
    public string TargetFingerprint { get; set; } = "";
    public string RequestedBy { get; set; } = "";
    public string RequestId { get; set; } = "";
    // 2026-11-22(일) [일괄 승인을 decisionId 하나로 되돌리려고] 일괄 승인 기록(Decision) ID 추가 (개별 승인은 null)
    public Guid? BulkDecisionId { get; set; }
}
