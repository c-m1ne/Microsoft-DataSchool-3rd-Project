// 2026-11-24(Tue) [AI recommendation results need an immutable per-batch version pin] added MappingResultRecord entity
namespace Maps.Api.Domain;

/// <summary>Pins one completed recommendation envelope to a batch. Rows are never updated after insert.</summary>
public class MappingResultRecord
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid BatchId { get; set; }
    public Guid? SourceFileId { get; set; }
    public int Sequence { get; set; }
    public string ResultVersion { get; set; } = "";
    public string ResultFingerprint { get; set; } = "";
    public string RequestId { get; set; } = "";
    public string PipelineBatchId { get; set; } = "";
    public string ObjectKey { get; set; } = "";
    public string TargetVersion { get; set; } = "";
    public string TargetFingerprint { get; set; } = "";
    public string StructureFingerprint { get; set; } = "";
    public string RegisteredBy { get; set; } = "";
    public DateTime RegisteredAt { get; set; } = DateTime.UtcNow;
}
