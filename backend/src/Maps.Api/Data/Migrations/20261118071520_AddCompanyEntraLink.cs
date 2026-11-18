using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Maps.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddCompanyEntraLink : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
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

            migrationBuilder.CreateIndex(
                name: "IX_Companies_EntraObjectId",
                table: "Companies",
                column: "EntraObjectId",
                unique: true,
                filter: "[EntraObjectId] IS NOT NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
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
    }
}
