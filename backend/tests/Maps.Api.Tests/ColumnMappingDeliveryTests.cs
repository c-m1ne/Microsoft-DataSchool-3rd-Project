using System.Security.Cryptography;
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

    static byte[] Build(params TargetMappingRule[] rules) => BuildWithProfile(new string('1', 64), rules);

    static byte[] BuildWithProfile(string? profile, params TargetMappingRule[] rules) => ColumnMappingDelivery.Build(Customer, Batch, "t-1",
        Decision, new string('a', 64), new string('b', 64),
        new("r-1", new string('c', 64), new("system-1", "source-1", "file-1", "schema-r1",
            "schema-1", new string('d', 64), "SYNTHETIC", "SOURCE", profile), "reviewed_metadata_only",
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
    [InlineData("DATE", "FORMAT", "{\"op\":\"parse_date\",\"args\":{\"format\":\"yyyyMMdd\"}}", "parse_date", "yyyyMMdd")]
    [InlineData("TIMESTAMP", "FORMAT", "{\"op\":\"parse_timestamp\",\"args\":{\"format\":\"yyyyMMdd HH:mm:ss\"}}", "parse_timestamp", "yyyyMMdd HH:mm:ss")]
    [InlineData("DATETIME", "FORMAT", "{\"op\":\"parse_timestamp\",\"args\":{}}", null, null)]
    [InlineData("VARCHAR(20)", "FORMAT", "{\"op\":\"parse_date\",\"args\":{\"format\":\"yyyyMMdd\"}}", null, null)]
    [InlineData("DATE", "FORMAT", "date conversion", null, null)]
    [InlineData("DATE", "FORMAT", "{\"op\":\"parse_date\",\"args\":{}}", null, null)]
    [InlineData("DATE", "FORMAT", "{\"op\":\"parse_date\",\"args\":{\"format\":\" \"}}", null, null)]
    [InlineData("DATE", "FORMAT", "{\"op\":\"parse_date\",\"args\":{\"format\":\"yyyyMMdd\",\"other\":true}}", null, null)]
    [InlineData("VARCHAR(20)", "COPY", "{\"op\":\"COPY\"}", "identity", null)]
    [InlineData("VARCHAR(20)", "COPY", "trim first", null, null)]
    [InlineData("DATE", "COPY", "{\"op\":\"COPY\"}", null, null)]
    [InlineData("TIMESTAMP", "COPY", "{\"op\":\"identity\",\"args\":{}}", null, null)]
    [InlineData("VARCHAR(20)", "LOOKUP", null, null, null)]
    [InlineData("INT", "FORMAT", "{\"op\":\"cast\",\"args\":{}}", null, null)]
    [InlineData("BOOLEAN", "FORMAT", "{\"op\":\"parse_boolean\",\"args\":{}}", null, null)]
    public void Only_explicit_supported_arguments_are_projected(string target, string process, string? text, string? operation, string? format)
    {
        AssertTransform(Rule(process, text) with { TargetDataType = target }, operation, format);
    }

    [Theory]
    [InlineData("STRING", "VARCHAR(20)", "identity")]
    [InlineData("STRING", "VARCHAR2(20)", "identity")]
    [InlineData("STRING", "NVARCHAR(20)", "identity")]
    [InlineData("STRING", "TEXT", "identity")]
    [InlineData("STRING", "STRING", "identity")]
    [InlineData("DATE", "TEXT", "identity")]
    [InlineData("STRING", "CHAR(20)", null)]
    [InlineData("STRING", "DATE", null)]
    [InlineData("DATE", "DATE", null)]
    [InlineData("STRING", "INT", null)]
    [InlineData("STRING", "INTEGER", null)]
    [InlineData("STRING", "LONG", null)]
    [InlineData("STRING", "BIGINT", null)]
    [InlineData("STRING", "DOUBLE", null)]
    [InlineData("STRING", "SMALLINT", null)]
    [InlineData("STRING", "TINYINT", null)]
    [InlineData("STRING", "FLOAT", null)]
    [InlineData("STRING", "REAL", null)]
    [InlineData("STRING", "DECIMAL(18,2)", null)]
    [InlineData("STRING", "NUMERIC(18,2)", null)]
    [InlineData("STRING", "NUMBER(18,2)", null)]
    [InlineData("STRING", "BOOLEAN", null)]
    [InlineData("STRING", "BOOL", null)]
    [InlineData("STRING", "BIT", null)]
    public void Copy_projection_depends_on_target_type_only(string source, string target, string? operation)
    {
        AssertTransform(Rule(text: "COPY") with { SourceDataType = source, TargetDataType = target }, operation, null);
    }

    static void AssertTransform(TargetMappingRule rule, string? operation, string? format)
    {
        using var doc = JsonDocument.Parse(Build(rule));
        var transform = doc.RootElement.GetProperty("mappings")[0].GetProperty("transform");
        Assert.Equal(operation, transform.GetProperty("operation").GetString());
        AssertArguments(transform.GetProperty("args"), format);
        if (operation is null)
        {
            Assert.Equal("unresolved", transform.GetProperty("argumentState").GetString());
            Assert.Equal("transform_arguments_unresolved", transform.GetProperty("reasonCode").GetString());
        }
        else
        {
            Assert.Equal("provided", transform.GetProperty("argumentState").GetString());
            Assert.Equal("none", transform.GetProperty("reasonCode").GetString());
        }
    }

    internal static void AssertArguments(JsonElement args, string? sourceFormat)
    {
        Assert.Equal(JsonValueKind.Object, args.ValueKind);
        Assert.Equal(4, args.EnumerateObject().Count());
        Assert.Equal(sourceFormat, args.GetProperty("sourceFormat").GetString());
        Assert.Equal(JsonValueKind.Null, args.GetProperty("constantValue").ValueKind);
        Assert.Equal(JsonValueKind.Null, args.GetProperty("valueMap").ValueKind);
        Assert.Equal(JsonValueKind.Null, args.GetProperty("codeGroupId").ValueKind);
    }

    [Theory]
    // The existing JSON encoder escapes the plus sign in linkKey as \u002B.
    [InlineData("VARCHAR(20)", "COPY", null, "516811d7ac18491087d1765e9055833f10f2e541275f8541efa7b90d8682bd45")]
    [InlineData("DATE", "FORMAT", "yyyyMMdd", "49796ae279ff02bea91ebb09b310ee0f481c306da5e29b692877e626ee0a6537")]
    [InlineData("TIMESTAMP", "FORMAT", "yyyyMMdd HH:mm:ss", "78ce33119649552557184836111449e07e4a72d40dd426b246f751877214bba0")]
    public void Provided_only_delivery_preserves_previous_bytes(string target, string process, string? format, string previousHash)
    {
        var operation = target == "DATE" ? "parse_date" : "parse_timestamp";
        var ruleText = format is null ? null : JsonSerializer.Serialize(new { op = operation, args = new { format } });
        var bytes = Build(Rule(process, ruleText) with { TargetDataType = target });
        Assert.Equal(previousHash, Convert.ToHexStringLower(SHA256.HashData(bytes)));
    }

    [Fact]
    public void Profile_hash_must_be_exactly_64_lowercase_hex_digits()
    {
        foreach (var invalid in new[] { null, new string('A', 64), new string('g', 64),
            new string('a', 63), new string('a', 65), new string('a', 64) + "\n" })
            Assert.Throws<TargetStoreException>(() => BuildWithProfile(invalid, Rule()));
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
