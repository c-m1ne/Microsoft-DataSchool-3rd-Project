using Maps.Api.Endpoints;
using Xunit;

namespace Maps.Api.Tests;

public class MappingCustomerContextTests
{
    private static readonly MappingContextScope[] Scopes =
        [new("file-a", "r1", ["CODE", "OTHER"]), new("file-b", "r2", ["CODE"])];

    [Fact]
    public void Valid_context_is_attached_only_to_the_matching_source()
    {
        MappingColumnContext[] input = [new("file-a", "r1", "CODE", "Synthetic metadata", "Synthetic definition")];
        var rows = MappingCustomerContext.Validate(input, Scopes);
        Assert.NotNull(rows);
        var candidate = new MappingAiSource("column-1", "CODE", "string");
        Assert.Equal("Synthetic metadata", MappingCustomerContext.Attach(candidate, "file-a", "CODE", rows).CustomerMetadata);
        Assert.Equal("Synthetic definition", MappingCustomerContext.Attach(candidate, "file-a", "CODE", rows).BusinessDefinition);
        Assert.Null(MappingCustomerContext.Attach(candidate, "file-b", "CODE", rows).CustomerMetadata);
        Assert.Null(MappingCustomerContext.Attach(candidate, "file-a", "OTHER", rows).BusinessDefinition);
    }

    [Theory]
    [InlineData("file-c", "r1", "CODE")]
    [InlineData("file-a", "r2", "CODE")]
    [InlineData("file-a", "r1", "UNKNOWN")]
    public void Invalid_source_binding_is_rejected(string file, string revision, string name)
    {
        Assert.Null(MappingCustomerContext.Validate([new(file, revision, name, "Synthetic", null)], Scopes));
    }

    [Fact]
    public void Duplicate_ambiguous_and_invalid_descriptions_are_rejected()
    {
        var row = new MappingColumnContext("file-a", "r1", "CODE", "Synthetic", null);
        Assert.Null(MappingCustomerContext.Validate([row, row], Scopes));
        Assert.Null(MappingCustomerContext.Validate([row], [new("file-a", "r1", ["CODE", "CODE"])]));
        Assert.Null(MappingCustomerContext.Validate([row with { CustomerMetadata = new string('x', 241) }], Scopes));
        Assert.Null(MappingCustomerContext.Validate([row with { CustomerMetadata = "Line\nBreak" }], Scopes));
        Assert.Null(MappingCustomerContext.Validate([row with { CustomerMetadata = "010-0000-0000" }], Scopes));
        Assert.Empty(MappingCustomerContext.Validate([], Scopes)!);
    }
}
