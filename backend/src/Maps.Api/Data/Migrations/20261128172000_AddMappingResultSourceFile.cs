using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Maps.Api.Data.Migrations;

[DbContext(typeof(MapsDbContext))]
[Migration("20261128172000_AddMappingResultSourceFile")]
public sealed class AddMappingResultSourceFile : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<Guid>("SourceFileId", "MappingResultRecords", nullable: true);
        migrationBuilder.CreateIndex("IX_MappingResultRecords_BatchId_SourceFileId_TargetVersion_Sequence",
            "MappingResultRecords", new[] { "BatchId", "SourceFileId", "TargetVersion", "Sequence" });
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropIndex("IX_MappingResultRecords_BatchId_SourceFileId_TargetVersion_Sequence", "MappingResultRecords");
        migrationBuilder.DropColumn("SourceFileId", "MappingResultRecords");
    }
}
