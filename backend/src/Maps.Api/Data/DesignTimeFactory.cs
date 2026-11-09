// 2026-11-05(목) [마이그레이션을 DB 연결 없이 SQL Server용으로 만들기 위해] 설계 시점 팩터리 추가
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace Maps.Api.Data;

public class DesignTimeFactory : IDesignTimeDbContextFactory<MapsDbContext>
{
    public MapsDbContext CreateDbContext(string[] args)
    {
        var conn = Environment.GetEnvironmentVariable("ConnectionStrings__Maps") ?? "Server=localhost;Database=MapsDesign;Trusted_Connection=True;";
        return new MapsDbContext(new DbContextOptionsBuilder<MapsDbContext>().UseSqlServer(conn).Options);
    }
}
