// 2026-11-24(Tue) [AI recommendation results need an immutable per-batch version pin] added MappingResultRecords table
using System;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Maps.Api.Data.Migrations
{
    [DbContext(typeof(MapsDbContext))]
    [Migration("20261124120000_AddMappingResultRecords")]
    public partial class AddMappingResultRecords : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "MappingResultRecords",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    BatchId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Sequence = table.Column<int>(type: "int", nullable: false),
                    ResultVersion = table.Column<string>(type: "varchar(64)", unicode: false, maxLength: 64, nullable: false),
                    ResultFingerprint = table.Column<string>(type: "varchar(64)", unicode: false, maxLength: 64, nullable: false),
                    RequestId = table.Column<string>(type: "varchar(64)", unicode: false, maxLength: 64, nullable: false),
                    PipelineBatchId = table.Column<string>(type: "varchar(64)", unicode: false, maxLength: 64, nullable: false),
                    ObjectKey = table.Column<string>(type: "varchar(512)", unicode: false, maxLength: 512, nullable: false),
                    TargetVersion = table.Column<string>(type: "varchar(64)", unicode: false, maxLength: 64, nullable: false),
                    TargetFingerprint = table.Column<string>(type: "varchar(64)", unicode: false, maxLength: 64, nullable: false),
                    StructureFingerprint = table.Column<string>(type: "varchar(64)", unicode: false, maxLength: 64, nullable: false),
                    RegisteredBy = table.Column<string>(type: "nvarchar(256)", maxLength: 256, nullable: false),
                    RegisteredAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MappingResultRecords", x => x.Id);
                });

            migrationBuilder.CreateIndex(name: "IX_MappingResultRecords_BatchId_Sequence", table: "MappingResultRecords", columns: new[] { "BatchId", "Sequence" }, unique: true);
            migrationBuilder.CreateIndex(name: "IX_MappingResultRecords_BatchId_ResultVersion", table: "MappingResultRecords", columns: new[] { "BatchId", "ResultVersion" }, unique: true);
            migrationBuilder.CreateIndex(name: "IX_MappingResultRecords_BatchId_RequestId", table: "MappingResultRecords", columns: new[] { "BatchId", "RequestId" }, unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(name: "MappingResultRecords");
        }
    }
}
