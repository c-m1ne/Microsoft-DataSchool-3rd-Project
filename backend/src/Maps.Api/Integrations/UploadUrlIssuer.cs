// 2026-11-04(수) [Blob 저장소 구성 미정]이라 업로드 URL 발급을 인터페이스 뒤에 둠
// 2026-11-05(목) [ADLS 경로 규칙 확정]으로 발급 인자를 파일 이름에서 저장 경로로 수정
// 2026-11-09(월) [사용자 위임 키로 SAS를 만들려면 저장소를 호출해야 해서] 발급을 비동기로 수정하고 Blob 구현 추가
// 2026-11-10(화) [같은 경로에 같은 데이터가 있는지 미리 확인해야 해서] 경로 접두어 존재 확인 추가
// 2026-11-12(목) [회원사 이력에 실제로 올라간 파일만 보여주려고] 접두어 아래 파일 목록 조회 추가
// 2026-11-18(수) [관리자가 제출을 반려하면 업로드한 파일을 저장소에서 지워야 해서] 배치 폴더 삭제 추가
// 2026-11-19(목) [저장소가 없는 개발 환경에서는 제출 전 파일 확인을 건너뛰어야 해서] 저장소 사용 여부(IsConfigured) 추가
using Azure.Storage.Blobs;
using Azure.Storage.Blobs.Models;
using Azure.Storage.Files.DataLake;
using Azure.Storage.Sas;

namespace Maps.Api.Integrations;

public interface IUploadUrlIssuer
{
    /// <summary>실제 저장소가 연결되어 있는지. 연결되지 않았으면 업로드 자체가 되지 않는다.</summary>
    bool IsConfigured => true;

    /// <summary>파일별 업로드 URL(SAS)을 만든다. 저장소가 없으면 null.</summary>
    Task<(string Url, DateTime ExpiresAt, string BlobPath)?> IssueAsync(Guid batchId, Guid fileId, string blobPath);

    /// <summary>해당 접두어로 시작하는 파일이 저장소에 이미 있는지 확인한다. 저장소가 없으면 false.</summary>
    Task<bool> ExistsWithPrefixAsync(string pathPrefix);

    /// <summary>해당 접두어 아래에 실제로 저장된 파일 경로를 모두 돌려준다. 저장소가 없으면 빈 집합.</summary>
    Task<HashSet<string>> ListPathsAsync(string pathPrefix);

    /// <summary>폴더와 그 아래 파일을 모두 지운다. 폴더가 없으면 false, 저장소가 없으면 false.</summary>
    Task<bool> DeleteFolderAsync(string folderPath);
}

public class NotConfiguredUploadUrlIssuer : IUploadUrlIssuer
{
    public bool IsConfigured => false;
    public Task<(string Url, DateTime ExpiresAt, string BlobPath)?> IssueAsync(Guid batchId, Guid fileId, string blobPath) => Task.FromResult<(string, DateTime, string)?>(null);
    public Task<bool> ExistsWithPrefixAsync(string pathPrefix) => Task.FromResult(false);
    public Task<HashSet<string>> ListPathsAsync(string pathPrefix) => Task.FromResult(new HashSet<string>());
    public Task<bool> DeleteFolderAsync(string folderPath) => Task.FromResult(false);
}

// 2026-11-30(월) [보안 상태 팝업이 업로드 주소 수명과 권한을 코드 값 그대로 읽게] 15분 · 쓰기 전용 값을 UploadUrlPolicy로 분리
public static class UploadUrlPolicy
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(15);
    public const BlobSasPermissions Permissions = BlobSasPermissions.Create | BlobSasPermissions.Write;
}

/// <summary>관리 ID로 받은 사용자 위임 키로, 파일 한 개만 쓸 수 있는 짧은 SAS 주소를 만든다.</summary>
public class BlobUploadUrlIssuer(BlobServiceClient service, DataLakeServiceClient lake, string container) : IUploadUrlIssuer
{
    readonly SemaphoreSlim _gate = new(1, 1);
    UserDelegationKey? _key;

    public async Task<(string Url, DateTime ExpiresAt, string BlobPath)?> IssueAsync(Guid batchId, Guid fileId, string blobPath)
    {
        var expires = DateTimeOffset.UtcNow.Add(UploadUrlPolicy.Lifetime);
        var key = await GetKeyAsync(expires);
        var blob = service.GetBlobContainerClient(container).GetBlobClient(blobPath);
        var sas = new BlobSasBuilder(UploadUrlPolicy.Permissions, expires)
        {
            BlobContainerName = container,
            BlobName = blobPath,
            Resource = "b",
            StartsOn = DateTimeOffset.UtcNow.AddMinutes(-5),
        };
        var uri = new BlobUriBuilder(blob.Uri) { Sas = sas.ToSasQueryParameters(key, service.AccountName) }.ToUri();
        return (uri.ToString(), expires.UtcDateTime, blobPath);
    }

    public async Task<bool> ExistsWithPrefixAsync(string pathPrefix)
    {
        await foreach (var _ in service.GetBlobContainerClient(container).GetBlobsAsync(prefix: pathPrefix)) return true;
        return false;
    }

    public async Task<HashSet<string>> ListPathsAsync(string pathPrefix)
    {
        var found = new HashSet<string>();
        await foreach (var b in service.GetBlobContainerClient(container).GetBlobsAsync(prefix: pathPrefix)) found.Add(b.Name);
        return found;
    }

    // 폴더 이름이 비어 있으면 컨테이너 전체를 지우게 되므로 막는다
    public async Task<bool> DeleteFolderAsync(string folderPath)
    {
        if (string.IsNullOrWhiteSpace(folderPath.Trim('/'))) throw new ArgumentException("삭제할 폴더 경로가 비어 있어요.", nameof(folderPath));
        var dir = lake.GetFileSystemClient(container).GetDirectoryClient(folderPath.Trim('/'));
        var res = await dir.DeleteIfExistsAsync(recursive: true);
        return res.Value;
    }

    // 위임 키는 한 번 받으면 여러 요청에 쓸 수 있어서 만료가 가까워지면 다시 받는다
    async Task<UserDelegationKey> GetKeyAsync(DateTimeOffset need)
    {
        if (_key is { } k && k.SignedExpiresOn > need.AddMinutes(5)) return k;
        await _gate.WaitAsync();
        try
        {
            if (_key is { } k2 && k2.SignedExpiresOn > need.AddMinutes(5)) return k2;
            var now = DateTimeOffset.UtcNow;
            _key = (await service.GetUserDelegationKeyAsync(now.AddMinutes(-5), now.AddHours(2))).Value;
            return _key;
        }
        finally { _gate.Release(); }
    }
}
