namespace Maps.Api.Integrations;

public record AiReviewScore(double? Value, string Status, string? MethodVersion, bool Validated);
public record AiReviewConfidence(AiReviewScore PublicStandard, AiReviewScore BusinessConcept);
public record AiReviewCandidate(string Id, string Version, string Basis, string LogicalName,
    string PhysicalName, string Definition, string DataType, string DictionaryStatus,
    AiReviewConfidence Confidence, string[] Evidence)
{
    public string[] MatchEvidence { get; init; } = [];
}
public record AiReviewColumn(string Id, string TableId, string SourceName, bool Required,
    string State, string Validation, bool EligibleForBulk, string? SelectedCandidateId,
    AiReviewCandidate[] Candidates);
public record AiReviewCapabilities(bool Dictionary, bool Recommendations, bool Decisions,
    bool Helper, bool Publish, bool ReferenceRegistration, bool TargetReview);
public record AiReviewPreparation(string Silver, string Dq);
public record AiReviewTarget(bool? Provided, string Status, string? Version);
public record AiReviewPolicy(bool Validated, string? Version, double? Threshold,
    Dictionary<string, string[]> RequiredAxes);
public record AiReviewExecution(string Status, string? Version, bool ApprovedOnly);
public record AiReviewSnapshot(string SchemaVersion, Guid BatchId, string Revision, string Mode,
    AiReviewCapabilities Capabilities, AiReviewPreparation Preparation, AiReviewTarget Target,
    AiReviewPolicy Policy, AiReviewColumn[] Standardization, AiReviewColumn[] Mapping,
    AiReviewExecution Execution)
{
    public static AiReviewSnapshot Unconfigured(Guid batchId) => new("1.0", batchId,
        "unconfigured-v1", "unconfigured", new(false, false, false, false, false, false, false),
        new("unknown", "unknown"), new(null, "absent", null),
        EmptyPolicy(), [], [], new("not_ready", null, false));

    public static AiReviewPolicy EmptyPolicy() => new(false, null, null,
        new() { ["public"] = [], ["project"] = [], ["generated"] = [] });
}
