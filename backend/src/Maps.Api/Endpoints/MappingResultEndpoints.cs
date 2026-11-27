// 2026-11-24(Tue) [the AI mapping screen needs stored recommendation results with immutable versions and fingerprints] added GET /api/batches/{batchId}/mapping and result registration (docs/api/ai-mapping.openapi.yaml)
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public record RegisterMappingResultBody(string? PipelineBatchId, string? RequestId);

public enum ResultFailure
{
    None, StoreNotConfigured, StoreFailed, Missing, Invalid, FingerprintMismatch, ScopeMismatch, TargetNotConfirmed, TargetMismatch,
    // 2026-11-24(Tue) [web-generated results are pinned to a server-verified Source revision] added Source failures
    SourceUnavailable, SourceChanged,
}

/// <summary>A verified result. Dispose releases the parsed documents behind Columns.</summary>
public sealed class VerifiedResult : IDisposable
{
    readonly List<JsonDocument> owners = [];
    public ResultFailure Failure { get; init; }
    public string? Detail { get; init; }
    public string ResultFingerprint { get; init; } = "";
    public string TargetVersion { get; init; } = "";
    public string TargetFingerprint { get; init; } = "";
    public string StructureFingerprint { get; init; } = "";
    public string ObjectKey { get; init; } = "";
    public JsonElement Envelope { get; init; }
    internal void Own(JsonDocument document) => owners.Add(document);
    public void Dispose() { foreach (var owner in owners) owner.Dispose(); }
}

/// <summary>
/// Verifies a stored Python completion object against the confirmed target of one batch.
/// It checks the digest contract, scope, target pin, fragments and the absence of fabricated scores.
/// It does NOT regenerate the deterministic output (Python validate_envelope); the Python worker owns that check before saving.
/// </summary>
public static class MappingResultVerifier
{
    static readonly string[] FragmentNames = ["input", "output", "evidence"];

    public static string ObjectKey(string customerId, string projectId, string pipelineBatchId, string requestId) =>
        $"{BatchBase(customerId, projectId, pipelineBatchId)}/requests/{requestId}.json";

    static string BatchBase(string customerId, string projectId, string pipelineBatchId) =>
        $"ai/runs/customers/{customerId}/projects/{projectId}/batches/{pipelineBatchId}";

    public static async Task<VerifiedResult> VerifyAsync(Batch batch, Decision activeTarget, string pipelineBatchId, string requestId,
        string? pinnedFingerprint, IMappingResultReader results, ITargetDocumentReader targets, CancellationToken ct)
    {
        try
        {
            return await VerifyCoreAsync(batch, activeTarget, pipelineBatchId, requestId, pinnedFingerprint, results, targets, ct);
        }
        catch (ResultStoreException e) when (e.Message.Contains("not configured", StringComparison.Ordinal))
        {
            return Fail(ResultFailure.StoreNotConfigured);
        }
        catch (ResultStoreException)
        {
            return Fail(ResultFailure.StoreFailed);
        }
        catch (Exception e) when (e is JsonException or ArgumentException or InvalidOperationException or KeyNotFoundException or FormatException or DecoderFallbackException)
        {
            return Fail(ResultFailure.Invalid);
        }
    }

    static VerifiedResult Fail(ResultFailure failure, string? detail = null) => new() { Failure = failure, Detail = detail };

    static async Task<VerifiedResult> VerifyCoreAsync(Batch batch, Decision activeTarget, string pipelineBatchId, string requestId,
        string? pinnedFingerprint, IMappingResultReader results, ITargetDocumentReader targets, CancellationToken ct)
    {
        var customerId = batch.CompanyId.ToString("D");
        var projectId = batch.Id.ToString("D");
        var revision = activeTarget.Target;
        var structureFingerprint = activeTarget.Note ?? "";
        if (!TargetEndpoints.Id(pipelineBatchId) || !TargetEndpoints.Id(requestId)) return Fail(ResultFailure.Invalid, "identifier");

        // Confirmed target document: its fingerprint is the digest of the whole document, distinct from the structure fingerprint.
        var targetKey = $"customers/{customerId}/projects/{projectId}/target_confirmed/{revision}.json";
        var targetBytes = await targets.GetAsync(targetKey, ct);
        if (targetBytes is null) return Fail(ResultFailure.TargetNotConfirmed, "target_document_missing");
        var targetRoot = ResultDigest.Parse(targetBytes, out var targetOwner);
        using (targetOwner)
        {
            if (!Strings(targetRoot, "version", revision) || !Strings(targetRoot, "status", "confirmed") ||
                !Strings(targetRoot, "structure_fingerprint", structureFingerprint) ||
                !Strings(targetRoot, "decision_id", activeTarget.Id.ToString("D")) ||
                !targetRoot.TryGetProperty("scope", out var targetScope) ||
                !Strings(targetScope, "customer_id", customerId) || !Strings(targetScope, "project_id", projectId) ||
                !targetRoot.TryGetProperty("structure", out var targetStructure) ||
                ResultDigest.Compute(targetStructure) != structureFingerprint)
                return Fail(ResultFailure.TargetMismatch, "target_document");
            var targetFingerprint = ResultDigest.Compute(targetRoot);

            var key = ObjectKey(customerId, projectId, pipelineBatchId, requestId);
            var bytes = await results.GetAsync(key, ct);
            if (bytes is null) return Fail(ResultFailure.Missing);
            var completion = ResultDigest.Parse(bytes, out var completionOwner);
            var success = false;
            try
            {
                if (!ExactKeys(completion, "envelope", "fragments")) return Fail(ResultFailure.Invalid, "completion_keys");
                var envelope = completion.GetProperty("envelope");
                if (!ExactKeys(envelope, "schema_version", "input_fingerprint", "input", "result")) return Fail(ResultFailure.Invalid, "envelope_keys");
                var input = envelope.GetProperty("input");
                var result = envelope.GetProperty("result");
                var resultFingerprint = ResultDigest.Compute(envelope);
                if (!Strings(envelope, "input_fingerprint", ResultDigest.Compute(input))) return Fail(ResultFailure.FingerprintMismatch, "input_fingerprint");
                if (pinnedFingerprint is not null && pinnedFingerprint != resultFingerprint) return Fail(ResultFailure.FingerprintMismatch, "result_fingerprint");

                // Scope: customer, project, batch and request must all match this batch and the registered request.
                if (!input.TryGetProperty("request", out var request) ||
                    !Strings(request, "customer_id", customerId) || !Strings(request, "project_id", projectId) ||
                    !Strings(request, "batch_id", pipelineBatchId) || !Strings(request, "request_id", requestId) ||
                    !result.TryGetProperty("request_identity", out var identity) ||
                    !Strings(identity, "customer_id", customerId) || !Strings(identity, "project_id", projectId) ||
                    !Strings(identity, "batch_id", pipelineBatchId) || !Strings(identity, "request_id", requestId))
                    return Fail(ResultFailure.ScopeMismatch);

                // Target pin: the result must have been produced from the currently confirmed target structure.
                if (!request.TryGetProperty("target", out var targetRef) || !Flag(targetRef, "provided") || !Flag(targetRef, "confirmed") ||
                    !Strings(targetRef, "version", revision) ||
                    !input.TryGetProperty("target", out var inputTarget) || !Strings(inputTarget, "version", revision) ||
                    ResultDigest.Compute(inputTarget) != structureFingerprint ||
                    !result.TryGetProperty("provenance", out var provenance) || !Strings(provenance, "target_version", revision))
                    return Fail(ResultFailure.TargetMismatch, "result_target");
                if (!Strings(result, "status", "recommendation_completed") || !Flag(provenance, "mock_used", false))
                    return Fail(ResultFailure.Invalid, "status_or_mock");

                if (!result.TryGetProperty("columns", out var columns) || columns.ValueKind != JsonValueKind.Array) return Fail(ResultFailure.Invalid, "columns");
                foreach (var column in columns.EnumerateArray())
                    if (!NoMeasuredScoresOrApproval(column)) return Fail(ResultFailure.Invalid, "unmeasured_scores_or_approval");

                // Fragments are immutable copies written before the completion object; each must match its pinned fingerprint.
                var fragments = completion.GetProperty("fragments");
                if (!ExactKeys(fragments, FragmentNames)) return Fail(ResultFailure.Invalid, "fragment_keys");
                var batchBase = BatchBase(customerId, projectId, pipelineBatchId);
                foreach (var name in FragmentNames)
                {
                    var reference = fragments.GetProperty(name);
                    var expectedKey = $"{batchBase}/objects/{resultFingerprint}/{name}.json";
                    if (!ExactKeys(reference, "key", "fingerprint") || !Strings(reference, "key", expectedKey)) return Fail(ResultFailure.Invalid, "fragment_reference");
                    var fragmentBytes = await results.GetAsync(expectedKey, ct);
                    if (fragmentBytes is null) return Fail(ResultFailure.Missing, "fragment");
                    var fragment = ResultDigest.Parse(fragmentBytes, out var fragmentOwner);
                    using (fragmentOwner)
                    {
                        var fragmentDigest = ResultDigest.Compute(fragment);
                        var expectedDigest = name switch
                        {
                            "input" => ResultDigest.Compute(input),
                            "output" => ResultDigest.Compute(result),
                            _ => EvidenceDigest(columns),
                        };
                        if (!Strings(reference, "fingerprint", fragmentDigest) || fragmentDigest != expectedDigest)
                            return Fail(ResultFailure.FingerprintMismatch, "fragment");
                    }
                }

                success = true;
                var verified = new VerifiedResult
                {
                    Failure = ResultFailure.None, ResultFingerprint = resultFingerprint, TargetVersion = revision,
                    TargetFingerprint = targetFingerprint, StructureFingerprint = structureFingerprint, ObjectKey = key, Envelope = envelope,
                };
                verified.Own(completionOwner);
                return verified;
            }
            finally
            {
                if (!success) completionOwner.Dispose();
            }
        }
    }

    static string EvidenceDigest(JsonElement columns)
    {
        var rows = columns.EnumerateArray().Select(row => (object?)new Dictionary<string, object?>
        {
            ["source"] = ResultDigest.ToTree(row.GetProperty("source")),
            ["words"] = ResultDigest.ToTree(row.GetProperty("word_candidates")),
            ["terms"] = ResultDigest.ToTree(row.GetProperty("term_candidates")),
            ["mapping"] = ResultDigest.ToTree(row.GetProperty("mapping_candidates")),
        }).ToList();
        return Convert.ToHexStringLower(SHA256.HashData(CanonicalJson.Bytes(rows)));
    }

    // The stored baseline never measures confidence and never grants approval; anything else is treated as fabricated.
    static bool NoMeasuredScoresOrApproval(JsonElement row)
    {
        if (row.ValueKind != JsonValueKind.Object) return false;
        if (!Flag(row, "approval_eligible", false) || !Flag(row, "execution_eligible", false)) return false;
        return NoScores(row);
    }

    static bool NoScores(JsonElement value)
    {
        switch (value.ValueKind)
        {
            case JsonValueKind.Object:
                foreach (var property in value.EnumerateObject())
                {
                    if (property.Name == "scores")
                    {
                        if (property.Value.ValueKind != JsonValueKind.Object) return false;
                        if (property.Value.EnumerateObject().Any(score => score.Value.ValueKind != JsonValueKind.Null)) return false;
                    }
                    else if (!NoScores(property.Value)) return false;
                }
                return true;
            case JsonValueKind.Array: return value.EnumerateArray().All(NoScores);
            default: return true;
        }
    }

    static bool Strings(JsonElement json, string property, string expected) =>
        json.ValueKind == JsonValueKind.Object && json.TryGetProperty(property, out var item) &&
        item.ValueKind == JsonValueKind.String && string.Equals(item.GetString(), expected, StringComparison.Ordinal);

    static bool Flag(JsonElement json, string property, bool expected = true) =>
        json.ValueKind == JsonValueKind.Object && json.TryGetProperty(property, out var item) &&
        item.ValueKind == (expected ? JsonValueKind.True : JsonValueKind.False);

    static bool ExactKeys(JsonElement json, params string[] keys) =>
        json.ValueKind == JsonValueKind.Object &&
        json.EnumerateObject().Select(item => item.Name).OrderBy(name => name, StringComparer.Ordinal)
            .SequenceEqual(keys.OrderBy(name => name, StringComparer.Ordinal));
}

public static class MappingResultEndpoints
{
    public static void MapMappingResults(this IEndpointRouteBuilder app)
    {
        // The legacy local-only ai-mapping-preview route is unchanged and stays development-only.
        app.MapGet("/api/batches/{batchId:guid}/mapping", ReadAsync)
            .RequireAuthorization(Policies.AdminOrViewer)
            .WithName("getAiMapping").WithTags("AI Mapping");
        app.MapPost("/api/batches/{batchId:guid}/mapping/results", RegisterAsync)
            .RequireAuthorization(Policies.AdminOnly)
            .WithName("registerAiMappingResult").WithTags("AI Mapping");
    }

    static IResult Error(int status, string code) => Results.Json(new { code }, statusCode: status);

    internal static IResult Failure(ResultFailure failure) => failure switch
    {
        ResultFailure.StoreNotConfigured => Error(503, "MAPPING_RESULT_STORE_NOT_CONFIGURED"),
        ResultFailure.StoreFailed => Error(503, "MAPPING_RESULT_STORE_FAILED"),
        ResultFailure.Missing => Error(502, "MAPPING_RESULT_MISSING"),
        ResultFailure.Invalid => Error(502, "MAPPING_RESULT_INVALID"),
        ResultFailure.FingerprintMismatch => Error(409, "MAPPING_RESULT_FINGERPRINT_MISMATCH"),
        ResultFailure.ScopeMismatch => Error(409, "MAPPING_RESULT_SCOPE_MISMATCH"),
        ResultFailure.TargetNotConfirmed => Error(409, "MAPPING_TARGET_NOT_CONFIRMED"),
        ResultFailure.SourceUnavailable => Error(503, "MAPPING_SOURCE_UNAVAILABLE"),
        ResultFailure.SourceChanged => Error(409, "MAPPING_RESULT_STALE_SOURCE"),
        _ => Error(409, "MAPPING_RESULT_TARGET_MISMATCH"),
    };

    static Task<Batch?> OpenBatchAsync(MapsDbContext db, Guid batchId, CancellationToken ct) =>
        db.Batches.AsNoTracking().FirstOrDefaultAsync(x => x.Id == batchId && x.FinishedAt == null && x.RejectedAt == null, ct);

    static async Task<IResult> ReadAsync(Guid batchId, string? basis, string? sourceColumnId, MapsDbContext db,
        IMappingResultReader results, ITargetDocumentReader targets, ISourceSchemaReader sources, HttpResponse response, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        if (basis is not (null or "public" or "project") || (sourceColumnId is not null && !TargetEndpoints.Id(sourceColumnId)))
            return Error(400, "MAPPING_QUERY_INVALID");
        var batch = await OpenBatchAsync(db, batchId, ct);
        if (batch is null) return Results.NotFound();
        // A stored envelope carries one dictionary origin; a project-basis result has no stored counterpart yet.
        if (basis == "project") return Error(422, "MAPPING_BASIS_UNSUPPORTED");

        var active = await TargetEndpoints.ActiveAsync(db, batchId, ct);
        var records = db.MappingResultRecords.AsNoTracking().Where(x => x.BatchId == batchId);
        if (active is not null)
        {
            var others = TargetEndpoints.OtherConfirmedRevisions(db, batchId, active.Target);
            records = records.Where(x => !others.Contains(x.TargetVersion));
        }
        var record = await records.OrderByDescending(x => x.Sequence).FirstOrDefaultAsync(ct);
        if (record is null) return Results.NoContent();
        if (active is null) return Error(409, "MAPPING_TARGET_NOT_CONFIRMED");
        if (active.Target != record.TargetVersion || active.Note != record.StructureFingerprint)
            return Error(409, "MAPPING_RESULT_STALE_TARGET");

        // 2026-11-24(Tue) [results generated by the web's own recommendation are stored under ai/web-results/] route them to their own verifier; the Python envelope path below is unchanged
        if (record.ObjectKey.StartsWith(MappingResultRegistrar.KeyPrefix, StringComparison.Ordinal))
            return await ReadWebResultAsync(batch, active, record, sourceColumnId, results, targets, sources, ct);

        using var verified = await MappingResultVerifier.VerifyAsync(batch, active, record.PipelineBatchId, record.RequestId,
            record.ResultFingerprint, results, targets, ct);
        if (verified.Failure != ResultFailure.None) return Failure(verified.Failure);
        if (verified.TargetFingerprint != record.TargetFingerprint) return Error(409, "MAPPING_RESULT_FINGERPRINT_MISMATCH");

        var result = verified.Envelope.GetProperty("result");
        var provenance = result.GetProperty("provenance");
        var columns = result.GetProperty("columns").EnumerateArray()
            .Where(row => sourceColumnId is null || (row.GetProperty("source").TryGetProperty("column_id", out var id) && id.GetString() == sourceColumnId))
            .ToList();
        if (sourceColumnId is not null && columns.Count == 0) return Error(404, "MAPPING_SOURCE_COLUMN_NOT_FOUND");

        // Stored rows are returned as written by the pipeline (snake_case); nothing is converted or scored here.
        var body = new Dictionary<string, object?>
        {
            ["resultVersion"] = record.ResultVersion,
            ["resultFingerprint"] = record.ResultFingerprint,
            ["targetVersion"] = record.TargetVersion,
            ["targetFingerprint"] = record.TargetFingerprint,
            ["structureFingerprint"] = record.StructureFingerprint,
            ["requestId"] = record.RequestId,
            ["basis"] = "public",
            ["registeredAt"] = record.RegisteredAt,
            ["provenance"] = provenance,
            ["columns"] = columns,
        };
        return Results.Text(JsonSerializer.Serialize(body), "application/json");
    }

    static async Task<IResult> ReadWebResultAsync(Batch batch, Decision active, MappingResultRecord record, string? sourceColumnId,
        IMappingResultReader results, ITargetDocumentReader targets, ISourceSchemaReader sources, CancellationToken ct)
    {
        using var verified = await WebResultVerifier.VerifyAsync(batch, active, record, results, targets, sources, ct);
        if (verified.Failure != ResultFailure.None) return Failure(verified.Failure);
        var stored = JsonNode.Parse(verified.Envelope.GetRawText())!.AsObject();
        var finalResponse = stored["response"]!.AsObject();
        var ruleMapping = stored["rule_mapping"];
        if (sourceColumnId is not null && !FilterBySource(finalResponse, ruleMapping, sourceColumnId))
            return Error(404, "MAPPING_SOURCE_COLUMN_NOT_FOUND");
        var body = new JsonObject
        {
            ["resultVersion"] = record.ResultVersion, ["resultFingerprint"] = record.ResultFingerprint,
            ["targetVersion"] = record.TargetVersion, ["targetFingerprint"] = record.TargetFingerprint,
            ["structureFingerprint"] = record.StructureFingerprint, ["requestId"] = record.RequestId,
            ["basis"] = "public", ["registeredAt"] = record.RegisteredAt,
            ["kind"] = stored["kind"]!.DeepClone(), ["source"] = stored["source"]!.DeepClone(),
            ["targetBinding"] = stored["target_binding"]!.DeepClone(),
            ["ruleMapping"] = ruleMapping?.DeepClone(), ["response"] = finalResponse.DeepClone(),
        };
        return Results.Text(body.ToJsonString(), "application/json");
    }

    // Keeps only the rows of one Source column; false when the column does not appear in the result.
    static bool FilterBySource(JsonObject response, JsonNode? ruleMapping, string sourceId)
    {
        var found = false;
        foreach (var name in new[] { "standardization", "inferredColumns", "suggestions" })
            if (response[name] is JsonArray rows)
            {
                var kept = rows.Where(row => row?["id"]?.GetValue<string>() == sourceId || row?["sourceId"]?.GetValue<string>() == sourceId).Select(row => row!.DeepClone()).ToList();
                found |= kept.Count > 0;
                response[name] = new JsonArray(kept.ToArray());
            }
        foreach (var mapping in new[] { response["mapping"], ruleMapping })
            if (mapping?["targets"] is JsonArray targets)
            {
                var kept = new List<JsonNode?>();
                foreach (var target in targets)
                {
                    var links = target?["candidates"]?.AsArray().Where(link => link?["sourceId"]?.GetValue<string>() == sourceId).Select(link => link!.DeepClone()).ToArray() ?? [];
                    if (links.Length == 0) continue;
                    var copy = target!.DeepClone();
                    copy["candidates"] = new JsonArray(links);
                    kept.Add(copy);
                }
                found |= kept.Count > 0;
                mapping["targets"] = new JsonArray(kept.ToArray());
            }
        return found;
    }

    static async Task<IResult> RegisterAsync(Guid batchId, RegisterMappingResultBody body, MapsDbContext db,
        IMappingResultReader results, ITargetDocumentReader targets, ClaimsPrincipal user, HttpResponse response, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        var batch = await OpenBatchAsync(db, batchId, ct);
        if (batch is null) return Results.NotFound();
        var pipelineBatchId = body.PipelineBatchId?.Trim();
        var requestId = body.RequestId?.Trim();
        if (!TargetEndpoints.Id(pipelineBatchId) || !TargetEndpoints.Id(requestId)) return Error(400, "MAPPING_RESULT_REQUEST_INVALID");
        var active = await TargetEndpoints.ActiveAsync(db, batchId, ct);
        if (active is null) return Error(409, "MAPPING_TARGET_NOT_CONFIRMED");

        using var verified = await MappingResultVerifier.VerifyAsync(batch, active, pipelineBatchId!, requestId!, null, results, targets, ct);
        if (verified.Failure != ResultFailure.None) return Failure(verified.Failure);

        for (var attempt = 0; attempt < 2; attempt++)
        {
            var existing = await db.MappingResultRecords.AsNoTracking().FirstOrDefaultAsync(x => x.BatchId == batchId && x.RequestId == requestId, ct);
            if (existing is not null)
                return existing.ResultFingerprint == verified.ResultFingerprint && existing.TargetFingerprint == verified.TargetFingerprint &&
                    existing.PipelineBatchId == pipelineBatchId
                    ? Results.Ok(Binding(existing))
                    : Error(409, "MAPPING_RESULT_REQUEST_CONFLICT");

            var sequence = (await db.MappingResultRecords.Where(x => x.BatchId == batchId).MaxAsync(x => (int?)x.Sequence, ct) ?? 0) + 1;
            var record = new MappingResultRecord
            {
                BatchId = batchId, Sequence = sequence, ResultVersion = $"result-{sequence:D3}",
                ResultFingerprint = verified.ResultFingerprint, RequestId = requestId!, PipelineBatchId = pipelineBatchId!,
                ObjectKey = verified.ObjectKey, TargetVersion = verified.TargetVersion, TargetFingerprint = verified.TargetFingerprint,
                StructureFingerprint = verified.StructureFingerprint, RegisteredBy = user.Identity?.Name ?? "",
            };
            db.MappingResultRecords.Add(record);
            try
            {
                await db.SaveChangesAsync(ct);
                return Results.Created($"/api/batches/{batchId}/mapping", Binding(record));
            }
            catch (DbUpdateException)
            {
                // A concurrent registration took this sequence or request id; re-read and decide again.
                db.ChangeTracker.Clear();
            }
        }
        return Error(409, "MAPPING_RESULT_REGISTRATION_CONFLICT");
    }

    static object Binding(MappingResultRecord r) => new
    {
        resultVersion = r.ResultVersion, resultFingerprint = r.ResultFingerprint,
        targetVersion = r.TargetVersion, targetFingerprint = r.TargetFingerprint,
        structureFingerprint = r.StructureFingerprint, requestId = r.RequestId,
    };
}
