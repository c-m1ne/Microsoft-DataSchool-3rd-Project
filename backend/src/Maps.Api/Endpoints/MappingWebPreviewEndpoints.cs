using System.Security.Cryptography;
using System.Text.Json;
using Maps.Api.Auth;
using Maps.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

/// <summary>Serves immutable, server-pinned rule-based mapping previews for read-only review.</summary>
public static class MappingWebPreviewEndpoints
{
    private const int MaxBytes = 262_144;
    private const int MaxRows = 512;
    private const string Version = "maps-mapping-web-preview-1";

    public static void MapMappingWebPreview(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/batches/{batchId:guid}/ai-mapping-preview", ReadAsync)
            .RequireAuthorization(Policies.AdminOrViewer)
            .WithName("getAiMappingPreview")
            .WithTags("AI Mapping");
    }

    private static async Task<IResult> ReadAsync(Guid batchId, MapsDbContext db,
        IConfiguration settings, IWebHostEnvironment environment, HttpResponse response,
        CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        // Local-preview mode is deliberately unavailable in Azure App Service and production.
        if (!environment.IsDevelopment() ||
            !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("WEBSITE_INSTANCE_ID")) ||
            !settings.GetValue<bool>("MappingWebPreview:Enabled"))
            return Error(503, "MAPPING_PREVIEW_NOT_CONFIGURED");

        var batch = await db.Batches.AsNoTracking()
            .Where(row => row.Id == batchId)
            .Select(row => new { row.CompanyId, row.FinishedAt, row.RejectedAt })
            .SingleOrDefaultAsync(ct);
        if (batch is null || batch.FinishedAt is not null || batch.RejectedAt is not null)
            return Results.NotFound();

        var binding = settings.GetSection($"MappingWebPreview:Bindings:{batchId:N}");
        if (!Guid.TryParse(binding["CompanyId"], out var expectedCompany) ||
            expectedCompany == Guid.Empty || expectedCompany != batch.CompanyId ||
            !ValidIdentifier(binding["CustomerId"]) ||
            !ValidIdentifier(binding["ProjectId"]) ||
            !ValidIdentifier(binding["PipelineBatchId"]) ||
            !ValidIdentifier(binding["RequestId"]) ||
            !ValidIdentifier(binding["MetadataVersion"]) ||
            !ValidIdentifier(binding["ResultVersion"]) ||
            !ValidIdentifier(binding["DictionaryVersion"]) ||
            !ValidIdentifier(binding["RulesVersion"]) ||
            !(binding["TargetVersion"] is null || ValidIdentifier(binding["TargetVersion"])) ||
            !ValidDigest(binding["InputFingerprint"]) ||
            !ValidDigest(binding["ResultFingerprint"]) ||
            !ValidDigest(binding["ArtifactSha256"]))
            return Error(503, "MAPPING_PREVIEW_BINDING_REQUIRED");

        var configuredRoot = settings["MappingWebPreview:LocalRoot"];
        if (string.IsNullOrWhiteSpace(configuredRoot) || !Path.IsPathFullyQualified(configuredRoot))
            return Error(503, "MAPPING_PREVIEW_NOT_CONFIGURED");

        try
        {
            var root = Path.GetFullPath(configuredRoot);
            if (!Directory.Exists(root) ||
                (File.GetAttributes(root) & FileAttributes.ReparsePoint) != 0)
                return Error(503, "MAPPING_PREVIEW_NOT_CONFIGURED");

            // The browser never supplies an object key, root, filename, or revision.
            var path = Path.Combine(root, $"{batchId:N}.json");
            if (!File.Exists(path)) return Results.NoContent();
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                return Error(502, "MAPPING_PREVIEW_INVALID");
            await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read,
                FileShare.Read, bufferSize: 16_384, FileOptions.Asynchronous | FileOptions.SequentialScan);
            if (stream.Length is < 2 or > MaxBytes)
                return Error(502, "MAPPING_PREVIEW_INVALID");
            var bytes = new byte[checked((int)stream.Length)];
            await stream.ReadExactlyAsync(bytes, ct);
            var checksum = Convert.ToHexStringLower(SHA256.HashData(bytes));
            if (!string.Equals(checksum, binding["ArtifactSha256"], StringComparison.Ordinal))
                return Error(409, "MAPPING_PREVIEW_REVISION_CONFLICT");

            using var json = JsonDocument.Parse(bytes, new JsonDocumentOptions { MaxDepth = 24 });
            if (!Validate(json.RootElement, binding))
                return Error(409, "MAPPING_PREVIEW_REVISION_CONFLICT");
            return Results.Bytes(bytes, "application/json");
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or
            JsonException or ArgumentException or OverflowException)
        {
            return Error(502, "MAPPING_PREVIEW_INVALID");
        }
    }

    private static bool Validate(JsonElement root, IConfiguration binding)
    {
        if (!Fields(root, "schemaVersion", "status", "scope", "inputFingerprint", "resultFingerprint",
                "resultVersion", "metadataVersion", "targetVersion", "dictionaryVersion", "rulesVersion",
                "modelUsed", "azureSearchUsed", "sourceAuthorityVerified", "targetAuthorityVerified",
                "reviewRequired", "approvalEligible", "executionAllowed", "rows") ||
            !Equal(root, "schemaVersion", Version) ||
            !Equal(root, "status", "read_only_review") ||
            !Equal(root, "inputFingerprint", binding["InputFingerprint"]) ||
            !Equal(root, "resultFingerprint", binding["ResultFingerprint"]) ||
            !Equal(root, "resultVersion", binding["ResultVersion"]) ||
            !Equal(root, "metadataVersion", binding["MetadataVersion"]) ||
            !EqualNullable(root, "targetVersion", binding["TargetVersion"]) ||
            !Equal(root, "dictionaryVersion", binding["DictionaryVersion"]) ||
            !Equal(root, "rulesVersion", binding["RulesVersion"]) ||
            !Boolean(root, "modelUsed", false) || !Boolean(root, "azureSearchUsed", false) ||
            !Boolean(root, "sourceAuthorityVerified", false) ||
            !Boolean(root, "targetAuthorityVerified", false) ||
            !Boolean(root, "reviewRequired", true) ||
            !Boolean(root, "approvalEligible", false) ||
            !Boolean(root, "executionAllowed", false)) return false;

        var scope = root.GetProperty("scope");
        if (!Fields(scope, "customerId", "projectId", "batchId", "requestId") ||
            !Equal(scope, "customerId", binding["CustomerId"]) ||
            !Equal(scope, "projectId", binding["ProjectId"]) ||
            !Equal(scope, "batchId", binding["PipelineBatchId"]) ||
            !Equal(scope, "requestId", binding["RequestId"])) return false;

        var rows = root.GetProperty("rows");
        if (rows.ValueKind != JsonValueKind.Array || rows.GetArrayLength() is < 1 or > MaxRows)
            return false;
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var row in rows.EnumerateArray())
        {
            if (!Fields(row, "source", "status", "candidates", "holdReasons", "reviewStatus", "confidence") ||
                !Equal(row, "reviewStatus", "not_reviewed") ||
                row.GetProperty("confidence").ValueKind != JsonValueKind.Null)
                return false;
            var source = row.GetProperty("source");
            if (!Fields(source, "systemId", "tableId", "columnId", "columnName", "dataType") ||
                !Named(source, "systemId") || !Named(source, "tableId") ||
                !Named(source, "columnId") || !Named(source, "columnName") ||
                !Named(source, "dataType")) return false;
            var identity = string.Join("\u001f", source.GetProperty("systemId").GetString(),
                source.GetProperty("tableId").GetString(), source.GetProperty("columnId").GetString());
            if (!seen.Add(identity)) return false;
            var candidates = row.GetProperty("candidates");
            var reasons = row.GetProperty("holdReasons");
            if (candidates.ValueKind != JsonValueKind.Array || candidates.GetArrayLength() > 1 ||
                reasons.ValueKind != JsonValueKind.Array || reasons.GetArrayLength() > 32 ||
                reasons.EnumerateArray().Any(reason => reason.ValueKind != JsonValueKind.String ||
                    string.IsNullOrWhiteSpace(reason.GetString()) || reason.GetString()!.Length > 128))
                return false;
            var candidate = Equal(row, "status", "candidate");
            var held = Equal(row, "status", "held");
            if (!(candidate || held) || (candidate && (candidates.GetArrayLength() != 1 || reasons.GetArrayLength() != 0)) ||
                (held && (candidates.GetArrayLength() != 0 || reasons.GetArrayLength() == 0)))
                return false;
            foreach (var item in candidates.EnumerateArray())
            {
                if (!Fields(item, "target", "termId", "method", "ruleVersion", "confidence", "verifiedByReviewer") ||
                    !Named(item, "termId") || !Named(item, "method") ||
                    !Equal(item, "ruleVersion", binding["RulesVersion"]) ||
                    item.GetProperty("confidence").ValueKind != JsonValueKind.Null ||
                    !Boolean(item, "verifiedByReviewer", false)) return false;
                var target = item.GetProperty("target");
                if (!Fields(target, "tableId", "tableName", "columnId", "columnName", "dataType") ||
                    !Named(target, "tableId") || !Named(target, "tableName") ||
                    !Named(target, "columnId") || !Named(target, "columnName") ||
                    !Named(target, "dataType")) return false;
            }
        }
        return true;
    }

    private static bool ValidIdentifier(string? value) =>
        !string.IsNullOrWhiteSpace(value) && value.Length <= 128 && !value.Any(char.IsControl);

    private static bool ValidDigest(string? value) => value is { Length: 64 } &&
        value.All(ch => ch is >= '0' and <= '9' or >= 'a' and <= 'f');

    private static bool Named(JsonElement json, string property) =>
        json.TryGetProperty(property, out var item) && item.ValueKind == JsonValueKind.String &&
        ValidIdentifier(item.GetString()) && item.GetString()!.Length <= 128;

    private static bool Equal(JsonElement json, string property, string? expected) =>
        json.TryGetProperty(property, out var item) && item.ValueKind == JsonValueKind.String &&
        string.Equals(item.GetString(), expected, StringComparison.Ordinal);

    private static bool EqualNullable(JsonElement json, string property, string? expected) =>
        json.TryGetProperty(property, out var item) && (expected is null
            ? item.ValueKind == JsonValueKind.Null
            : item.ValueKind == JsonValueKind.String && item.GetString() == expected);

    private static bool Boolean(JsonElement json, string property, bool expected) =>
        json.TryGetProperty(property, out var item) &&
        item.ValueKind == (expected ? JsonValueKind.True : JsonValueKind.False);

    private static bool Fields(JsonElement json, params string[] fields)
    {
        if (json.ValueKind != JsonValueKind.Object) return false;
        var actual = json.EnumerateObject().Select(item => item.Name).ToArray();
        return actual.Length == fields.Length &&
            actual.Distinct(StringComparer.Ordinal).Count() == fields.Length &&
            fields.All(field => actual.Contains(field, StringComparer.Ordinal));
    }

    private static IResult Error(int status, string code) => Results.Json(new { code }, statusCode: status);
}
