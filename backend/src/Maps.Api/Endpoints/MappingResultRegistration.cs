// 2026-11-24(Tue) [the web's real AI mapping recommendations (rule-based preview and Azure OpenAI suggestions) need ResultVersion and ResultFingerprint] added server-side result registration, strict confirmed-target binding and verification for web-generated results
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

/// <summary>Write side of the AI result store. Writable is false unless storage is configured and MappingResultStore:AllowWrites is true.</summary>
public interface IMappingResultWriter
{
    bool Writable { get; }
    Task<bool> PutAsync(string key, byte[] content, CancellationToken ct);
}

public sealed class NotConfiguredMappingResultWriter : IMappingResultWriter
{
    public bool Writable => false;
    public Task<bool> PutAsync(string key, byte[] content, CancellationToken ct) =>
        throw new ResultStoreException("The result store is not configured for writes.");
}

public sealed class MappingResultWriter(IJsonObjectStore objects, bool allowWrites) : IMappingResultWriter
{
    public bool Writable => allowWrites;
    public Task<bool> PutAsync(string key, byte[] content, CancellationToken ct) =>
        allowWrites ? objects.PutAsync(key, content, ct) : throw new ResultStoreException("Result store writes are disabled.");
}

public sealed record ConfirmedTargetColumn(string TableId, string ColumnId, string Name, string DataType, string TermId);
public sealed record ConfirmedTarget(string Version, string StructureFingerprint, string DocumentFingerprint, IReadOnlyList<ConfirmedTargetColumn> Columns)
{
    [System.Text.Json.Serialization.JsonIgnore]
    public TargetStructure? Structure { get; init; }
    [System.Text.Json.Serialization.JsonIgnore]
    public bool? CustomerProvided { get; init; }
}
public sealed record TargetBinding(string TargetId, string TableId, string ColumnId);

/// <summary>Reads the server-stored confirmed Target document and checks it against the active confirmation record.</summary>
public static class ConfirmedTargetReader
{
    /// <summary>Null means the document is missing or does not match the confirmation. Store errors throw ResultStoreException.</summary>
    public static async Task<ConfirmedTarget?> ReadAsync(Batch batch, Decision active, ITargetDocumentReader targets, CancellationToken ct)
    {
        var customerId = batch.CompanyId.ToString("D");
        var projectId = batch.Id.ToString("D");
        var bytes = await targets.GetAsync($"customers/{customerId}/projects/{projectId}/target_confirmed/{active.Target}.json", ct);
        if (bytes is null) return null;
        try
        {
            var root = ResultDigest.Parse(bytes, out var owner);
            using (owner)
            {
                if (!Is(root, "version", active.Target) || !Is(root, "status", "confirmed") ||
                    !Is(root, "structure_fingerprint", active.Note ?? "") || !Is(root, "decision_id", active.Id.ToString("D")) ||
                    !root.TryGetProperty("scope", out var scope) || !Is(scope, "customer_id", customerId) || !Is(scope, "project_id", projectId) ||
                    !root.TryGetProperty("structure", out var structure) || ResultDigest.Compute(structure) != active.Note)
                    return null;
                var columns = new List<ConfirmedTargetColumn>();
                var tables = new List<TargetTableDoc>();
                foreach (var table in structure.GetProperty("tables").EnumerateArray())
                {
                    var tableId = table.GetProperty("table_id").GetString()!;
                    var tableColumns = new List<TargetColumnDoc>();
                    foreach (var column in table.GetProperty("columns").EnumerateArray())
                    {
                        var item = new TargetColumnDoc(column.GetProperty("column_id").GetString()!,
                            column.GetProperty("name").GetString()!, column.GetProperty("data_type").GetString()!,
                            column.GetProperty("term_id").GetString()!);
                        tableColumns.Add(item);
                        columns.Add(new(tableId, item.ColumnId, item.Name, item.DataType, item.TermId));
                    }
                    tables.Add(new(tableId, table.GetProperty("name").GetString()!, tableColumns));
                }
                return new ConfirmedTarget(active.Target, active.Note!, ResultDigest.Compute(root), columns)
                {
                    Structure = new TargetStructure(structure.GetProperty("version").GetString()!, tables),
                    CustomerProvided = root.TryGetProperty("customer_provided", out var supplied) &&
                        (supplied.ValueKind is JsonValueKind.True or JsonValueKind.False) ? supplied.GetBoolean() : null,
                };
            }
        }
        catch (Exception e) when (e is JsonException or ArgumentException or InvalidOperationException or KeyNotFoundException or DecoderFallbackException)
        {
            return null;
        }
    }

    static bool Is(JsonElement json, string property, string expected) =>
        json.ValueKind == JsonValueKind.Object && json.TryGetProperty(property, out var item) &&
        item.ValueKind == JsonValueKind.String && item.GetString() == expected;
}

/// <summary>
/// Strict comparison of the screen's Target draft with the server's confirmed Target.
/// The draft is never authoritative. The real confirm contract (frontend buildTargetConfirmBody) turns one analysed draft into one table whose
/// column_id is the draft column id (target-N), name is the draft name, data_type is the draft type and term_id is the resolved candidate ("" for a new column).
/// So exactly one confirmed table must contain the same columns, with the same ids, names, types and terms, and no others.
/// </summary>
public static class TargetDraftBinder
{
    public static IReadOnlyList<TargetBinding>? Bind(JsonElement targetDraft, string? publicEdition, ConfirmedTarget target)
    {
        if (targetDraft.ValueKind != JsonValueKind.Object || !targetDraft.TryGetProperty("columns", out var columns) ||
            columns.ValueKind != JsonValueKind.Array || columns.GetArrayLength() == 0) return null;
        var expected = new List<(string Id, string Name, string Type, string Term)>();
        foreach (var draft in columns.EnumerateArray())
        {
            var id = Text(draft, "id");
            var name = Text(draft, "name");
            var type = Text(draft, "type");
            var candidate = Text(draft, "standardCandidateId");
            var term = candidate is null ? "" : DirectCsvNative.ResolvePublicTermId(candidate, publicEdition);
            if (id is null || name is null || type is null || term is null) return null;
            expected.Add((id, name, type, term));
        }
        if (expected.Select(column => column.Id).Distinct(StringComparer.Ordinal).Count() != expected.Count) return null;

        var matching = target.Columns.GroupBy(column => column.TableId).Where(table =>
            table.Count() == expected.Count && expected.All(want => table.Any(column =>
                column.ColumnId == want.Id && column.Name == want.Name && column.DataType == want.Type && column.TermId == want.Term))).ToList();
        // Two identical tables would make the binding ambiguous, so nothing is registered.
        if (matching.Count != 1) return null;
        return expected.Select(want => new TargetBinding(want.Id, matching[0].Key, want.Id)).ToList();
    }

    static string? Text(JsonElement json, string property) =>
        json.TryGetProperty(property, out var item) && item.ValueKind == JsonValueKind.String ? item.GetString() : null;
}

public sealed record WebResultInput(string Kind, Guid BatchId, string? RequestId, string FileId, SourceSchemaView CurrentSource,
    JsonElement TargetDraft, string? PublicEdition, JsonElement Response, JsonElement? RuleMapping, string Actor);

public sealed record RegistrationOutcome(string State, string? Reason, MappingResultRecord? Record)
{
    public static RegistrationOutcome Skipped(string reason) => new("skipped", reason, null);

    /// <summary>Fields added to the existing response. No version is ever included unless the result was durably registered.</summary>
    public Dictionary<string, object?> Fields()
    {
        var fields = new Dictionary<string, object?> { ["registration"] = new { state = State, reason = Reason } };
        if (Record is null) return fields;
        fields["resultVersion"] = Record.ResultVersion;
        fields["resultFingerprint"] = Record.ResultFingerprint;
        fields["targetVersion"] = Record.TargetVersion;
        fields["targetFingerprint"] = Record.TargetFingerprint;
        fields["structureFingerprint"] = Record.StructureFingerprint;
        fields["resultRequestId"] = Record.RequestId;
        return fields;
    }
}

public static class MappingResultRegistrar
{
    public const string SchemaVersion = "maps-web-mapping-result-1";
    public const string RuleKind = "rule_preview";
    public const string AiKind = "ai_mapping_suggestions";
    public const string KeyPrefix = "ai/web-results/";

    public static string ObjectKey(string customerId, string projectId, string requestId) =>
        $"{KeyPrefix}customers/{customerId}/projects/{projectId}/batches/{projectId}/requests/{requestId}.json";

    /// <summary>Registration never changes or blocks the existing recommendation response; it only reports its own state.</summary>
    public static async Task<RegistrationOutcome> RegisterAsync(IServiceProvider services, WebResultInput input, CancellationToken ct)
    {
        try
        {
            return await RegisterCoreAsync(services, input, ct);
        }
        catch (Exception e) when (e is ResultStoreException or TargetStoreException)
        {
            return new("failed", "MAPPING_RESULT_STORE_FAILED", null);
        }
        catch (Exception e) when (e is DbUpdateException or ArgumentException or InvalidOperationException)
        {
            return new("failed", "MAPPING_RESULT_REGISTRATION_FAILED", null);
        }
    }

    static async Task<RegistrationOutcome> RegisterCoreAsync(IServiceProvider services, WebResultInput input, CancellationToken ct)
    {
        var writer = services.GetRequiredService<IMappingResultWriter>();
        if (!writer.Writable) return RegistrationOutcome.Skipped("store_not_configured");
        var db = services.GetRequiredService<MapsDbContext>();
        var batch = await db.Batches.AsNoTracking().FirstOrDefaultAsync(x => x.Id == input.BatchId && x.FinishedAt == null && x.RejectedAt == null, ct);
        if (batch is null) return RegistrationOutcome.Skipped("batch_not_open");
        var active = await TargetEndpoints.ActiveAsync(db, input.BatchId, ct);
        if (active is null) return RegistrationOutcome.Skipped("target_not_confirmed");
        if (input.TargetDraft.ValueKind != JsonValueKind.Object) return RegistrationOutcome.Skipped("no_target_draft");
        if (input.RequestId is not null && !TargetEndpoints.Id(input.RequestId)) return new("rejected", "request_id_invalid", null);

        var target = await ConfirmedTargetReader.ReadAsync(batch, active, services.GetRequiredService<ITargetDocumentReader>(), ct);
        if (target is null) return new("failed", "target_document_unverified", null);
        var bindings = TargetDraftBinder.Bind(input.TargetDraft, input.PublicEdition, target);
        if (bindings is null) return new("rejected", "target_draft_mismatch", null);

        // A result without a verified review pin remains a preview, not approval authority.
        var evidence = await services.GetRequiredService<MappingReviewEvidenceReader>()
            .ReadAsync(batch, input.FileId, input.CurrentSource, ct);
        return await StoreAsync(db, writer, batch, input, target, bindings, evidence, ct);
    }

    // Only the server start endpoint supplies these verified inputs, not a client draft.
    internal static async Task<RegistrationOutcome> RegisterConfirmedAsync(IServiceProvider services,
        Batch batch, ConfirmedTarget target, Stage12SourceBinding source, SourceSchemaView view,
        MappingReviewEvidence evidence, string actor, CancellationToken ct, HttpContext? recommendation = null,
        Guid? fileId = null, string? siblingFileId = null, IReadOnlyList<MappingColumnContext>? contexts = null)
    {
        var writer = services.GetRequiredService<IMappingResultWriter>();
        if (!writer.Writable) return RegistrationOutcome.Skipped("store_not_configured");
        var db = services.GetRequiredService<MapsDbContext>();
        var (response, bindings) = DirectCsvNative.BuildConfirmedMapping(view, target, ct);
        var input = new WebResultInput(RuleKind, batch.Id, null, source.FileId, view,
            default, null, response, null, actor);
        if (recommendation is not null)
        {
            var otherRevisions = TargetEndpoints.OtherConfirmedRevisions(db, batch.Id, target.Version);
            var initial = await TargetEndpoints.ActiveAsync(db, batch.Id, ct);
            var scopedResults = db.MappingResultRecords.AsNoTracking().Where(r => r.BatchId == batch.Id);
            scopedResults = fileId is null
                ? scopedResults.Where(r => !otherRevisions.Contains(r.TargetVersion))
                : scopedResults.Where(r => r.SourceFileId == fileId && r.TargetVersion == target.Version);
            var initialResult = await scopedResults.OrderByDescending(r => r.Sequence)
                .Select(r => (Guid?)r.Id).FirstOrDefaultAsync(ct);
            if (initial is null || initial.Target != target.Version || initial.Note != target.StructureFingerprint)
                return RegistrationOutcome.Skipped("MAPPING_AI_SCOPE_CHANGED");

            var mapping = response.GetProperty("mapping");
            var rows = mapping.GetProperty("targets").EnumerateArray().ToArray();
            // Do not replace existing rule candidates, including ambiguous/type-review links.
            var linked = rows.SelectMany(row => row.GetProperty("candidates").EnumerateArray())
                .Select(row => row.GetProperty("sourceId").GetString()).ToHashSet(StringComparer.Ordinal);
            var unused = view.Columns.OrderBy(c => c.Position).Select(c =>
                MappingCustomerContext.Attach(new MappingAiSource($"column-{c.Position}", c.Name, c.InferredType ?? "unknown"),
                    source.FileId, c.Name, contexts))
                .Where(c => !linked.Contains(c.Id)).ToArray();
            var unmatched = rows.Where(row => row.GetProperty("status").GetString() == "unmapped" &&
                row.GetProperty("candidates").GetArrayLength() == 0).Select(row =>
                new MappingAiTarget(row.GetProperty("id").GetString()!, row.GetProperty("name").GetString()!,
                    row.GetProperty("type").GetString()!)).ToArray();
            var modelUsed = false;
            IReadOnlyDictionary<string, MappingAiAnswer> answers = new Dictionary<string, MappingAiAnswer>();
            if (unused.Length > 0 && unmatched.Length > 0)
            {
                if (unused.Length > 64 || unmatched.Length > 64)
                    return RegistrationOutcome.Skipped("MAPPING_AI_SCOPE_LIMIT");
                if (!AzureOpenAiEvidenceAssistant.IsEnabled(services.GetRequiredService<IConfiguration>()))
                    return RegistrationOutcome.Skipped("AZURE_OPENAI_UNAVAILABLE");
                try
                {
                    // Table-qualified names disambiguate identical column names across confirmed tables.
                    var qualified = unmatched.Select(t => t with
                    {
                        Name = bindings.Single(b => b.TargetId == t.Id).TableId + "." + t.Name
                    }).ToArray();
                    answers = await AzureOpenAiMappingSuggestionAssistant.GenerateAsync(recommendation, unused, qualified);
                    modelUsed = true;
                }
                catch (AzureEvidenceUnavailableException)
                {
                    return RegistrationOutcome.Skipped("AZURE_OPENAI_UNAVAILABLE");
                }
            }
            var suggestions = unmatched.Select(t =>
            {
                var answer = answers.GetValueOrDefault(t.Id);
                var candidate = answer?.SourceId is null ? null : unused.Single(s => s.Id == answer.SourceId);
                return new
                {
                    targetId = t.Id, targetColumn = t.Name, targetType = t.Type,
                    sourceId = candidate?.Id, sourceColumn = candidate?.Name, sourceType = candidate?.Type,
                    status = candidate is null ? "held" : "suggested",
                    typeReviewRequired = candidate is not null && candidate.Type != t.Type &&
                        !(candidate.Type == "integer" && t.Type == "decimal"),
                    reason = answer?.Reason ?? "남은 원본 컬럼이 없어 추천을 보류합니다."
                };
            }).ToArray();
            var final = JsonSerializer.SerializeToElement(new
            {
                mode = "mapping_ai_suggestions", revision = view.Revision, modelUsed,
                approvalEligible = false, executionAllowed = false,
                existingRuleTargets = rows.Count(row => row.GetProperty("status").GetString() == "candidate"),
                unmatchedTargetCount = unmatched.Length,
                suggestedCount = suggestions.Count(s => s.status == "suggested"), suggestions
            }, new JsonSerializerOptions(JsonSerializerDefaults.Web));
            // A recommendation cannot replace a result after a user has made a server decision.
            var latest = await TargetEndpoints.ActiveAsync(db, batch.Id, ct);
            var latestResult = await scopedResults.OrderByDescending(r => r.Sequence)
                .Select(r => (Guid?)r.Id).FirstOrDefaultAsync(ct);
            var latestView = await BronzeSourceEndpoints.CurrentViewAsync(batch.Id, source.FileId,
                services.GetRequiredService<ISourceSchemaReader>(), ct);
            var latestEvidence = latestView is null || latestView.Revision != view.Revision ||
                latestView.SchemaId != view.SchemaId || latestView.SchemaHash != view.SchemaHash || latestView.TypeProfileSha256 != view.TypeProfileSha256
                ? null : await services.GetRequiredService<MappingReviewEvidenceReader>().ReadAsync(batch, source.FileId, latestView, ct);
            if (latest is null || latest.Id != initial.Id || latest.Target != initial.Target ||
                latest.Note != initial.Note || latestResult != initialResult || latestEvidence != evidence ||
                await TargetEndpoints.HasCurrentMappingDecisionsAsync(db, batch.Id, target.Version, ct, siblingFileId))
                return RegistrationOutcome.Skipped("MAPPING_AI_SCOPE_CHANGED");
            input = input with { Kind = AiKind, Response = final, RuleMapping = mapping };
        }
        return await StoreAsync(db, writer, batch, input, target, bindings, evidence, ct);
    }

    static async Task<RegistrationOutcome> StoreAsync(MapsDbContext db, IMappingResultWriter writer,
        Batch batch, WebResultInput input, ConfirmedTarget target, IReadOnlyList<TargetBinding> bindings,
        MappingReviewEvidence? evidence, CancellationToken ct)
    {
        var customerId = batch.CompanyId.ToString("D");
        var projectId = batch.Id.ToString("D");
        var content = Wrapper(input, customerId, projectId, target, bindings, requestId: null, evidence: evidence);
        var requestId = input.RequestId ?? "auto-" + Convert.ToHexStringLower(SHA256.HashData(CanonicalJson.Bytes(content)))[..32];
        var document = Wrapper(input, customerId, projectId, target, bindings, requestId, evidence);
        var bytes = CanonicalJson.Bytes(document);
        var fingerprint = Convert.ToHexStringLower(SHA256.HashData(bytes));
        var key = ObjectKey(customerId, projectId, requestId);

        for (var attempt = 0; attempt < 2; attempt++)
        {
            var existing = await db.MappingResultRecords.AsNoTracking().FirstOrDefaultAsync(x => x.BatchId == input.BatchId && x.RequestId == requestId, ct);
            if (existing is not null)
                return existing.ResultFingerprint == fingerprint && existing.TargetFingerprint == target.DocumentFingerprint
                    ? new("registered", "already_registered", existing)
                    : new("rejected", "request_conflict", null);

            // Content-addressed by request id and created conditionally, so an object is never overwritten.
            await writer.PutAsync(key, bytes, ct);
            var sequence = (await db.MappingResultRecords.Where(x => x.BatchId == input.BatchId).MaxAsync(x => (int?)x.Sequence, ct) ?? 0) + 1;
            var record = new MappingResultRecord
            {
                BatchId = input.BatchId, SourceFileId = Guid.TryParseExact(input.FileId, "D", out var sourceFileId) ? sourceFileId : null,
                Sequence = sequence, ResultVersion = $"result-{sequence:D3}", ResultFingerprint = fingerprint,
                RequestId = requestId, PipelineBatchId = projectId, ObjectKey = key, TargetVersion = target.Version,
                TargetFingerprint = target.DocumentFingerprint, StructureFingerprint = target.StructureFingerprint, RegisteredBy = input.Actor,
            };
            db.MappingResultRecords.Add(record);
            try
            {
                await db.SaveChangesAsync(ct);
                return new("registered", null, record);
            }
            catch (DbUpdateException)
            {
                db.ChangeTracker.Clear();
            }
        }
        return new("failed", "MAPPING_RESULT_REGISTRATION_CONFLICT", null);
    }

    static Dictionary<string, object?> Wrapper(WebResultInput input, string customerId, string projectId, ConfirmedTarget target,
        IReadOnlyList<TargetBinding> bindings, string? requestId, MappingReviewEvidence? evidence)
    {
        var document = new Dictionary<string, object?>
        {
            ["schema_version"] = SchemaVersion,
            ["kind"] = input.Kind,
            ["scope"] = new Dictionary<string, object?> { ["customer_id"] = customerId, ["project_id"] = projectId, ["batch_id"] = projectId },
            ["source"] = new Dictionary<string, object?>
            {
                ["file_id"] = input.FileId, ["revision"] = input.CurrentSource.Revision,
                ["schema_id"] = input.CurrentSource.SchemaId, ["schema_hash"] = input.CurrentSource.SchemaHash,
                ["type_profile_sha256"] = input.CurrentSource.TypeProfileSha256,
            },
            ["target"] = new Dictionary<string, object?>
            {
                ["version"] = target.Version, ["structure_fingerprint"] = target.StructureFingerprint, ["document_fingerprint"] = target.DocumentFingerprint,
            },
            ["target_binding"] = bindings.Select(b => (object?)new Dictionary<string, object?>
                { ["target_id"] = b.TargetId, ["table_id"] = b.TableId, ["column_id"] = b.ColumnId }).ToList(),
            ["rule_mapping"] = input.RuleMapping is { } mapping ? ResultDigest.ToTree(mapping) : null,
            ["response"] = ResultDigest.ToTree(input.Response),
        };
        if (evidence is not null) document["review_evidence"] = ResultDigest.ToTree(evidence.ToJson());
        if (requestId is not null) document["request_id"] = requestId;
        return document;
    }

    public enum ReplayState { None, Replay, Conflict, Failed }

    public sealed class ReplayResult : IDisposable
    {
        public ReplayState State { get; init; }
        public ResultFailure Failure { get; init; }
        public MappingResultRecord? Record { get; init; }
        public VerifiedResult? Verified { get; init; }
        public void Dispose() => Verified?.Dispose();
    }

    /// <summary>
    /// A retry with a client-supplied requestId. The stored result is returned only after it is fully re-verified (digest, scope, current confirmed Target
    /// document fingerprint, current Source revision) and only when the retry carries the same input (same kind, Source file and rule mapping).
    /// Anything else is a conflict or a failure; the model is never called and a different stored result is never returned.
    /// </summary>
    public static async Task<ReplayResult> ReplayAsync(IServiceProvider services, Guid batchId, string requestId, string fileId, JsonElement ruleMapping, CancellationToken ct)
    {
        var db = services.GetRequiredService<MapsDbContext>();
        var record = await db.MappingResultRecords.AsNoTracking().FirstOrDefaultAsync(x => x.BatchId == batchId && x.RequestId == requestId, ct);
        if (record is null) return new() { State = ReplayState.None };
        if (!record.ObjectKey.StartsWith(KeyPrefix, StringComparison.Ordinal)) return new() { State = ReplayState.Conflict };
        var batch = await db.Batches.AsNoTracking().FirstOrDefaultAsync(x => x.Id == batchId && x.FinishedAt == null && x.RejectedAt == null, ct);
        var active = batch is null ? null : await TargetEndpoints.ActiveAsync(db, batchId, ct);
        if (batch is null || active is null) return new() { State = ReplayState.Failed, Failure = ResultFailure.TargetNotConfirmed };
        if (active.Target != record.TargetVersion || active.Note != record.StructureFingerprint)
            return new() { State = ReplayState.Failed, Failure = ResultFailure.TargetMismatch };

        var verified = await WebResultVerifier.VerifyAsync(batch, active, record, services.GetRequiredService<IMappingResultReader>(),
            services.GetRequiredService<ITargetDocumentReader>(), services.GetRequiredService<ISourceSchemaReader>(), ct);
        if (verified.Failure != ResultFailure.None) return new() { State = ReplayState.Failed, Failure = verified.Failure };
        var stored = verified.Envelope;
        var sameInput = stored.TryGetProperty("kind", out var kind) && kind.GetString() == AiKind &&
            stored.TryGetProperty("source", out var source) && source.TryGetProperty("file_id", out var file) && file.GetString() == fileId &&
            stored.TryGetProperty("rule_mapping", out var storedMapping) && ruleMapping.ValueKind == JsonValueKind.Object &&
            storedMapping.ValueKind == JsonValueKind.Object && ResultDigest.Compute(storedMapping) == ResultDigest.Compute(ruleMapping);
        if (!sameInput) { verified.Dispose(); return new() { State = ReplayState.Conflict }; }
        return new() { State = ReplayState.Replay, Record = record, Verified = verified };
    }
}

/// <summary>Verifies a stored web-generated result on read: digest, scope, request, confirmed target pins and current Source revision.</summary>
public static class WebResultVerifier
{
    public static async Task<VerifiedResult> VerifyAsync(Batch batch, Decision active, MappingResultRecord record, IMappingResultReader results,
        ITargetDocumentReader targets, ISourceSchemaReader sources, CancellationToken ct)
    {
        try
        {
            var target = await ConfirmedTargetReader.ReadAsync(batch, active, targets, ct);
            if (target is null) return new() { Failure = ResultFailure.TargetMismatch, Detail = "target_document" };
            if (target.DocumentFingerprint != record.TargetFingerprint) return new() { Failure = ResultFailure.TargetMismatch, Detail = "target_fingerprint" };
            var bytes = await results.GetAsync(record.ObjectKey, ct);
            if (bytes is null) return new() { Failure = ResultFailure.Missing };
            var root = ResultDigest.Parse(bytes, out var owner);
            var success = false;
            try
            {
                if (ResultDigest.Compute(root) != record.ResultFingerprint) return new() { Failure = ResultFailure.FingerprintMismatch };
                var customerId = batch.CompanyId.ToString("D");
                var projectId = batch.Id.ToString("D");
                if (!Str(root, "schema_version", MappingResultRegistrar.SchemaVersion) || !Str(root, "request_id", record.RequestId) ||
                    !root.TryGetProperty("scope", out var scope) || !Str(scope, "customer_id", customerId) ||
                    !Str(scope, "project_id", projectId) || !Str(scope, "batch_id", projectId))
                    return new() { Failure = ResultFailure.ScopeMismatch };
                if (!root.TryGetProperty("target", out var pinned) || !Str(pinned, "version", record.TargetVersion) ||
                    !Str(pinned, "structure_fingerprint", record.StructureFingerprint) || !Str(pinned, "document_fingerprint", record.TargetFingerprint))
                    return new() { Failure = ResultFailure.TargetMismatch, Detail = "result_target" };
                if (!root.TryGetProperty("source", out var source) || source.GetProperty("file_id").GetString() is not { } fileId)
                    return new() { Failure = ResultFailure.Invalid };
                var registry = await sources.GetRegistryAsync(batch.Id, fileId, ct);
                var (view, _) = registry is null ? (null, "metadata_not_configured") : SourceSchemaEvaluator.Evaluate(batch.Id, fileId, registry);
                if (view is null) return new() { Failure = ResultFailure.SourceUnavailable };
                if (!Str(source, "revision", view.Revision)) return new() { Failure = ResultFailure.SourceChanged };
                if (source.TryGetProperty("type_profile_sha256", out var profile) && profile.ValueKind != JsonValueKind.Null &&
                    (profile.ValueKind != JsonValueKind.String || profile.GetString() != view.TypeProfileSha256))
                    return new() { Failure = ResultFailure.SourceChanged, Detail = "type_profile_changed" };
                success = true;
                var verified = new VerifiedResult
                {
                    Failure = ResultFailure.None, ResultFingerprint = record.ResultFingerprint, TargetVersion = record.TargetVersion,
                    TargetFingerprint = record.TargetFingerprint, StructureFingerprint = record.StructureFingerprint, ObjectKey = record.ObjectKey, Envelope = root,
                };
                verified.Own(owner);
                return verified;
            }
            finally
            {
                if (!success) owner.Dispose();
            }
        }
        catch (ResultStoreException e) when (e.Message.Contains("not configured", StringComparison.Ordinal))
        {
            return new() { Failure = ResultFailure.StoreNotConfigured };
        }
        catch (ResultStoreException)
        {
            return new() { Failure = ResultFailure.StoreFailed };
        }
        catch (Exception e) when (e is JsonException or ArgumentException or InvalidOperationException or KeyNotFoundException or DecoderFallbackException)
        {
            return new() { Failure = ResultFailure.Invalid };
        }
    }

    static bool Str(JsonElement json, string property, string expected) =>
        json.ValueKind == JsonValueKind.Object && json.TryGetProperty(property, out var item) &&
        item.ValueKind == JsonValueKind.String && item.GetString() == expected;
}
