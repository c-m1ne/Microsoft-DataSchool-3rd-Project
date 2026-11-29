// 2026-11-29(일) [Gold 테이블을 대상 DB로 내보내려고] ExportTargets · BatchExports 테이블 추가
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Maps.Api.Data.Migrations;

[DbContext(typeof(MapsDbContext))]
[Migration("20261129100000_AddExportTargets")]
public sealed class AddExportTargets : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable("ExportTargets", t => new
        {
            Id = t.Column<Guid>("uniqueidentifier", nullable: false),
            Name = t.Column<string>("nvarchar(100)", maxLength: 100, nullable: false),
            Service = t.Column<string>("nvarchar(100)", maxLength: 100, nullable: false),
            Engine = t.Column<string>("varchar(20)", unicode: false, maxLength: 20, nullable: false),
            DatabaseName = t.Column<string>("nvarchar(128)", maxLength: 128, nullable: false),
            FabricPipelineId = t.Column<Guid>("uniqueidentifier", nullable: false),
            Archived = t.Column<bool>("bit", nullable: false),
            CreatedAt = t.Column<DateTime>("datetime2", nullable: false),
            CreatedBy = t.Column<string>("nvarchar(256)", maxLength: 256, nullable: false),
        }, constraints: t => t.PrimaryKey("PK_ExportTargets", x => x.Id));

        migrationBuilder.CreateTable("BatchExports", t => new
        {
            Id = t.Column<Guid>("uniqueidentifier", nullable: false),
            BatchId = t.Column<Guid>("uniqueidentifier", nullable: false),
            TargetId = t.Column<Guid>("uniqueidentifier", nullable: false),
            TableName = t.Column<string>("varchar(64)", unicode: false, maxLength: 64, nullable: false),
            Status = t.Column<string>("varchar(20)", unicode: false, maxLength: 20, nullable: false),
            FabricJobId = t.Column<string>("varchar(64)", unicode: false, maxLength: 64, nullable: true),
            FailureCode = t.Column<string>("varchar(64)", unicode: false, maxLength: 64, nullable: true),
            StartedAt = t.Column<DateTime>("datetime2", nullable: false),
            CompletedAt = t.Column<DateTime>("datetime2", nullable: true),
            StartedBy = t.Column<string>("nvarchar(256)", maxLength: 256, nullable: false),
            Version = t.Column<Guid>("uniqueidentifier", nullable: false),
        }, constraints: t => t.PrimaryKey("PK_BatchExports", x => x.Id));

        migrationBuilder.CreateIndex("IX_BatchExports_BatchId_TargetId_TableName", "BatchExports",
            new[] { "BatchId", "TargetId", "TableName" }, unique: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable("BatchExports");
        migrationBuilder.DropTable("ExportTargets");
    }
}
