using Maps.Api.Domain;
using Maps.Api.Endpoints;
using Maps.Api.Integrations;
using Xunit;

namespace Maps.Api.Tests;

public class MappingReviewEvidenceTests
{
    static readonly Guid BatchId = Guid.Parse("10000000-0000-4000-8000-000000000001");
    const string File = "20000000-0000-4000-8000-000000000001";
    static readonly DateTime Start = new(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    static readonly Batch Batch = new() { Id = BatchId, ReviewedAt = Start, ProfilingRunId = "profile-1" };
    static readonly SourceSchemaView Source = new(SourceSchemaEvaluator.Ready, "schema-1", new string('a', 64),
        new string('b', 64), [new(1, "SOURCE_ID", "string", "STRING", "inferred", false)]);
    static readonly FabricRunInfo Run = new("succeeded", Start, Start.AddMinutes(5), null, []);
    static readonly DqRunRow Dq = new("dq-1", 1, File, "DQ", "SUCCEEDED", Start.AddMinutes(1),
        Start.AddMinutes(4), null, null, "CANDIDATE_PUBLISHED", Source.SchemaId, "rules-1", BatchId.ToString("D"));
    static readonly Decision Review = new() { Id = Guid.Parse("30000000-0000-4000-8000-000000000001"),
        BatchId = BatchId, Stage = SilverLoad.Stage, Action = SilverLoad.Approve, Target = File, At = Start.AddMinutes(6) };
    static readonly SilverLoadRow Silver = new(File, BatchId.ToString("D"), 1, Dq.DqRunId, "silver_file_synthetic",
        "SUCCEEDED", Start.AddMinutes(7), Start.AddMinutes(8), null, null, 10, 10, 2, "snapshot-1",
        "COMPLETED", Source.SchemaId, Source.SchemaHash, "silver-run-1");

    static MappingReviewEvidence? Select(DqRunRow[]? dq = null, SilverLoadRow[]? silver = null, Decision[]? reviews = null) =>
        MappingReviewEvidenceReader.Select(Batch, File, Source, Run, dq ?? [Dq], silver ?? [Silver], reviews ?? [Review]);

    [Fact]
    public void Pins_exact_Dq_and_Silver_and_schema()
    {
        var pin = Assert.IsType<MappingReviewEvidence>(Select());
        Assert.Equal("snapshot-1", pin.SilverSnapshotId);
        Assert.Equal(2L, pin.SilverDeltaVersion);
        Assert.Equal("dq-1", pin.DqRunId);
        Assert.Equal(Review.Id, pin.DqApprovalDecisionId);
        Assert.Equal(Source.SchemaHash, pin.SourceSchemaSha256);
        Assert.NotEqual(ResultDigest.Compute(pin.ToJson()),
            ResultDigest.Compute(Select(silver: [Silver with { DeltaVersion = 3 }])!.ToJson()));
    }

    [Theory]
    [InlineData("NOT_PUBLISHED")]
    [InlineData("PUBLISHED")]
    [InlineData(null)]
    public void Dq_success_without_candidate_publication_is_denied(string? status) =>
        Assert.Null(Select(dq: [Dq with { PublishStatus = status }]));

    [Fact]
    public void Old_or_mismatched_Silver_cannot_be_used()
    {
        Assert.Null(Select(silver: [Silver with { SnapshotId = null }]));
        Assert.Null(Select(silver: [Silver with { SchemaHash = new string('f', 64) }]));
        Assert.Null(Select(silver: [Silver with { SchemaId = "other" }]));
        Assert.Null(Select(silver: [Silver with { DqRunId = "other" }]));
        Assert.Null(Select(silver: [Silver with { CopyStatus = "NOT_REQUIRED" }]));
        Assert.Null(Select(silver: [Silver with { CandidateRowCount = 11 }]));
        Assert.Null(Select(silver: [Silver, Silver with { StartedAt = Start.AddMinutes(9), RunStatus = "FAILED" }]));
    }

    [Fact]
    public void Revoked_or_ambiguous_reviews_and_new_failed_Dq_are_denied()
    {
        Assert.Null(Select(reviews: []));
        Assert.Null(Select(dq: [Dq, Dq with { AttemptNo = 2, RunStatus = "FAILED" }]));
        Assert.Null(Select(dq: [Dq, Dq]));
        Assert.Null(Select(silver: [Silver, Silver]));
        var rejected = new Decision { BatchId = BatchId, Stage = SilverLoad.Stage, Target = File,
            Action = "반려", At = Review.At.AddSeconds(1) };
        Assert.Null(Select(reviews: [Review, rejected]));
    }
}
