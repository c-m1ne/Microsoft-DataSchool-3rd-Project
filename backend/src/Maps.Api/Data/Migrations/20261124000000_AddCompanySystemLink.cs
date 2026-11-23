// 2026-11-24(화) [팀장님 지시: 시스템 연동 회원사는 파이프라인으로 데이터를 가져오게 해서] 회원사에 연동 여부 · 파이프라인 이름, 제출에 가져오기 실행 정보 열 추가
using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Maps.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddCompanySystemLink : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "SystemLinked",
                table: "Companies",
                type: "bit",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "PipelineName",
                table: "Companies",
                type: "nvarchar(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ImportPipelineId",
                table: "Batches",
                type: "varchar(64)",
                unicode: false,
                maxLength: 64,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ImportRunId",
                table: "Batches",
                type: "varchar(64)",
                unicode: false,
                maxLength: 64,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "ImportStartedAt",
                table: "Batches",
                type: "datetime2",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "SystemLinked", table: "Companies");
            migrationBuilder.DropColumn(name: "PipelineName", table: "Companies");
            migrationBuilder.DropColumn(name: "ImportPipelineId", table: "Batches");
            migrationBuilder.DropColumn(name: "ImportRunId", table: "Batches");
            migrationBuilder.DropColumn(name: "ImportStartedAt", table: "Batches");
        }
    }
}
