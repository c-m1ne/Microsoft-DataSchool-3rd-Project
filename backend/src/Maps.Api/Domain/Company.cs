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
    // 2026-11-18(수) [회원사 계정으로 로그인하면 회원사를 자동으로 정하려고] 회원사에 연결한 Entra 계정(UPN)과 그 계정의 object id 추가 (회원사당 계정 1개)
    public string? EntraUpn { get; set; }
    public Guid? EntraObjectId { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public List<CompanyContact> Contacts { get; set; } = new();
    public CompanyPassword? Password { get; set; }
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
