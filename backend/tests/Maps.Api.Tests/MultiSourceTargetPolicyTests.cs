using Maps.Api.Integrations;
using System.Text.Json;
using Xunit;

namespace Maps.Api.Tests;

public class MultiSourceTargetPolicyTests
{
    const string A = "00000000-0000-4000-8000-000000000001";
    const string B = "00000000-0000-4000-8000-000000000002";
    const string C = "00000000-0000-4000-8000-000000000003";
    static readonly (string TableId, string ColumnId, string TermId)[] Columns =
        [("TB_TARGET", "COL_A", ""), ("TB_TARGET", "COL_B", "")];
    static readonly Stage12SourceBinding[] Sources =
        [new("fabric_bronze", A, A, new string('a',64), "FABRIC_BRONZE", "SRC_A"),
         new("fabric_bronze", B, B, new string('b',64), "FABRIC_BRONZE", "SRC_B")];
    static readonly Stage12TableSourceBinding[] Links = [new("TB_TARGET", A), new("TB_TARGET", B)];
    static readonly Stage12DesignColumnSource[] Provenance =
        [new("TB_TARGET", "COL_A", A, "ID", 1), new("TB_TARGET", "COL_B", B, "ID", 1)];
    static Stage12TargetPolicy ValidPolicy() => new(null,null,Sources,Links,Provenance);
    static bool Valid(Stage12TargetPolicy policy) => Stage12TargetPolicyValidator.Valid(policy,Columns,Array.Empty<TargetKeySelection>());
    static SourceJoinEdge Edge(string fileId) => new(fileId, new("ID", 1), new("ID", 1), "LEFT", "N:1");
    static SourceJoinPlan Join(params SourceJoinEdge[] edges) => new(SourceJoinPlan.Version, A, "exact", edges);

    [Fact]
    public void SharedFabricJoinFixturePreservesPositionsAndEdgeOrder()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "Fixtures", "source_join.json");
        var join = JsonSerializer.Deserialize<SourceJoinPlan>(File.ReadAllText(path), new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        Assert.True(join.IsValid([.. Sources, Sources[1] with { FileId = C }]));
        Assert.Equal([B, C], join.Edges.Select(edge => edge.ReferenceFileId));
        Assert.All(join.Edges, edge => Assert.Equal(new SourceJoinKey("ID", 1), edge.ReferenceKey));
    }

    [Fact] public void SameColumnNameInDifferentFilesIsAllowed() => Assert.True(Valid(ValidPolicy()));
    [Fact] public void LegacySingleSourceRemainsValid() => Assert.True(Valid(new(null,null,[Sources[0]],[Links[0]])));
    [Fact] public void MultiSourceRequiresColumnProvenance() => Assert.False(Valid(ValidPolicy() with { DesignColumnSources = null }));
    [Fact] public void DuplicateTableFileLinkIsRejected() => Assert.False(Valid(ValidPolicy() with { TableSources = [Links[0],Links[0]] }));
    [Fact] public void DuplicateTargetColumnIsRejected() => Assert.False(Valid(ValidPolicy() with { DesignColumnSources = [Provenance[0],Provenance[1] with { TargetColumnId = "COL_A" }] }));
    [Fact] public void UnboundSourceIsRejected() => Assert.False(Valid(ValidPolicy() with { DesignColumnSources = [Provenance[0],Provenance[1] with { FileId = A }] }));
    [Fact] public void MissingSourceColumnPositionIsRejected() => Assert.False(Valid(ValidPolicy() with { DesignColumnSources = [Provenance[0],Provenance[1] with { SourceColumnPosition = 0 }] }));

    [Fact]
    public void JoinCanUseAnInputWithoutAnyTargetColumns()
    {
        var policy = ValidPolicy() with
        {
            Sources = [.. Sources, Sources[1] with { FileId = C, TableId = C, SourceTable = "SRC_C" }],
            TableSources = [.. Links, new("TB_TARGET", C)],
            Join = Join(Edge(B), Edge(C) with { Kind = "INNER", Cardinality = "1:1" }),
        };
        Assert.True(Valid(policy));
        Assert.False(Valid(policy with { Join = Join(Edge(B)) }));
        Assert.False(Valid(policy with { Join = Join(Edge(B), Edge(B)) }));
    }

    [Fact]
    public void RejectsUnsupportedJoinSemantics()
    {
        Assert.False(Valid(ValidPolicy() with { Join = Join(Edge(A)) }));
        Assert.False(Valid(ValidPolicy() with { Join = Join(Edge(C)) }));
        Assert.False(Valid(ValidPolicy() with { Join = Join(Edge(B) with { Kind = "CROSS" }) }));
        Assert.False(Valid(ValidPolicy() with { Join = Join(Edge(B) with { Cardinality = "N:M" }) }));
        Assert.False(Valid(ValidPolicy() with { Join = Join(Edge(B) with { BaseKey = new("ID", 0) }) }));
        Assert.False(Valid(ValidPolicy() with { Join = Join(Edge(B)) with { Comparison = "trim" } }));
        Assert.False(Valid(ValidPolicy() with { Join = Join(Edge(B)) with { SchemaVersion = "unknown" } }));
        Assert.False(Valid(new(null, null, [Sources[0]], [Links[0]], Join: Join(Edge(B)))));
    }
}
