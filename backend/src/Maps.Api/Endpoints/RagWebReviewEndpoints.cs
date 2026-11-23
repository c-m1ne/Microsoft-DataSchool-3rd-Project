using System.Security.Cryptography;
using System.Text.Json;
using Maps.Api.Auth;
using Maps.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

/// <summary>Read-only, development-only, revision-pinned RAG review sidecar.</summary>
public static class RagWebReviewEndpoints
{
    private const int MaxBytes = 32 * 1024;

    public static void MapRagWebReview(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/batches/{batchId:guid}/ai-rag-review", ReadAsync)
            .RequireAuthorization(Policies.AdminOrViewer)
            .WithTags("AI Mapping")
            .WithName("getAiRagReview");
    }

    private static async Task<IResult> ReadAsync(Guid batchId, MapsDbContext db,
        IConfiguration config, IWebHostEnvironment env, HttpResponse response,
        CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        if (!env.IsDevelopment() ||
            !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("WEBSITE_INSTANCE_ID")) ||
            !config.GetValue<bool>("RagWebReview:Enabled"))
            return Error(503, "RAG_REVIEW_NOT_CONFIGURED");

        var batch = await db.Batches.AsNoTracking().Where(item => item.Id == batchId)
            .Select(item => new { item.CompanyId, item.FinishedAt, item.RejectedAt })
            .SingleOrDefaultAsync(ct);
        if (batch is null || batch.FinishedAt is not null || batch.RejectedAt is not null)
            return Results.NotFound();

        var pin = config.GetSection($"RagWebReview:Bindings:{batchId:N}");
        if (!Guid.TryParse(pin["CompanyId"], out var company) || company != batch.CompanyId ||
            company == Guid.Empty ||
            !Valid(pin["CustomerId"]) || !Valid(pin["ProjectId"]) ||
            !Valid(pin["SourceBatchId"]) || !Valid(pin["RequestId"]) ||
            !Valid(pin["SnapshotVersion"]) || !Valid(pin["MetadataVersion"]) ||
            !Valid(pin["BusinessVersion"]) || !Valid(pin["SystemId"]) ||
            !Valid(pin["TableId"]) || !Valid(pin["ColumnId"]) ||
            !Digest(pin["ArtifactSha256"]))
            return Error(503, "RAG_REVIEW_BINDING_REQUIRED");

        var configuredRoot = config["RagWebReview:LocalRoot"];
        if (string.IsNullOrWhiteSpace(configuredRoot) ||
            !Path.IsPathFullyQualified(configuredRoot))
            return Error(503, "RAG_REVIEW_NOT_CONFIGURED");
        try
        {
            var root = Path.GetFullPath(configuredRoot);
            if (!Directory.Exists(root) ||
                (File.GetAttributes(root) & FileAttributes.ReparsePoint) != 0)
                return Error(503, "RAG_REVIEW_NOT_CONFIGURED");
            var filename = Path.Combine(root, $"{batchId:N}.json");
            if (!File.Exists(filename)) return Results.NoContent();
            if ((File.GetAttributes(filename) & FileAttributes.ReparsePoint) != 0)
                return Error(502, "RAG_REVIEW_INVALID");
            await using var stream = new FileStream(filename, FileMode.Open, FileAccess.Read,
                FileShare.Read, 8192, FileOptions.Asynchronous | FileOptions.SequentialScan);
            if (stream.Length is < 2 or > MaxBytes) return Error(502, "RAG_REVIEW_INVALID");
            var bytes = new byte[checked((int)stream.Length)];
            await stream.ReadExactlyAsync(bytes, ct);
            if (!string.Equals(Convert.ToHexStringLower(SHA256.HashData(bytes)),
                    pin["ArtifactSha256"], StringComparison.Ordinal))
                return Error(409, "RAG_REVIEW_REVISION_CONFLICT");
            using var json = JsonDocument.Parse(bytes, new JsonDocumentOptions { MaxDepth = 20 });
            if (!Validate(json.RootElement, pin)) return Error(409, "RAG_REVIEW_REVISION_CONFLICT");
            return Results.Bytes(bytes, "application/json");
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or
            JsonException or ArgumentException or OverflowException)
        {
            return Error(502, "RAG_REVIEW_INVALID");
        }
    }

    private static bool Validate(JsonElement value, IConfiguration pin)
    {
        if (!Fields(value, "schemaVersion", "status", "scope", "source", "versions",
                "retrieval", "reviewRequired", "approvalEligible", "executionAllowed",
                "accuracyMeasured", "candidates", "holdReasons") ||
            !Equals(value, "schemaVersion", "maps-rag-web-review-1") ||
            !Equals(value, "status", "review_only") ||
            !Flag(value, "reviewRequired", true) ||
            !Flag(value, "approvalEligible", false) ||
            !Flag(value, "executionAllowed", false) ||
            !Flag(value, "accuracyMeasured", false)) return false;

        var scope = value.GetProperty("scope");
        if (!Fields(scope, "customerId", "projectId", "batchId", "requestId") ||
            !Equals(scope, "customerId", pin["CustomerId"]) ||
            !Equals(scope, "projectId", pin["ProjectId"]) ||
            !Equals(scope, "batchId", pin["SourceBatchId"]) ||
            !Equals(scope, "requestId", pin["RequestId"])) return false;
        var source = value.GetProperty("source");
        if (!Fields(source, "systemId", "tableId", "columnId", "columnName", "dataType") ||
            !Equals(source, "systemId", pin["SystemId"]) ||
            !Equals(source, "tableId", pin["TableId"]) ||
            !Equals(source, "columnId", pin["ColumnId"]) ||
            !Named(source, "columnName", 256) || !Named(source, "dataType")) return false;
        var versions = value.GetProperty("versions");
        if (!Fields(versions, "snapshot", "metadata", "business") ||
            !Equals(versions, "snapshot", pin["SnapshotVersion"]) ||
            !Equals(versions, "metadata", pin["MetadataVersion"]) ||
            !Equals(versions, "business", pin["BusinessVersion"])) return false;
        var retrieval = value.GetProperty("retrieval");
        if (!Fields(retrieval, "method", "embeddingUsed", "modelUsed", "azureSearchUsed"))
            return false;
        var method = Text(retrieval, "method");
        var embedding = Flag(retrieval, "embeddingUsed", true);
        var noEmbedding = Flag(retrieval, "embeddingUsed", false);
        var model = Flag(retrieval, "modelUsed", true);
        var noModel = Flag(retrieval, "modelUsed", false);
        var search = Flag(retrieval, "azureSearchUsed", true);
        var noSearch = Flag(retrieval, "azureSearchUsed", false);
        if (!(embedding || noEmbedding) || !(model || noModel) || !(search || noSearch) ||
            method is not ("not_executed" or "keyword_only" or "hybrid_keyword_vector") ||
            (method == "not_executed" && (embedding || model || search)) ||
            (method == "keyword_only" && (embedding || !search)) ||
            (method == "hybrid_keyword_vector" && (!embedding || !search))) return false;

        var candidates = value.GetProperty("candidates");
        var reasons = value.GetProperty("holdReasons");
        if (candidates.ValueKind != JsonValueKind.Array || candidates.GetArrayLength() > 3 ||
            reasons.ValueKind != JsonValueKind.Array || reasons.GetArrayLength() > 16 ||
            reasons.EnumerateArray().Any(item => item.ValueKind != JsonValueKind.String ||
                item.GetString() is not { Length: > 0 and <= 128 } reason ||
                !System.Text.RegularExpressions.Regex.IsMatch(reason, "^[a-z0-9_]+$")))
            return false;
        if ((candidates.GetArrayLength() > 0 && (!model || reasons.GetArrayLength() != 1 ||
                reasons[0].GetString() != "independent_business_review_required")) ||
            (candidates.GetArrayLength() == 0 && reasons.GetArrayLength() == 0)) return false;
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var item in candidates.EnumerateArray())
        {
            if (!Fields(item, "origin", "referenceId", "referenceVersion", "catalogVersion",
                    "referenceType", "selectionMethod") ||
                Text(item, "origin") is not ("public_standard" or "project_standard" or
                    "licensed_industry_reference") ||
                Text(item, "referenceType") is not ("standard_word" or "standard_term") ||
                !Equals(item, "selectionMethod", "retrieved_reference_review") ||
                !Named(item, "referenceId") || !Named(item, "referenceVersion") ||
                !Named(item, "catalogVersion") ||
                !seen.Add(Text(item, "origin") + "\u001f" + Text(item, "referenceId")))
                return false;
        }
        return true;
    }

    private static bool Fields(JsonElement value, params string[] expected)
    {
        if (value.ValueKind != JsonValueKind.Object) return false;
        var names = value.EnumerateObject().Select(item => item.Name).ToArray();
        return names.Length == expected.Length &&
            names.Distinct(StringComparer.Ordinal).Count() == names.Length &&
            expected.All(name => names.Contains(name, StringComparer.Ordinal));
    }

    private static bool Valid(string? value) => value is { Length: > 0 and <= 128 } &&
        !string.IsNullOrWhiteSpace(value) && !value.Any(char.IsControl);

    private static bool Digest(string? value) => value is { Length: 64 } &&
        value.All(character => character is >= '0' and <= '9' or >= 'a' and <= 'f');

    private static bool Named(JsonElement json, string name, int limit = 128) =>
        json.TryGetProperty(name, out var item) &&
        item.ValueKind == JsonValueKind.String &&
        item.GetString() is { } text && text.Length is > 0 &&
        text.Length <= limit && !string.IsNullOrWhiteSpace(text) && !text.Any(char.IsControl);

    private static string? Text(JsonElement json, string name) =>
        json.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString() : null;

    private static bool Equals(JsonElement json, string name, string? expected) =>
        Text(json, name) is { } value && string.Equals(value, expected, StringComparison.Ordinal);

    private static bool Flag(JsonElement json, string name, bool expected) =>
        json.TryGetProperty(name, out var value) &&
        value.ValueKind == (expected ? JsonValueKind.True : JsonValueKind.False);

    private static IResult Error(int status, string code) => Results.Json(new { code }, statusCode: status);
}
