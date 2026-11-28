using Maps.Api.Integrations;
using Xunit;

namespace Maps.Api.Tests;

public class MultiSourceTargetPolicyTests
{
    const string A = "00000000-0000-4000-8000-000000000001";
    const string B = "00000000-0000-4000-8000-000000000002";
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

    [Fact] public void SameColumnNameInDifferentFilesIsAllowed() => Assert.True(Valid(ValidPolicy()));
    [Fact] public void LegacySingleSourceRemainsValid() => Assert.True(Valid(new(null,null,[Sources[0]],[Links[0]])));
    [Fact] public void MultiSourceRequiresColumnProvenance() => Assert.False(Valid(ValidPolicy() with { DesignColumnSources = null }));
    [Fact] public void DuplicateTableFileLinkIsRejected() => Assert.False(Valid(ValidPolicy() with { TableSources = [Links[0],Links[0]] }));
    [Fact] public void DuplicateTargetColumnIsRejected() => Assert.False(Valid(ValidPolicy() with { DesignColumnSources = [Provenance[0],Provenance[1] with { TargetColumnId = "COL_A" }] }));
    [Fact] public void UnboundSourceIsRejected() => Assert.False(Valid(ValidPolicy() with { DesignColumnSources = [Provenance[0],Provenance[1] with { FileId = A }] }));
    [Fact] public void MissingSourceColumnPositionIsRejected() => Assert.False(Valid(ValidPolicy() with { DesignColumnSources = [Provenance[0],Provenance[1] with { SourceColumnPosition = 0 }] }));
}
