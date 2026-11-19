// 2026-11-04(수) [DB 스키마 초안 v0.1]에 맞춰 DbContext 추가
using Maps.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Data;

public class MapsDbContext(DbContextOptions<MapsDbContext> options) : DbContext(options)
{
    public DbSet<Company> Companies => Set<Company>();
    public DbSet<CompanyContact> CompanyContacts => Set<CompanyContact>();
    public DbSet<CompanyPassword> CompanyPasswords => Set<CompanyPassword>();

    // 2026-11-04(수) [배치 · 파일 · 결정 이력 추가]로 테이블 등록
    public DbSet<Batch> Batches => Set<Batch>();
    public DbSet<BatchFile> BatchFiles => Set<BatchFile>();
    public DbSet<Decision> Decisions => Set<Decision>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Company>(e =>
        {
            e.HasIndex(x => x.Name).IsUnique();
            e.Property(x => x.Name).HasMaxLength(100);
            e.Property(x => x.BizNo).HasMaxLength(12).IsUnicode(false);
            e.Property(x => x.Memo).HasMaxLength(500);
            // 2026-11-18(수) [한 Entra 계정이 두 회원사에 연결되면 로그인한 회원사를 정할 수 없어서] object id에 고유 인덱스 추가 (연결 안 된 행은 제외)
            e.Property(x => x.EntraUpn).HasMaxLength(256);
            e.HasIndex(x => x.EntraObjectId).IsUnique().HasFilter("[EntraObjectId] IS NOT NULL");
            e.HasMany(x => x.Contacts).WithOne().HasForeignKey(x => x.CompanyId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Password).WithOne().HasForeignKey<CompanyPassword>(x => x.CompanyId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<Batch>(e =>
        {
            e.HasIndex(x => x.RunId).IsUnique();
            e.Property(x => x.RunId).HasMaxLength(30).IsUnicode(false);
            // 2026-11-16(월) [Fabric 실행 ID(GUID)를 저장하려고] FabricRunId 열 길이 지정
            e.Property(x => x.FabricRunId).HasMaxLength(64).IsUnicode(false);
            // 2026-11-19(목) [프로파일링 · DQ 파이프라인 실행 ID를 저장하려고] ProfilingRunId 열 길이 지정
            e.Property(x => x.ProfilingRunId).HasMaxLength(64).IsUnicode(false);
            e.HasMany(x => x.Files).WithOne().HasForeignKey(x => x.BatchId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<Decision>().HasIndex(x => x.BatchId);
        b.Entity<CompanyPassword>().HasKey(x => x.CompanyId);
    }
}
