using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Maps.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddMappingApproval : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "MappingApprovals",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    DecisionId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    BatchId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    SourceSystemId = table.Column<string>(type: "nvarchar(128)", maxLength: 128, nullable: false),
                    SourceTableId = table.Column<string>(type: "nvarchar(128)", maxLength: 128, nullable: false),
                    SourceColumnId = table.Column<string>(type: "nvarchar(128)", maxLength: 128, nullable: false),
                    TargetTableId = table.Column<string>(type: "nvarchar(128)", maxLength: 128, nullable: true),
                    TargetColumnId = table.Column<string>(type: "nvarchar(128)", maxLength: 128, nullable: true),
                    SelectionKind = table.Column<string>(type: "varchar(20)", unicode: false, maxLength: 20, nullable: false),
                    OverrideReason = table.Column<string>(type: "nvarchar(500)", maxLength: 500, nullable: true),
                    MappingType = table.Column<string>(type: "varchar(20)", unicode: false, maxLength: 20, nullable: true),
                    ProcessType = table.Column<string>(type: "varchar(20)", unicode: false, maxLength: 20, nullable: true),
                    TransformationRule = table.Column<string>(type: "nvarchar(256)", maxLength: 256, nullable: true),
                    CodeMappingRule = table.Column<string>(type: "nvarchar(256)", maxLength: 256, nullable: true),
                    ResultVersion = table.Column<string>(type: "varchar(64)", unicode: false, maxLength: 64, nullable: false),
                    ResultFingerprint = table.Column<string>(type: "varchar(128)", unicode: false, maxLength: 128, nullable: false),
                    TargetVersion = table.Column<string>(type: "varchar(64)", unicode: false, maxLength: 64, nullable: false),
                    TargetFingerprint = table.Column<string>(type: "varchar(128)", unicode: false, maxLength: 128, nullable: false),
                    RequestedBy = table.Column<string>(type: "nvarchar(256)", maxLength: 256, nullable: false),
                    RequestId = table.Column<string>(type: "varchar(64)", unicode: false, maxLength: 64, nullable: false),
                    BulkDecisionId = table.Column<Guid>(type: "uniqueidentifier", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MappingApprovals", x => x.Id);
                    table.ForeignKey(
                        name: "FK_MappingApprovals_Decisions_DecisionId",
                        column: x => x.DecisionId,
                        principalTable: "Decisions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_MappingApprovals_BatchId_RequestedBy_RequestId",
                table: "MappingApprovals",
                columns: new[] { "BatchId", "RequestedBy", "RequestId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_MappingApprovals_BatchId_SourceSystemId_SourceTableId_SourceColumnId",
                table: "MappingApprovals",
                columns: new[] { "BatchId", "SourceSystemId", "SourceTableId", "SourceColumnId" });

            migrationBuilder.CreateIndex(
                name: "IX_MappingApprovals_BulkDecisionId",
                table: "MappingApprovals",
                column: "BulkDecisionId");

            migrationBuilder.CreateIndex(
                name: "IX_MappingApprovals_DecisionId",
                table: "MappingApprovals",
                column: "DecisionId",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "MappingApprovals");
        }
    }
}
