// 2026-11-04(수) [DB 스키마 초안 v0.1]에 맞춰 DbContext 추가
using Maps.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Data;

public class MapsDbContext(DbContextOptions<MapsDbContext> options) : DbContext(options)
{
    public DbSet<Company> Companies => Set<Company>();
    public DbSet<CompanyContact> CompanyContacts => Set<CompanyContact>();
    public DbSet<CompanyTeam> CompanyTeams => Set<CompanyTeam>();
    public DbSet<CompanyPassword> CompanyPasswords => Set<CompanyPassword>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Company>(e =>
        {
            e.HasIndex(x => x.Name).IsUnique();
            e.Property(x => x.Name).HasMaxLength(100);
            e.Property(x => x.BizNo).HasMaxLength(12).IsUnicode(false);
            e.Property(x => x.Memo).HasMaxLength(500);
            e.HasMany(x => x.Contacts).WithOne().HasForeignKey(x => x.CompanyId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Teams).WithOne().HasForeignKey(x => x.CompanyId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Password).WithOne().HasForeignKey<CompanyPassword>(x => x.CompanyId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<CompanyPassword>().HasKey(x => x.CompanyId);
    }
}
