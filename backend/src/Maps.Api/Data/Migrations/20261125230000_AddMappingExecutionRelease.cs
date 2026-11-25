using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Maps.Api.Data.Migrations;

[DbContext(typeof(MapsDbContext))]
[Migration("20261125230000_AddMappingExecutionRelease")]
public sealed class AddMappingExecutionRelease : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "MappingExecutionReleases",
            columns: table => new
            {
                    ActivatedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                    ActivatedBy = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    ActiveBatchId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    ApprovedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                    ApprovedBy = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    BatchId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    ClaimId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    ClaimedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                    CompletedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    CustomerId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    DispatchId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    DispatchedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                    DispatchedBy = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    ExecutionCode = table.Column<string>(type: "varchar(96)", unicode: false, maxLength: 96, nullable: true),
                    ExecutionStatus = table.Column<string>(type: "varchar(32)", unicode: false, maxLength: 32, nullable: true),
                    FabricJobId = table.Column<string>(type: "varchar(64)", unicode: false, maxLength: 64, nullable: true),
                    FileId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    InputDigest = table.Column<string>(type: "varchar(64)", unicode: false, maxLength: 64, nullable: false),
                    InputJson = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    PackageSha256 = table.Column<string>(type: "varchar(64)", unicode: false, maxLength: 64, nullable: true),
                    PackageUri = table.Column<string>(type: "varchar(1024)", unicode: false, maxLength: 1024, nullable: true),
                    PreparationCode = table.Column<string>(type: "varchar(512)", unicode: false, maxLength: 512, nullable: true),
                    PreparedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                    RevokedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                    RevokedBy = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    Version = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
            },
            constraints: table => table.PrimaryKey("PK_MappingExecutionReleases", row => row.Id));

        migrationBuilder.CreateIndex("IX_MappingExecutionReleases_BatchId_InputDigest",
            "MappingExecutionReleases", new[] { "BatchId", "InputDigest" }, unique: true);
        migrationBuilder.CreateIndex("IX_MappingExecutionReleases_ActiveBatchId",
            "MappingExecutionReleases", "ActiveBatchId", unique: true, filter: "[ActiveBatchId] IS NOT NULL");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable("MappingExecutionReleases");
    }
}
