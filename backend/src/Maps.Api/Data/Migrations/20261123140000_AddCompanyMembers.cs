// 2026-11-23(월) [한 Entra 계정이 여러 회원사에 속하고 한 회원사에 계정이 여러 개일 수 있어서] CompanyMembers 표를 만들고 기존 회원사당 계정 1개를 옮긴 뒤 Companies의 계정 컬럼을 제거
using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Maps.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddCompanyMembers : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "CompanyMembers",
                columns: table => new
                {
                    CompanyId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    EntraObjectId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    AddedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    Upn = table.Column<string>(type: "nvarchar(256)", maxLength: 256, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_CompanyMembers", x => new { x.CompanyId, x.EntraObjectId });
                    table.ForeignKey(
                        name: "FK_CompanyMembers_Companies_CompanyId",
                        column: x => x.CompanyId,
                        principalTable: "Companies",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_CompanyMembers_EntraObjectId",
                table: "CompanyMembers",
                column: "EntraObjectId");

            // 기존에 연결해 둔 계정(회원사당 1개)을 새 표로 옮긴다
            migrationBuilder.Sql(
                "INSERT INTO CompanyMembers (CompanyId, EntraObjectId, Upn, AddedAt) " +
                "SELECT Id, EntraObjectId, COALESCE(EntraUpn, N''), SYSUTCDATETIME() FROM Companies WHERE EntraObjectId IS NOT NULL");

            migrationBuilder.DropIndex(
                name: "IX_Companies_EntraObjectId",
                table: "Companies");

            migrationBuilder.DropColumn(
                name: "EntraObjectId",
                table: "Companies");

            migrationBuilder.DropColumn(
                name: "EntraUpn",
                table: "Companies");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "EntraObjectId",
                table: "Companies",
                type: "uniqueidentifier",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "EntraUpn",
                table: "Companies",
                type: "nvarchar(256)",
                maxLength: 256,
                nullable: true);

            // 회원사당 계정이 하나였던 때로 되돌리므로 계정이 여럿이면 가장 먼저 연결한 하나만 남는다.
            // 한 계정이 여러 회원사에 속해 있으면 아래 고유 인덱스를 만들 수 없어서 되돌리기 전에 정리해야 한다.
            migrationBuilder.Sql(
                "UPDATE c SET c.EntraObjectId = m.EntraObjectId, c.EntraUpn = m.Upn FROM Companies c " +
                "CROSS APPLY (SELECT TOP 1 EntraObjectId, Upn FROM CompanyMembers WHERE CompanyId = c.Id ORDER BY AddedAt, Upn) m");

            migrationBuilder.CreateIndex(
                name: "IX_Companies_EntraObjectId",
                table: "Companies",
                column: "EntraObjectId",
                unique: true,
                filter: "[EntraObjectId] IS NOT NULL");

            migrationBuilder.DropTable(
                name: "CompanyMembers");
        }
    }
}
