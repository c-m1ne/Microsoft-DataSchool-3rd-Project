namespace Maps.Api.Domain;

public sealed class MappingExecutionRelease
{
    public Guid Id { get; set; }
    public Guid BatchId { get; set; }
    public Guid CustomerId { get; set; }
    public Guid FileId { get; set; }
    public string InputDigest { get; set; } = null!;
    public string InputJson { get; set; } = null!;
    public Guid Version { get; set; }
    public DateTime CreatedAt { get; set; }
    public string? PreparationCode { get; set; }
    public string? PackageUri { get; set; }
    public string? PackageSha256 { get; set; }
    public DateTime? PreparedAt { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public Guid? ApprovedBy { get; set; }
    public DateTime? ActivatedAt { get; set; }
    public Guid? ActivatedBy { get; set; }
    public Guid? RevokedBy { get; set; }
    public DateTime? RevokedAt { get; set; }
    public Guid? ActiveBatchId { get; set; }
    public Guid? DispatchId { get; set; }
    public Guid? DispatchedBy { get; set; }
    public DateTime? DispatchedAt { get; set; }
    public string? FabricJobId { get; set; }
    public Guid? ClaimId { get; set; }
    public DateTime? ClaimedAt { get; set; }
    public string? ExecutionStatus { get; set; }
    public string? ExecutionCode { get; set; }
    public DateTime? CompletedAt { get; set; }
    public long? JoinBaseRows { get; set; }
    public long? JoinOutputRows { get; set; }
    public Guid? GoldMappingRunId { get; set; }
    public Guid? GoldDispatchId { get; set; }
    public Guid? GoldClaimId { get; set; }
    public string? GoldFabricJobId { get; set; }
    public string? GoldStatus { get; set; }
    public string? GoldCode { get; set; }
    public DateTime? GoldCompletedAt { get; set; }
}
