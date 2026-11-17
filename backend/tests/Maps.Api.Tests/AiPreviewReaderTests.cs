using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Maps.Api.Integrations;
using Microsoft.Extensions.Options;

namespace Maps.Api.Tests;

public class AiPreviewReaderTests
{
    public static byte[] Fixture() => File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory,
        "Fixtures", "ai-workflow-preview.json"));

    public static AiReviewBinding Binding()
    {
        using var document = JsonDocument.Parse(Fixture());
        return new() {
            BatchId = Guid.NewGuid(), CompanyId = Guid.NewGuid(), CustomerId = "tenant-a",
            ProjectId = "project-a", SourceBatchId = "batch-1", RequestId = "review-1",
            Revision = document.RootElement.GetProperty("revision").GetString()!,
            SourceSnapshotFingerprint = document.RootElement.GetProperty("result")
                .GetProperty("source_snapshot_fingerprint").GetString()!,
        };
    }

    public sealed class Snapshot(AiReviewOptions value) : IOptionsSnapshot<AiReviewOptions>
    {
        public AiReviewOptions Value => value;
        public AiReviewOptions Get(string? name) => value;
    }

    public sealed class Reader : IAiPreviewObjectReader
    {
        public bool Configured { get; set; } = true;
        public int Calls { get; private set; }
        public byte[]? Bytes { get; set; } = Fixture();
        public bool Fail { get; set; }
        public Task<byte[]?> ReadAsync(string key, CancellationToken ct)
        {
            Calls++;
            if (Fail) throw new IOException("synthetic-private-storage-error");
            return Task.FromResult(Bytes);
        }
    }

    [Fact] public void Python_result_projects_without_invented_confidence_or_approval()
    {
        var binding = Binding();
        var result = AiPreviewValidator.Project(Fixture(), binding);
        Assert.Equal(binding.BatchId, result.BatchId);
        Assert.Equal(binding.Revision, result.Revision);
        Assert.True(result.Capabilities.Recommendations);
        Assert.False(result.Capabilities.Decisions);
        Assert.False(result.Capabilities.Publish);
        Assert.Equal("unknown", result.Preparation.Dq);
        Assert.Empty(result.Mapping);
        var row = result.Standardization[0];
        Assert.Equal("held", row.State);
        Assert.False(row.EligibleForBulk);
        Assert.Null(row.SelectedCandidateId);
        var candidate = Assert.Single(row.Candidates);
        Assert.Equal("상태코드", candidate.LogicalName);
        Assert.Empty(candidate.PhysicalName);
        Assert.Empty(candidate.DataType);
        Assert.Equal("unregistered", candidate.DictionaryStatus);
        Assert.Null(candidate.Confidence.PublicStandard.Value);
        Assert.Null(candidate.Confidence.BusinessConcept.Value);
        Assert.Equal("not_measured", candidate.Confidence.PublicStandard.Status);
    }

    [Fact] public void Python_canonical_fingerprints_match_unicode_controls_and_numbers()
    {
        using var doc = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory,
            "Fixtures", "ai-canonical-cases.json")));
        foreach (var item in doc.RootElement.EnumerateArray())
            Assert.Equal(item.GetProperty("sha256").GetString(), AiPreviewValidator.Digest(item.GetProperty("value")));
    }

    [Fact] public void Wrong_revision_and_snapshot_are_rejected()
    {
        var binding = Binding();
        binding.Revision = new string('0', 64);
        Assert.Throws<AiPreviewInvalidException>(() => AiPreviewValidator.Project(Fixture(), binding));
        binding = Binding();
        binding.SourceSnapshotFingerprint = new string('0', 64);
        Assert.Throws<AiPreviewInvalidException>(() => AiPreviewValidator.Project(Fixture(), binding));
    }

    [Theory]
    [InlineData("customer")]
    [InlineData("project")]
    [InlineData("batch")]
    [InlineData("request")]
    public void A_valid_result_from_another_scope_is_rejected(string field)
    {
        var binding = Binding();
        switch (field)
        {
            case "customer": binding.CustomerId = "other"; break;
            case "project": binding.ProjectId = "other"; break;
            case "batch": binding.SourceBatchId = "other"; break;
            case "request": binding.RequestId = "other"; break;
        }
        Assert.Throws<AiPreviewInvalidException>(() => AiPreviewValidator.Project(Fixture(), binding));
    }

    [Fact] public void Changed_payload_cannot_reuse_a_pinned_revision()
    {
        var node = JsonNode.Parse(Fixture())!;
        node["result"]!["standardization"]![0]!["column_name"] = "CHANGED";
        Assert.Throws<AiPreviewInvalidException>(() => AiPreviewValidator.Project(
            Encoding.UTF8.GetBytes(node.ToJsonString()), Binding()));
    }

    [Fact] public void Nested_authority_is_rejected_even_with_a_recomputed_digest()
    {
        var node = JsonNode.Parse(Fixture())!;
        node["result"]!["standardization"]![0]!["approval_eligible"] = true;
        var binding = Binding();
        using var result = JsonDocument.Parse(node["result"]!.ToJsonString());
        binding.Revision = AiPreviewValidator.Digest(result.RootElement);
        node["revision"] = binding.Revision;
        Assert.Throws<AiPreviewInvalidException>(() => AiPreviewValidator.Project(
            Encoding.UTF8.GetBytes(node.ToJsonString()), binding));
    }

    [Fact] public void Duplicate_json_keys_are_rejected()
    {
        var bytes = Encoding.UTF8.GetBytes(Encoding.UTF8.GetString(Fixture())
            .Replace("\"result\": {", "\"revision\": \"duplicate\", \"result\": {", StringComparison.Ordinal));
        Assert.Throws<AiPreviewInvalidException>(() => AiPreviewValidator.Project(bytes, Binding()));
    }

    [Fact] public async Task Disabled_or_unbound_results_never_touch_storage()
    {
        var binding = Binding();
        var reader = new Reader();
        var options = new AiReviewOptions { Enabled = false, Bindings = [binding] };
        var service = new AiReviewService(reader, new Snapshot(options));
        Assert.Equal("unconfigured", (await service.ReadAsync(binding.BatchId, binding.CompanyId, default)).Mode);
        options.Enabled = true;
        options.Bindings = [];
        Assert.Equal("unconfigured", (await service.ReadAsync(binding.BatchId, binding.CompanyId, default)).Mode);
        Assert.Equal(0, reader.Calls);
    }

    [Fact] public async Task Duplicate_bindings_and_wrong_company_fail_before_storage()
    {
        var binding = Binding();
        var reader = new Reader();
        var options = new AiReviewOptions { Enabled = true, Bindings = [binding, binding] };
        var service = new AiReviewService(reader, new Snapshot(options));
        await Assert.ThrowsAsync<AiPreviewInvalidException>(() => service.ReadAsync(binding.BatchId, binding.CompanyId, default));
        options.Bindings = [binding];
        await Assert.ThrowsAsync<AiPreviewInvalidException>(() => service.ReadAsync(binding.BatchId, Guid.NewGuid(), default));
        Assert.Equal(0, reader.Calls);
    }

    [Fact] public async Task Missing_object_is_distinct_from_unconfigured_binding()
    {
        var binding = Binding();
        var reader = new Reader { Bytes = null };
        var service = new AiReviewService(reader, new Snapshot(new() { Enabled = true, Bindings = [binding] }));
        await Assert.ThrowsAsync<AiPreviewMissingException>(() => service.ReadAsync(binding.BatchId, binding.CompanyId, default));
    }

    [Theory]
    [InlineData("../outside.json")]
    [InlineData("/absolute.json")]
    [InlineData("folder/CON.json")]
    [InlineData("folder/file.json?token=x")]
    public async Task Local_reader_rejects_unsafe_keys(string key)
    {
        var reader = new LocalAiPreviewObjectReader(Path.GetTempPath());
        await Assert.ThrowsAsync<AiPreviewInvalidException>(() => reader.ReadAsync(key, default));
    }

    [Fact] public async Task Bounded_reads_reject_oversized_payloads()
    {
        using var stream = new MemoryStream(new byte[AiPreviewReadLimits.MaxBytes + 1]);
        await Assert.ThrowsAsync<AiPreviewInvalidException>(() => AiPreviewReadLimits.ReadBoundedAsync(stream, default));
    }

    [Fact] public async Task Local_reader_loads_only_the_requested_object()
    {
        var folder = Path.Combine(Path.GetTempPath(), "maps-ai-reader-" + Guid.NewGuid().ToString("N"));
        try
        {
            Directory.CreateDirectory(folder);
            var binding = Binding();
            var path = Path.Combine(folder, binding.ObjectKey.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            await File.WriteAllBytesAsync(path, Fixture());
            var reader = new LocalAiPreviewObjectReader(folder);
            Assert.Equal(Fixture(), await reader.ReadAsync(binding.ObjectKey, default));
            Assert.Null(await reader.ReadAsync("absent.json", default));
        }
        finally
        {
            var full = Path.GetFullPath(folder);
            Assert.StartsWith(Path.GetFullPath(Path.GetTempPath()), full);
            Assert.StartsWith("maps-ai-reader-", Path.GetFileName(full));
            Directory.Delete(full, recursive: true);
        }
    }
}
