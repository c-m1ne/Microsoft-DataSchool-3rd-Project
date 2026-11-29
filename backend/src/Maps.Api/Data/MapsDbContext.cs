// 2026-11-04(수) [DB 스키마 초안 v0.1]에 맞춰 DbContext 추가
using Maps.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Data;

public class MapsDbContext(DbContextOptions<MapsDbContext> options) : DbContext(options)
{
    public DbSet<Company> Companies => Set<Company>();
    public DbSet<CompanyContact> CompanyContacts => Set<CompanyContact>();
    public DbSet<CompanyPassword> CompanyPasswords => Set<CompanyPassword>();
    // 2026-11-23(월) [한 사람이 여러 회원사에 속하도록] CompanyMembers 테이블 등록
    public DbSet<CompanyMember> CompanyMembers => Set<CompanyMember>();

    // 2026-11-04(수) [배치 · 파일 · 결정 이력 추가]로 테이블 등록
    public DbSet<Batch> Batches => Set<Batch>();
    public DbSet<BatchFile> BatchFiles => Set<BatchFile>();
    public DbSet<Decision> Decisions => Set<Decision>();
    // 2026-11-22(일) [매핑 승인 내용을 구조화해 저장하려고] MappingApprovals 테이블 등록
    public DbSet<MappingApproval> MappingApprovals => Set<MappingApproval>();
    // 2026-11-24(Tue) [AI recommendation results need an immutable per-batch version pin] registered MappingResultRecords table
    public DbSet<MappingResultRecord> MappingResultRecords => Set<MappingResultRecord>();
    public DbSet<MappingExecutionRelease> MappingExecutionReleases => Set<MappingExecutionRelease>();
    // 2026-11-29(일) [Gold 테이블을 대상 DB로 내보내려고] ExportTargets · BatchExports 테이블 등록
    public DbSet<ExportTarget> ExportTargets => Set<ExportTarget>();
    public DbSet<BatchExport> BatchExports => Set<BatchExport>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Company>(e =>
        {
            e.HasIndex(x => x.Name).IsUnique();
            e.Property(x => x.Name).HasMaxLength(100);
            e.Property(x => x.BizNo).HasMaxLength(12).IsUnicode(false);
            e.Property(x => x.Memo).HasMaxLength(500);
            // 2026-11-24(화) [시스템 연동 회원사가 실행할 파이프라인 이름을 저장하려고] PipelineName 열 길이 지정
            e.Property(x => x.PipelineName).HasMaxLength(200);
            e.HasMany(x => x.Members).WithOne().HasForeignKey(x => x.CompanyId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Contacts).WithOne().HasForeignKey(x => x.CompanyId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Password).WithOne().HasForeignKey<CompanyPassword>(x => x.CompanyId).OnDelete(DeleteBehavior.Cascade);
        });
        // 2026-11-23(월) [한 사람이 여러 회원사에 속하도록] 회원사와 계정의 쌍을 키로 두고, 로그인 때 계정으로 회원사를 찾으므로 object id에 인덱스 추가
        b.Entity<CompanyMember>(e =>
        {
            e.HasKey(x => new { x.CompanyId, x.EntraObjectId });
            e.Property(x => x.Upn).HasMaxLength(256);
            e.HasIndex(x => x.EntraObjectId);
        });
        b.Entity<Batch>(e =>
        {
            e.HasIndex(x => x.RunId).IsUnique();
            e.Property(x => x.RunId).HasMaxLength(30).IsUnicode(false);
            // 2026-11-16(월) [Fabric 실행 ID(GUID)를 저장하려고] FabricRunId 열 길이 지정
            e.Property(x => x.FabricRunId).HasMaxLength(64).IsUnicode(false);
            // 2026-11-19(목) [프로파일링 · DQ 파이프라인 실행 ID를 저장하려고] ProfilingRunId 열 길이 지정
            e.Property(x => x.ProfilingRunId).HasMaxLength(64).IsUnicode(false);
            // 2026-11-24(화) [가져오기 실행 ID(GUID)를 저장하려고] ImportPipelineId · ImportRunId 열 길이 지정
            e.Property(x => x.ImportPipelineId).HasMaxLength(64).IsUnicode(false);
            e.Property(x => x.ImportRunId).HasMaxLength(64).IsUnicode(false);
            // 2026-11-25(수) [종료 후 데이터 삭제 방식을 저장하려고] DataDeleteMode 열 길이 지정
            e.Property(x => x.DataDeleteMode).HasMaxLength(40).IsUnicode(false);
            e.HasMany(x => x.Files).WithOne().HasForeignKey(x => x.BatchId).OnDelete(DeleteBehavior.Cascade);
        });
        // 2026-11-25(수) [Bronze 삭제 실행 정보를 파일마다 저장하려고] 삭제 실행 ID · 상태 · 실패 사유 열 길이 지정
        b.Entity<BatchFile>(e =>
        {
            e.Property(x => x.DeleteRunId).HasMaxLength(64).IsUnicode(false);
            e.Property(x => x.DeleteStatus).HasMaxLength(20).IsUnicode(false);
            e.Property(x => x.DeleteFailure).HasMaxLength(1000);
        });
        b.Entity<Decision>().HasIndex(x => x.BatchId);
        // 2026-11-29(일) [같은 배치 · 대상 · 테이블을 두 번 내보내지 못하게 DB에서도 막으려고] 세 값의 쌍에 유일 인덱스와 동시 변경 토큰 추가
        b.Entity<ExportTarget>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(100);
            e.Property(x => x.Service).HasMaxLength(100);
            e.Property(x => x.Engine).HasMaxLength(20).IsUnicode(false);
            e.Property(x => x.DatabaseName).HasMaxLength(128);
            e.Property(x => x.CreatedBy).HasMaxLength(256);
        });
        b.Entity<BatchExport>(e =>
        {
            e.HasIndex(x => new { x.BatchId, x.TargetId, x.TableName }).IsUnique();
            e.Property(x => x.TableName).HasMaxLength(64).IsUnicode(false);
            e.Property(x => x.Status).HasMaxLength(20).IsUnicode(false);
            e.Property(x => x.FabricJobId).HasMaxLength(64).IsUnicode(false);
            e.Property(x => x.FailureCode).HasMaxLength(64).IsUnicode(false);
            e.Property(x => x.StartedBy).HasMaxLength(256);
            e.Property(x => x.Version).IsConcurrencyToken();
        });
        // 2026-11-22(일) [같은 컬럼의 중복 결정과 같은 요청 재전송을 DB에서도 막으려고] 매핑 승인 테이블 제약 추가
        b.Entity<MappingApproval>(e =>
        {
            e.HasIndex(x => x.DecisionId).IsUnique();
            e.HasIndex(x => x.BulkDecisionId);
            e.HasIndex(x => new { x.BatchId, x.SourceSystemId, x.SourceTableId, x.SourceColumnId });
            e.HasIndex(x => new { x.BatchId, x.RequestedBy, x.RequestId }).IsUnique();
            foreach (var c in new[] { nameof(MappingApproval.SourceSystemId), nameof(MappingApproval.SourceTableId), nameof(MappingApproval.SourceColumnId), nameof(MappingApproval.TargetTableId), nameof(MappingApproval.TargetColumnId) })
                e.Property(c).HasMaxLength(128);
            e.Property(x => x.SelectionKind).HasMaxLength(20).IsUnicode(false);
            e.Property(x => x.OverrideReason).HasMaxLength(500);
            e.Property(x => x.MappingType).HasMaxLength(20).IsUnicode(false);
            e.Property(x => x.ProcessType).HasMaxLength(20).IsUnicode(false);
            e.Property(x => x.TransformationRule).HasMaxLength(256);
            e.Property(x => x.CodeMappingRule).HasMaxLength(256);
            e.Property(x => x.ResultVersion).HasMaxLength(64).IsUnicode(false);
            e.Property(x => x.ResultFingerprint).HasMaxLength(128).IsUnicode(false);
            e.Property(x => x.TargetVersion).HasMaxLength(64).IsUnicode(false);
            e.Property(x => x.TargetFingerprint).HasMaxLength(128).IsUnicode(false);
            e.Property(x => x.RequestedBy).HasMaxLength(256);
            e.Property(x => x.RequestId).HasMaxLength(64).IsUnicode(false);
            e.HasOne<Decision>().WithOne().HasForeignKey<MappingApproval>(x => x.DecisionId).OnDelete(DeleteBehavior.Restrict);
        });
        // 2026-11-24(Tue) [one result version per batch and one registration per pipeline request] added unique indexes and column limits
        b.Entity<MappingResultRecord>(e =>
        {
            e.HasIndex(x => new { x.BatchId, x.Sequence }).IsUnique();
            e.HasIndex(x => new { x.BatchId, x.ResultVersion }).IsUnique();
            e.HasIndex(x => new { x.BatchId, x.RequestId }).IsUnique();
            e.HasIndex(x => new { x.BatchId, x.SourceFileId, x.TargetVersion, x.Sequence });
            foreach (var c in new[] { nameof(MappingResultRecord.ResultVersion), nameof(MappingResultRecord.RequestId), nameof(MappingResultRecord.PipelineBatchId), nameof(MappingResultRecord.TargetVersion), nameof(MappingResultRecord.ResultFingerprint), nameof(MappingResultRecord.TargetFingerprint), nameof(MappingResultRecord.StructureFingerprint) })
                e.Property(c).HasMaxLength(64).IsUnicode(false);
            e.Property(x => x.ObjectKey).HasMaxLength(512).IsUnicode(false);
            e.Property(x => x.RegisteredBy).HasMaxLength(256);
        });
        b.Entity<MappingExecutionRelease>(e =>
        {
            e.HasIndex(x => new { x.BatchId, x.InputDigest }).IsUnique();
            e.HasIndex(x => x.ActiveBatchId).IsUnique().HasFilter("[ActiveBatchId] IS NOT NULL");
            e.Property(x => x.Version).IsConcurrencyToken();
            e.Property(x => x.InputDigest).HasMaxLength(64).IsUnicode(false);
            e.Property(x => x.PackageSha256).HasMaxLength(64).IsUnicode(false);
            e.Property(x => x.PackageUri).HasMaxLength(1024).IsUnicode(false);
            e.Property(x => x.FabricJobId).HasMaxLength(64).IsUnicode(false);
            e.Property(x => x.ExecutionStatus).HasMaxLength(32).IsUnicode(false);
            e.Property(x => x.PreparationCode).HasMaxLength(512).IsUnicode(false);
            e.Property(x => x.ExecutionCode).HasMaxLength(96).IsUnicode(false);
            e.Property(x => x.GoldFabricJobId).HasMaxLength(64).IsUnicode(false);
            e.Property(x => x.GoldStatus).HasMaxLength(32).IsUnicode(false);
            e.Property(x => x.GoldCode).HasMaxLength(96).IsUnicode(false);
        });
        b.Entity<CompanyPassword>().HasKey(x => x.CompanyId);
    }
}
