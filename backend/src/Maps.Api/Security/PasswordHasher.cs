// 2026-11-04(수) [내려받기 비밀번호는 원문 저장 금지(스키마 1장)]로 PBKDF2 해시 추가
using System.Security.Cryptography;

namespace Maps.Api.Security;

public static class PasswordHasher
{
    public const int DefaultIterations = 210_000;
    public const int MaxFailures = 5;

    public static (byte[] Hash, byte[] Salt, int Iterations) Create(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, DefaultIterations, HashAlgorithmName.SHA256, 32);
        return (hash, salt, DefaultIterations);
    }

    public static bool Verify(string password, byte[] hash, byte[] salt, int iterations)
    {
        var actual = Rfc2898DeriveBytes.Pbkdf2(password, salt, iterations, HashAlgorithmName.SHA256, hash.Length);
        return CryptographicOperations.FixedTimeEquals(actual, hash);
    }

    // 8자 이상, 영문과 숫자 포함 (OpenAPI CompanySave.newPassword)
    public static bool IsValid(string? p) =>
        p is { Length: >= 8 } && p.Any(char.IsLetter) && p.Any(char.IsDigit);
}
