// 2026-11-04(수) [Blob 저장소 구성 미정]이라 업로드 URL 발급을 인터페이스 뒤에 둠
namespace Maps.Api.Integrations;

public interface IUploadUrlIssuer
{
    /// <summary>파일별 업로드 URL(SAS)을 만든다. 저장소가 없으면 null.</summary>
    (string Url, DateTime ExpiresAt, string BlobPath)? Issue(Guid batchId, Guid fileId, string fileName);
}

public class NotConfiguredUploadUrlIssuer : IUploadUrlIssuer
{
    public (string Url, DateTime ExpiresAt, string BlobPath)? Issue(Guid batchId, Guid fileId, string fileName) => null;
}
