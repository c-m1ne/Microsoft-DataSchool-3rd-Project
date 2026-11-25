using System.Text.Json;
using Maps.Api.Integrations;
using Xunit;

namespace Maps.Api.Tests;

public class ColumnMappingDeliveryTests
{
    static readonly Guid Customer = Guid.Parse("10000000-0000-4000-8000-000000000001");
    static readonly Guid Batch = Guid.Parse("20000000-0000-4000-8000-000000000001");
    static readonly Guid Decision = Guid.Parse("30000000-0000-4000-8000-000000000001");

    static TargetMappingRule Rule(string process = "COPY", string? text = null, string action = "APPLY") =>
        new(Guid.Parse("40000000-0000-4000-8000-000000000001"), Decision,
            "system-1", "source-1", "column-1", "SYNTHETIC", "SOURCE", "SOURCE_ID", "STRING",
            "ENTITY", "target-1", "ENTITY", "ENTITY_ID", "VARCHAR(20)",
            "RENAME", process, text, null, action);

    static byte[] Build(params TargetMappingRule[] rules) => ColumnMappingDelivery.Build(Customer, Batch, "t-1",
        Decision, new string('a', 64), new string('b', 64),
        new("r-1", new string('c', 64), new("system-1", "source-1", "file-1", "schema-r1",
            "schema-1", new string('d', 64), "SYNTHETIC", "SOURCE", new string('1', 64)), "reviewed_metadata_only",
            rules.Length, 0, [Decision], rules),
        new string('e', 64), "synthetic/target.json", new string('f', 64));

    [Fact]
    public void Links_are_deterministic_version_scoped_and_not_execution_authority()
    {
        var bytes = Build(Rule());
        Assert.Equal(bytes, Build(Rule()));
        using var doc = JsonDocument.Parse(bytes);
        var root = doc.RootElement;
        Assert.Equal("maps-column-mapping-delivery-1", root.GetProperty("schemaVersion").GetString());
        Assert.False(root.GetProperty("executionAllowed").GetBoolean());
        Assert.Equal("tableId+columnId", root.GetProperty("linkKey").GetString());
        Assert.Equal("targetVersion", root.GetProperty("linkScope").GetString());
        Assert.Equal("t-1", root.GetProperty("targetRef").GetProperty("targetVersion").GetString());
        Assert.Equal(new string('d', 64), root.GetProperty("source").GetProperty("sourceSchemaSha256").GetString());
        Assert.Equal(new string('1', 64), root.GetProperty("source").GetProperty("typeProfileSha256").GetString());
        Assert.Equal(JsonValueKind.Null, root.GetProperty("mappingRef").GetProperty("mappingReleaseId").ValueKind);
        var row = root.GetProperty("mappings")[0];
        Assert.Equal("SOURCE_ID", row.GetProperty("sourceColumn").GetString());
        Assert.Equal("target-1", row.GetProperty("targetColumnId").GetString());
        Assert.Equal("ENTITY_ID", row.GetProperty("targetColumn").GetString());
        Assert.Equal("identity", row.GetProperty("transform").GetProperty("operation").GetString());
        Assert.False(row.TryGetProperty("mappingType", out _));
        Assert.False(row.TryGetProperty("processType", out _));
        Assert.False(row.TryGetProperty("approvalStatus", out _));
    }

    [Theory]
    [InlineData("FORMAT", "{\"op\":\"parse_date\",\"args\":{\"format\":\"yyyyMMdd\"}}", "parse_date", "provided")]
    [InlineData("FORMAT", "date conversion", null, "unresolved")]
    [InlineData("FORMAT", "{\"op\":\"parse_date\",\"args\":{}}", null, "unresolved")]
    [InlineData("FORMAT", "{\"op\":\"parse_date\",\"args\":{\"format\":\"yyyyMMdd\",\"other\":true}}", null, "unresolved")]
    [InlineData("COPY", "{\"op\":\"COPY\"}", "identity", "provided")]
    [InlineData("COPY", "trim first", null, "unresolved")]
    [InlineData("LOOKUP", null, null, "unresolved")]
    [InlineData("GENERATE_ID", null, null, "unresolved")]
    public void Only_explicit_supported_arguments_are_projected(string process, string? text, string? operation, string state)
    {
        using var doc = JsonDocument.Parse(Build(Rule(process, text)));
        var transform = doc.RootElement.GetProperty("mappings")[0].GetProperty("transform");
        Assert.Equal(operation, transform.GetProperty("operation").GetString());
        Assert.Equal(state, transform.GetProperty("argumentState").GetString());
        Assert.Equal(operation == "parse_date" ? "yyyyMMdd" : null,
            transform.GetProperty("args").GetProperty("sourceFormat").GetString());
    }

    [Fact]
    public void Exclusions_are_not_links_and_invalid_target_identity_is_rejected()
    {
        using var doc = JsonDocument.Parse(Build(Rule(action: "EXCLUDE")));
        Assert.Equal(0, doc.RootElement.GetProperty("mappings").GetArrayLength());
        Assert.Throws<TargetStoreException>(() => Build(Rule() with { TargetColumnId = null }));
        Assert.Throws<TargetStoreException>(() => Build(Rule(), Rule()));
    }
}
