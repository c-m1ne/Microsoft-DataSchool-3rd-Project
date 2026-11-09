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
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public List<CompanyContact> Contacts { get; set; } = new();
    public List<CompanyTeam> Teams { get; set; } = new();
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

public class CompanyTeam
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CompanyId { get; set; }
    public string Name { get; set; } = "";
    public string Owner { get; set; } = "";
    public string Description { get; set; } = "";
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
