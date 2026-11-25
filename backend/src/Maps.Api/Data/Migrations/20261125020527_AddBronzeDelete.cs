// 2026-11-25(수) [적재 후 프로파일링 전 종료 때 Bronze 데이터까지 지우려고] 파일별 보낸 시각 · Bronze 삭제 실행 정보와 제출의 데이터 삭제 요청 열 추가
using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Maps.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddBronzeDelete : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "DeleteFailure",
                table: "BatchFiles",
                type: "nvarchar(1000)",
                maxLength: 1000,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "DeleteRunId",
                table: "BatchFiles",
                type: "varchar(64)",
                unicode: false,
                maxLength: 64,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "DeleteStatus",
                table: "BatchFiles",
                type: "varchar(20)",
                unicode: false,
                maxLength: 20,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "SentToFabricAt",
                table: "BatchFiles",
                type: "datetime2",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "DataDeleteMode",
                table: "Batches",
                type: "varchar(40)",
                unicode: false,
                maxLength: 40,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "DataDeleteRequestedAt",
                table: "Batches",
                type: "datetime2",
                nullable: true);

            // 이 열이 생기기 전에 적재를 시작한 건은 어떤 파일을 보냈는지 기록이 없어서, 등록된 파일을 모두 시작 시각에 보낸 것으로 채운다 (폴더에 없어 빠졌던 파일이 있었다면 삭제 때 실패로 드러난다)
            migrationBuilder.Sql("EXEC('UPDATE f SET f.SentToFabricAt = b.StartedAt FROM BatchFiles f JOIN Batches b ON b.Id = f.BatchId WHERE b.StartedAt IS NOT NULL')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "DeleteFailure",
                table: "BatchFiles");

            migrationBuilder.DropColumn(
                name: "DeleteRunId",
                table: "BatchFiles");

            migrationBuilder.DropColumn(
                name: "DeleteStatus",
                table: "BatchFiles");

            migrationBuilder.DropColumn(
                name: "SentToFabricAt",
                table: "BatchFiles");

            migrationBuilder.DropColumn(
                name: "DataDeleteMode",
                table: "Batches");

            migrationBuilder.DropColumn(
                name: "DataDeleteRequestedAt",
                table: "Batches");
        }
    }
}
