// 2026-11-09(월) [팀 개념을 없애고 회원사만 남기기로 해서] CompanyTeam 제거
// 2026-11-04(수) [DB 스키마 3.1 회원사]에 맞춰 회원사 엔터티 추가
namespace Maps.Api.Domain;

public class Company
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "";
    public string? BizNo { get; set; }
    public string Industry { get; set; } = "기타";
    public string Status { get; set; } = "활성";
    public string Memo { get; set; } = "";
    public bool Archived { get; set; }
    public DateOnly? ContractStart { get; set; }
    public DateOnly? ContractEnd { get; set; }
    public string Retention { get; set; } = "완료 후 30일";
    public bool Consent { get; set; }
    // 2026-11-24(화) [팀장님 지시: Salesforce 같은 시스템 연동 회원사는 업로드 대신 파이프라인으로 가져오게 해서] 시스템 연동 여부와 실행할 Fabric 파이프라인 이름 추가
    public bool SystemLinked { get; set; }
    public string? PipelineName { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public List<CompanyContact> Contacts { get; set; } = new();
    public CompanyPassword? Password { get; set; }
    // 2026-11-23(월) [한 Entra 계정이 여러 회원사에 속하고 한 회원사에 계정이 여러 개일 수 있어서] 회원사당 계정 1개 컬럼을 소속 목록으로 교체
    public List<CompanyMember> Members { get; set; } = new();
}

// 2026-11-23(월) [팀장님 지시: 한 사람이 여러 회원사에 속함] 회원사와 Entra 계정의 소속 한 쌍 (object id는 화면에 내려주지 않는다)
public class CompanyMember
{
    public Guid CompanyId { get; set; }
    public Guid EntraObjectId { get; set; }
    public string Upn { get; set; } = "";
    public DateTime AddedAt { get; set; } = DateTime.UtcNow;
}

public class CompanyContact
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CompanyId { get; set; }
    public string Name { get; set; } = "";
    public string Role { get; set; } = "";
    public string Email { get; set; } = "";
    public string Tel { get; set; } = "";
}

public class CompanyPassword
{
    public Guid CompanyId { get; set; }
    public byte[] Hash { get; set; } = Array.Empty<byte>();
    public byte[] Salt { get; set; } = Array.Empty<byte>();
    public int Iterations { get; set; }
    public DateTime SetAt { get; set; } = DateTime.UtcNow;
    public int FailedCount { get; set; }
    public DateTime? LockedUntil { get; set; }
}
