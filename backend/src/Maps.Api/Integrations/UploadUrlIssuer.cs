// 2026-11-04(수) [Blob 저장소 구성 미정]이라 업로드 URL 발급을 인터페이스 뒤에 둠
// 2026-11-05(목) [ADLS 경로 규칙 확정]으로 발급 인자를 파일 이름에서 저장 경로로 수정
namespace Maps.Api.Integrations;

public interface IUploadUrlIssuer
{
    /// <summary>파일별 업로드 URL(SAS)을 만든다. 저장소가 없으면 null.</summary>
    (string Url, DateTime ExpiresAt, string BlobPath)? Issue(Guid batchId, Guid fileId, string blobPath);
}

public class NotConfiguredUploadUrlIssuer : IUploadUrlIssuer
{
    public (string Url, DateTime ExpiresAt, string BlobPath)? Issue(Guid batchId, Guid fileId, string blobPath) => null;
}
