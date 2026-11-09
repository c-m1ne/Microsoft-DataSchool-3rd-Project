using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Maps.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class RemoveTeams : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // 2026-11-09(월) [팀 ID로 저장된 옛 배치는 회원사 ID로 바꿀 수 없어서] 개발 DB의 배치 데이터를 비우도록 수정
            migrationBuilder.Sql("DELETE FROM Decisions; DELETE FROM BatchFiles; DELETE FROM Batches;");

            migrationBuilder.DropTable(
                name: "CompanyTeams");

            migrationBuilder.RenameColumn(
                name: "CompanyTeamId",
                table: "Batches",
                newName: "CompanyId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.RenameColumn(
                name: "CompanyId",
                table: "Batches",
                newName: "CompanyTeamId");

            migrationBuilder.CreateTable(
                name: "CompanyTeams",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    CompanyId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Description = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    Name = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    Owner = table.Column<string>(type: "nvarchar(max)", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_CompanyTeams", x => x.Id);
                    table.ForeignKey(
                        name: "FK_CompanyTeams_Companies_CompanyId",
                        column: x => x.CompanyId,
                        principalTable: "Companies",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_CompanyTeams_CompanyId",
                table: "CompanyTeams",
                column: "CompanyId");
        }
    }
}
