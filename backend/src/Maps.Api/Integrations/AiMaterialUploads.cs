using System.Text.Json;
using Microsoft.Extensions.Options;

namespace Maps.Api.Integrations;

public record AiMaterialRequest(Guid RequestId, string MaterialKind, string Format, long Size);
public record AiMaterialTicket(Guid CompanyId, Guid BatchId, Guid UploadId, string CustomerId, string ProjectId, string MaterialKind, string Format, long Size, string ObjectKey);
public record AiMaterialObject(string ETag, string ContentSha256);
public record AiMaterialUploadResult(Guid UploadId, string Status, string? UploadUrl, DateTime? ExpiresAt,
    JsonElement? Notification, bool ProcessingStarted = false);

public interface IAiMaterialStorage
{
    Task<JsonElement?> ReadAsync(string key, CancellationToken ct);
    Task PutImmutableAsync(string key, JsonElement value, CancellationToken ct);
    Task<(string Url, DateTime ExpiresAt)> IssueAsync(string key, CancellationToken ct);
    Task<AiMaterialObject> VerifyAsync(string key, long expectedSize, CancellationToken ct);
    string FullKey(string key);
}

public sealed class AiMaterialNotConfiguredException : Exception;
public sealed class AiMaterialConflictException : Exception;
public sealed class UnconfiguredAiMaterialStorage : IAiMaterialStorage
{
    public Task<JsonElement?> ReadAsync(string key, CancellationToken ct) => throw new AiMaterialNotConfiguredException();
    public Task PutImmutableAsync(string key, JsonElement value, CancellationToken ct) => throw new AiMaterialNotConfiguredException();
    public Task<(string Url, DateTime ExpiresAt)> IssueAsync(string key, CancellationToken ct) => throw new AiMaterialNotConfiguredException();
    public Task<AiMaterialObject> VerifyAsync(string key, long expectedSize, CancellationToken ct) => throw new AiMaterialNotConfiguredException();
    public string FullKey(string key) => throw new AiMaterialNotConfiguredException();
}

public sealed class AiMaterialUploadService(IAiMaterialStorage storage, IOptionsSnapshot<AiReviewOptions> options)
{
    public const long MaxBytes = 5 * 1024 * 1024;
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    static string Root(Guid company, Guid batch, Guid upload) => $"{company:D}/{batch:D}/{upload:D}";
    static string TicketKey(Guid company, Guid batch, Guid upload) => Root(company, batch, upload) + "/ticket.json";
    static string ReceiptKey(Guid company, Guid batch, Guid upload) => Root(company, batch, upload) + "/receipt.json";

    public async Task<AiMaterialUploadResult> RegisterAsync(Guid company, Guid batch, AiMaterialRequest request, CancellationToken ct)
    {
        ValidateScope(company, batch, request.RequestId);
        var scope = Binding(company, batch);
        if (request.MaterialKind is not ("customer_metadata" or "business_concept") ||
            request.Format is not ("csv" or "json" or "xlsx") || request.Size is <= 0 or > MaxBytes)
            throw new ArgumentException("Invalid customer material request");
        var root = Root(company, batch, request.RequestId);
        var ticket = new AiMaterialTicket(company, batch, request.RequestId, scope.Customer, scope.Project, request.MaterialKind,
            request.Format, request.Size, root + "/material." + request.Format);
        await storage.PutImmutableAsync(TicketKey(company, batch, request.RequestId), JsonSerializer.SerializeToElement(ticket, Json), ct);
        var receipt = await storage.ReadAsync(ReceiptKey(company, batch, request.RequestId), ct);
        if (receipt is not null) return Completed(request.RequestId, receipt.Value);
        var issued = await storage.IssueAsync(ticket.ObjectKey, ct);
        return new(request.RequestId, "pending", issued.Url, issued.ExpiresAt, null);
    }

    public async Task<AiMaterialUploadResult> CompleteAsync(Guid company, Guid batch, Guid upload, CancellationToken ct)
    {
        var ticket = await TicketAsync(company, batch, upload, ct);
        var existing = await storage.ReadAsync(ReceiptKey(company, batch, upload), ct);
        if (existing is not null) return Completed(upload, existing.Value);
        var verified = await storage.VerifyAsync(ticket.ObjectKey, ticket.Size, ct);
        AiPreviewValidator.Fingerprint(verified.ContentSha256);
        if (string.IsNullOrWhiteSpace(verified.ETag) || verified.ETag == "*") throw new AiMaterialConflictException();
        var receipt = JsonSerializer.SerializeToElement(new
        {
            schema_version = "maps-completed-customer-upload-1",
            customer_id = ticket.CustomerId, project_id = ticket.ProjectId,
            upload_id = upload.ToString("D"), status = "completed",
            reference = new
            {
                customer_id = ticket.CustomerId, project_id = ticket.ProjectId,
                object_key = storage.FullKey(ticket.ObjectKey), etag = verified.ETag,
                content_sha256 = verified.ContentSha256, format = ticket.Format, material_kind = ticket.MaterialKind
            }
        });
        await storage.PutImmutableAsync(ReceiptKey(company, batch, upload), receipt, ct);
        return Completed(upload, receipt);
    }

    public async Task<AiMaterialUploadResult> StatusAsync(Guid company, Guid batch, Guid upload, CancellationToken ct)
    {
        await TicketAsync(company, batch, upload, ct);
        var receipt = await storage.ReadAsync(ReceiptKey(company, batch, upload), ct);
        return receipt is null ? new(upload, "pending", null, null, null) : Completed(upload, receipt.Value);
    }

    public async Task<JsonElement?> ReceiptAsync(Guid company, Guid batch, Guid upload, CancellationToken ct)
    {
        await TicketAsync(company, batch, upload, ct);
        return await storage.ReadAsync(ReceiptKey(company, batch, upload), ct);
    }

    async Task<AiMaterialTicket> TicketAsync(Guid company, Guid batch, Guid upload, CancellationToken ct)
    {
        ValidateScope(company, batch, upload);
        var scope = Binding(company, batch);
        var value = await storage.ReadAsync(TicketKey(company, batch, upload), ct) ?? throw new KeyNotFoundException();
        var ticket = value.Deserialize<AiMaterialTicket>(Json) ?? throw new AiMaterialConflictException();
        if (ticket.CompanyId != company || ticket.BatchId != batch || ticket.UploadId != upload ||
            ticket.CustomerId != scope.Customer || ticket.ProjectId != scope.Project ||
            ticket.MaterialKind is not ("customer_metadata" or "business_concept") ||
            ticket.Format is not ("csv" or "json" or "xlsx") || ticket.Size is <= 0 or > MaxBytes ||
            ticket.ObjectKey != Root(company, batch, upload) + "/material." + ticket.Format)
            throw new AiMaterialConflictException();
        return ticket;
    }

    (string Customer, string Project) Binding(Guid company, Guid batch)
    {
        var matches = options.Value.Bindings.Where(b => b.BatchId == batch).ToArray();
        if (matches.Length == 0) throw new AiMaterialNotConfiguredException();
        if (matches.Length != 1 || matches[0].CompanyId != company) throw new AiMaterialConflictException();
        AiPreviewValidator.Identifier(matches[0].CustomerId);
        AiPreviewValidator.Identifier(matches[0].ProjectId);
        return (matches[0].CustomerId, matches[0].ProjectId);
    }

    static AiMaterialUploadResult Completed(Guid upload, JsonElement receipt) => new(upload, "completed", null, null,
        JsonSerializer.SerializeToElement(new
        {
            customer_id = receipt.GetProperty("customer_id").GetString(),
            project_id = receipt.GetProperty("project_id").GetString(), upload_id = upload.ToString("D"),
            receipt_fingerprint = AiPreviewValidator.Digest(receipt)
        }));

    static void ValidateScope(Guid company, Guid batch, Guid upload)
    {
        if (company == Guid.Empty || batch == Guid.Empty || upload == Guid.Empty) throw new ArgumentException("Invalid material scope");
    }
}
