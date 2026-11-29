// 2026-11-29(일) [Gold 테이블을 Azure SQL · MySQL · PostgreSQL로 내보내려고] 대상 연결(ExportTarget)과 내보내기 기록(BatchExport) 추가
namespace Maps.Api.Domain;

public static class ExportEngines
{
    public const string SqlServer = "sqlserver";
    public const string PostgreSql = "postgresql";
    public const string MySql = "mysql";
    public static readonly string[] All = [SqlServer, PostgreSql, MySql];
}

public static class ExportStatuses
{
    public const string Running = "running";
    public const string Succeeded = "succeeded";
    public const string Failed = "failed";
}

public class ExportTarget
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "";
    public string Service { get; set; } = "";
    public string Engine { get; set; } = "";
    public string DatabaseName { get; set; } = "";
    // 파이프라인마다 대상 연결이 고정돼 있어서(연결 ID를 매개변수로 받는 방식은 확인 안 됨) 대상 하나에 파이프라인 하나를 묶는다
    public Guid FabricPipelineId { get; set; }
    public bool Archived { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public string CreatedBy { get; set; } = "";
}

public class BatchExport
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid BatchId { get; set; }
    public Guid TargetId { get; set; }
    public string TableName { get; set; } = "";
    public string Status { get; set; } = ExportStatuses.Running;
    public string? FabricJobId { get; set; }
    public string? FailureCode { get; set; }
    public DateTime StartedAt { get; set; } = DateTime.UtcNow;
    public DateTime? CompletedAt { get; set; }
    public string StartedBy { get; set; } = "";
    public Guid Version { get; set; } = Guid.NewGuid();
}
