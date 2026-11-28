// 2026-11-28(Sat) [Gold has a separate Fabric claim] persist its dispatch and authoritative result.
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Maps.Api.Data.Migrations;

[DbContext(typeof(MapsDbContext))]
[Migration("20261128160000_AddGoldLoadDispatch")]
public sealed class AddGoldLoadDispatch : Migration
{
    const string Table = "MappingExecutionReleases";

    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<Guid>("GoldMappingRunId", Table, "uniqueidentifier", nullable: true);
        migrationBuilder.AddColumn<Guid>("GoldDispatchId", Table, "uniqueidentifier", nullable: true);
        migrationBuilder.AddColumn<Guid>("GoldClaimId", Table, "uniqueidentifier", nullable: true);
        migrationBuilder.AddColumn<string>("GoldFabricJobId", Table, "varchar(64)", unicode: false, maxLength: 64, nullable: true);
        migrationBuilder.AddColumn<string>("GoldStatus", Table, "varchar(32)", unicode: false, maxLength: 32, nullable: true);
        migrationBuilder.AddColumn<string>("GoldCode", Table, "varchar(96)", unicode: false, maxLength: 96, nullable: true);
        migrationBuilder.AddColumn<DateTime>("GoldCompletedAt", Table, "datetime2", nullable: true);
        migrationBuilder.AddColumn<long>("JoinBaseRows", Table, "bigint", nullable: true);
        migrationBuilder.AddColumn<long>("JoinOutputRows", Table, "bigint", nullable: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        foreach (var column in new[] { "GoldMappingRunId", "GoldDispatchId", "GoldClaimId",
            "GoldFabricJobId", "GoldStatus", "GoldCode", "GoldCompletedAt", "JoinBaseRows", "JoinOutputRows" })
            migrationBuilder.DropColumn(column, Table);
    }
}
