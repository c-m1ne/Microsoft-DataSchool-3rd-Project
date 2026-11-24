using System.Text.Json;
using Maps.Api.Domain;
using Maps.Api.Endpoints;
using Maps.Api.Integrations;
using Xunit;

namespace Maps.Api.Tests;

public class Stage12MappingInputBuilderTests
{
    static readonly Guid Batch = Guid.NewGuid();
    static readonly Guid TargetDecision = Guid.NewGuid();
    static readonly MappingBinding Binding = new("result-001", "result-hash", "target-v1", "target-hash");
    static readonly ConfirmedTarget Target = new("target-v1", "structure-hash", "target-hash",
        new ConfirmedTargetColumn[]
        {
            new("table-a", "id", "Identifier", "string", ""),
            new("table-a", "name", "Name", "string", "term-1"),
            new("table-a", "grade", "Grade", "string", ""),
        });
    static readonly Stage12SourceColumn[] Sources =
    {
        new("sys-a", "source-id", "col-id", "SYS_A", "SOURCE_A", "ORIGINAL_NAME", "STRING"),
    };

    static Stage12PhysicalSnapshot Physical() => new(Target.Version, Target.DocumentFingerprint, TargetDecision,
        new Stage12PhysicalColumn[]
        {
            new("table-a", "id", "ENTITY", "ENTITY_ID", "VARCHAR(50)", "PK", "N", "Identifier"),
            new("table-a", "name", "ENTITY", "NAME", "VARCHAR(80)", "", "N", "Name"),
            new("table-a", "grade", "ENTITY", "GRADE_CD", "VARCHAR(10)", "", "Y", "Grade"),
        }, new[] { "table-a" },
        new Stage12ConstantRule[] { new("sys-a", "source-id", "table-a", "grade", JsonSerializer.SerializeToElement("A")) });

    static MappingApproval Approval() => new()
    {
        BatchId = Batch, DecisionId = Guid.NewGuid(), SourceSystemId = "sys-a", SourceTableId = "source-id",
        SourceColumnId = "col-id", TargetTableId = "table-a", TargetColumnId = "name",
        MappingType = "RENAME", ProcessType = "COPY", ResultVersion = Binding.ResultVersion,
        ResultFingerprint = Binding.ResultFingerprint, TargetVersion = Binding.TargetVersion,
        TargetFingerprint = Binding.TargetFingerprint,
    };

    static JsonElement Build(IReadOnlyList<Stage12LedgerRow> rows, Stage12PhysicalSnapshot? physical = null,
        IReadOnlyDictionary<string, object?>? manifest = null) =>
        JsonSerializer.SerializeToElement(Stage12MappingInputBuilder.Build(Batch, TargetDecision, Target, Binding,
            Sources, physical ?? Physical(), rows, manifest ?? new Dictionary<string, object?>(), 1, null));

    [Fact]
    public void ConvertsStableIdsToPhysicalNamesAndPreservesApprovedRule()
    {
        var a = Approval();
        var result = Build(new[] { new Stage12LedgerRow(a, MappingLedger.Approve) });
        var row = result.GetProperty("reviewed_mapping_rows")[0];
        Assert.Equal("SOURCE_A", row.GetProperty("source_table").GetString());
        Assert.Equal("ORIGINAL_NAME", row.GetProperty("source_column").GetString());
        Assert.Equal("ENTITY", row.GetProperty("target_table").GetString());
        Assert.Equal("NAME", row.GetProperty("target_column").GetString());
        Assert.Equal("APPLY", row.GetProperty("migration_action").GetString());
        Assert.Equal("RENAME", row.GetProperty("mapping_type").GetString());
        Assert.Equal(a.DecisionId.ToString("D"), row.GetProperty("approval_decision_id").GetString());
        Assert.Equal("PK", result.GetProperty("physical_target_rows")[0].GetProperty("KEY").GetString());
        Assert.Equal("ENTITY", result.GetProperty("execution_order")[0].GetString());
        var constant = result.GetProperty("generation_rules")[0];
        Assert.Equal("CONSTANT", constant.GetProperty("process_type").GetString());
        Assert.Equal("A", constant.GetProperty("constant_value").GetString());
        Assert.Equal(TargetDecision.ToString("D"), constant.GetProperty("approval_decision_id").GetString());
        Assert.Equal(JsonValueKind.Null, result.GetProperty("id_generation_strategy").ValueKind);
        Assert.False(result.GetProperty("manifest").TryGetProperty("silver_sources", out _));
    }

    [Fact]
    public void RejectedAndMissingDecisionsAreHeldNotExcluded()
    {
        foreach (var rows in new[] { Array.Empty<Stage12LedgerRow>(), new[] { new Stage12LedgerRow(Approval(), MappingLedger.Reject) } })
        {
            var row = Build(rows).GetProperty("reviewed_mapping_rows")[0];
            Assert.Equal("HOLD", row.GetProperty("migration_action").GetString());
            Assert.Equal(JsonValueKind.Null, row.GetProperty("approval_decision_id").ValueKind);
        }
    }

    [Fact]
    public void ExplicitExclusionIsRetained()
    {
        var a = Approval();
        a.MappingType = "EXCLUDE";
        a.ProcessType = "NONE";
        a.TargetTableId = null;
        a.TargetColumnId = null;
        var row = Build(new[] { new Stage12LedgerRow(a, MappingLedger.Approve) }).GetProperty("reviewed_mapping_rows")[0];
        Assert.Equal("EXCLUDE", row.GetProperty("migration_action").GetString());
        Assert.Equal(JsonValueKind.Null, row.GetProperty("target_column").ValueKind);
    }

    [Fact]
    public void StaleMappingOrPhysicalReviewIsRejected()
    {
        var a = Approval();
        a.ResultFingerprint = "different";
        Assert.Throws<InvalidOperationException>(() => Build(new[] { new Stage12LedgerRow(a, MappingLedger.Approve) }));
        Assert.Throws<InvalidOperationException>(() => Build(Array.Empty<Stage12LedgerRow>(),
            Physical() with { TargetFingerprint = "different" }));
    }

    [Fact]
    public void IncompleteModelAndDuplicatePkAreRejected()
    {
        var physical = Physical();
        Assert.Throws<InvalidOperationException>(() => Build(Array.Empty<Stage12LedgerRow>(),
            physical with { Columns = physical.Columns.Take(2).ToArray() }));
        Assert.Throws<InvalidOperationException>(() => Build(Array.Empty<Stage12LedgerRow>(),
            physical with { Columns = physical.Columns.Select(c => c.ColumnId == "name" ? c with { Key = "PK" } : c).ToArray() }));
    }

    [Fact]
    public void UnknownSourceBindingAndMismatchedManifestAreRejected()
    {
        var physical = Physical();
        Assert.Throws<InvalidOperationException>(() => Build(Array.Empty<Stage12LedgerRow>(),
            physical with { Constants = new[] { physical.Constants[0] with { TableId = "other" } } }));
        Assert.Throws<InvalidOperationException>(() => Build(Array.Empty<Stage12LedgerRow>(), manifest:
            new Dictionary<string, object?> { ["target_model"] = new { target_model_revision = "other", target_model_hash = "target-hash" } }));
    }

    [Fact]
    public void RelationshipMetadataIsOmittedAndUserOrderIsPreserved()
    {
        var physical = Physical();
        var model = physical.Columns.Select(c => c.ColumnId == "id" ? c with { Key = "PK,FK" } : c).Concat(new[]
        {
            new Stage12PhysicalColumn("table-b", "child-id", "DETAIL", "DETAIL_ID", "VARCHAR(50)", "PK", "N", "Identifier"),
            new Stage12PhysicalColumn("table-b", "parent-id", "DETAIL", "ENTITY_ID", "VARCHAR(50)", "FK", "N", "Reference", "table-a", "id"),
        }).ToArray();
        var target = Target with { Columns = Target.Columns.Concat(new[]
        {
            new ConfirmedTargetColumn("table-b", "child-id", "Child", "string", ""),
            new ConfirmedTargetColumn("table-b", "parent-id", "Parent", "string", ""),
        }).ToArray() };
        var snapshot = physical with { Columns = model, TableOrder = new[] { "table-b", "table-a" } };
        Dictionary<string, object?> Project(Stage12PhysicalSnapshot s) =>
            Stage12MappingInputBuilder.Build(Batch, TargetDecision, target, Binding, Sources, s,
                Array.Empty<Stage12LedgerRow>(), new Dictionary<string, object?>(), 1, null);
        var result = JsonSerializer.SerializeToElement(Project(snapshot));
        var rows = result.GetProperty("physical_target_rows");
        Assert.Equal(5, rows.GetArrayLength());
        Assert.Equal("PK", rows[0].GetProperty("KEY").GetString());
        Assert.Equal("", rows[4].GetProperty("KEY").GetString());
        Assert.False(rows[4].TryGetProperty("REFERENCED_TABLE", out _));
        Assert.False(rows[4].TryGetProperty("REFERENCED_COLUMN", out _));
        Assert.Equal("DETAIL", result.GetProperty("execution_order")[0].GetString());
        Assert.Equal("ENTITY", result.GetProperty("execution_order")[1].GetString());
        Assert.Equal("PK,FK", snapshot.Columns[0].Key);
        Assert.Throws<InvalidOperationException>(() => Project(snapshot with { TableOrder = new[] { "table-a", "table-a" } }));
    }
}
