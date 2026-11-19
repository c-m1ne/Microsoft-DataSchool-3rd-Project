using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Maps.Api.Integrations;

public static class AiPreviewValidator
{
    const string ResultFields = "schema_version request_id scope source_identity source_batch_id input_fingerprint source_snapshot_fingerprint binding_fingerprint reference_fingerprints standardization unresolved needsReview approval_eligible execution_allowed model_used remote_state_verified status blockers";

    public static void Check(bool valid, string reason)
    {
        if (!valid) throw new AiPreviewInvalidException(reason);
    }

    public static void Identifier(string value) => Check(Regex.IsMatch(value,
        "^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$") && !Regex.IsMatch(value,
        "^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$", RegexOptions.IgnoreCase), "Invalid preview identity");

    public static void Fingerprint(string value) => Check(Regex.IsMatch(value, "^[a-f0-9]{64}$"),
        "Invalid preview fingerprint");

    static void Fields(JsonElement value, string fields)
    {
        Check(value.ValueKind == JsonValueKind.Object &&
            value.EnumerateObject().Select(p => p.Name).ToHashSet(StringComparer.Ordinal)
                .SetEquals(fields.Split(' ')), "Unexpected preview fields");
    }

    static string Text(JsonElement value, int limit = 256)
    {
        Check(value.ValueKind == JsonValueKind.String, "Preview text required");
        var text = value.GetString()!;
        Check(text.Length > 0 && text.Length <= limit && !string.IsNullOrWhiteSpace(text), "Invalid preview text");
        return text;
    }

    static void False(JsonElement value) => Check(value.ValueKind == JsonValueKind.False,
        "Preview cannot grant authority");

    static void Inspect(JsonElement value, int depth = 0)
    {
        Check(depth <= 64, "Preview nesting too deep");
        if (value.ValueKind == JsonValueKind.Object)
        {
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (var item in value.EnumerateObject())
            {
                Check(names.Add(item.Name), "Duplicate JSON key");
                if (item.Name is "approval_eligible" or "auto_approve_eligible" or
                    "execution_allowed" or "execution_eligible") False(item.Value);
                Inspect(item.Value, depth + 1);
            }
        }
        else if (value.ValueKind == JsonValueKind.Array)
            foreach (var item in value.EnumerateArray()) Inspect(item, depth + 1);
    }

    static string[] Reasons(JsonElement value)
    {
        Check(value.ValueKind == JsonValueKind.Array && value.GetArrayLength() <= 256,
            "Invalid preview evidence");
        return value.EnumerateArray().Select(item => Text(item, 512)).ToArray();
    }

    public static AiReviewSnapshot Project(ReadOnlyMemory<byte> bytes, AiReviewBinding binding)
    {
        Check(bytes.Length is > 0 and <= AiPreviewReadLimits.MaxBytes, "Invalid preview payload size");
        using var document = JsonDocument.Parse(bytes, new JsonDocumentOptions { MaxDepth = 64 });
        var envelope = document.RootElement;
        Inspect(envelope);
        Fields(envelope, "result revision");
        var result = envelope.GetProperty("result");
        Fields(result, ResultFields);
        Fingerprint(binding.Revision);
        Check(Text(envelope.GetProperty("revision")) == binding.Revision &&
            Digest(result) == binding.Revision, "Preview revision mismatch");
        Check(Text(result.GetProperty("schema_version")) == "maps-recommendation-workflow-preview-1" &&
            Text(result.GetProperty("status")) == "recommendations_prepared_not_authorized" &&
            result.GetProperty("needsReview").ValueKind == JsonValueKind.True,
            "Unsupported preview state");
        foreach (var key in new[] { "model_used", "remote_state_verified" }) False(result.GetProperty(key));
        foreach (var key in new[] { "input_fingerprint", "binding_fingerprint", "source_snapshot_fingerprint" })
            Fingerprint(Text(result.GetProperty(key)));
        Check(Text(result.GetProperty("source_snapshot_fingerprint")) == binding.SourceSnapshotFingerprint,
            "Preview Source snapshot mismatch");
        Fields(result.GetProperty("scope"), "customer_id project_id");
        Check(Text(result.GetProperty("scope").GetProperty("customer_id")) == binding.CustomerId &&
            Text(result.GetProperty("scope").GetProperty("project_id")) == binding.ProjectId &&
            Text(result.GetProperty("source_batch_id")) == binding.SourceBatchId &&
            Text(result.GetProperty("request_id")) == binding.RequestId, "Preview scope mismatch");
        var identity = result.GetProperty("source_identity");
        Fields(identity, "system_id table_id schema_snapshot_id");
        foreach (var item in identity.EnumerateObject()) Identifier(Text(item.Value));
        var references = result.GetProperty("reference_fingerprints");
        Fields(references, "project public");
        Fingerprint(Text(references.GetProperty("project")));
        if (references.GetProperty("public").ValueKind != JsonValueKind.Null)
            Fingerprint(Text(references.GetProperty("public")));
        Check(Reasons(result.GetProperty("blockers")).Length > 0, "Preview blockers required");
        Check(result.GetProperty("unresolved").ValueKind == JsonValueKind.Array, "Invalid unresolved rows");
        var rows = result.GetProperty("standardization");
        Check(rows.ValueKind == JsonValueKind.Array && rows.GetArrayLength() is > 0 and <= 10000,
            "Invalid preview column coverage");
        var columns = new List<AiReviewColumn>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var row in rows.EnumerateArray())
        {
            var id = Text(row.GetProperty("column_id"));
            Identifier(id);
            Check(seen.Add(id) && Text(row.GetProperty("review_status")) == "not_reviewed" &&
                row.GetProperty("needsReview").ValueKind == JsonValueKind.True,
                "Invalid preview column state");
            False(row.GetProperty("approval_eligible"));
            False(row.GetProperty("execution_eligible"));
            var candidates = new List<AiReviewCandidate>();
            var candidateIds = new HashSet<string>(StringComparer.Ordinal);
            foreach (var (group, origin, basis) in new[] {
                ("public_term_candidates", "public_reference", "public"),
                ("project_term_candidates", "historical_project_standard", "project") })
            {
                var items = row.GetProperty(group);
                Check(items.ValueKind == JsonValueKind.Array && items.GetArrayLength() <= 10000,
                    "Invalid preview candidate group");
                foreach (var candidate in items.EnumerateArray())
                {
                    var reference = Text(candidate.GetProperty("reference_id"));
                    var version = Text(candidate.GetProperty("reference_version"));
                    Identifier(reference);
                    Identifier(version);
                    Check(Text(candidate.GetProperty("origin")) == origin, "Preview reference origin mismatch");
                    False(candidate.GetProperty("approval_eligible"));
                    var candidateId = "candidate-" + Convert.ToHexStringLower(SHA256.HashData(
                        Encoding.UTF8.GetBytes(origin + "\n" + reference + "\n" + version)))[..32];
                    Check(candidateIds.Add(candidateId), "Ambiguous preview candidate");
                    var score = new AiReviewScore(null, "not_measured", null, false);
                    candidates.Add(new(candidateId, version, basis, Text(candidate.GetProperty("name")),
                        "", "", "", "unregistered", new(score, score), Reasons(candidate.GetProperty("hold_reasons")))
                    {
                        MatchEvidence = MatchEvidence(candidate),
                    });
                }
            }
            columns.Add(new(id, Text(identity.GetProperty("table_id")), Text(row.GetProperty("column_name")),
                true, "held", "pending", false, null, candidates.ToArray()));
        }
        return new("1.0", binding.BatchId, binding.Revision, "live",
            new(false, true, false, false, false, false, false), new("unknown", "unknown"),
            new(null, "absent", null), AiReviewSnapshot.EmptyPolicy(), columns.ToArray(), [],
            new("not_ready", null, false));
    }

    static string[] MatchEvidence(JsonElement candidate)
    {
        var evidence = new List<string>();
        if (candidate.TryGetProperty("matched_aliases", out var aliases) &&
            aliases.ValueKind == JsonValueKind.Array && aliases.GetArrayLength() > 0)
            evidence.Add("source_name_alias_match");
        if (candidate.TryGetProperty("business_lexical_evidence", out var lexical) &&
            lexical.ValueKind == JsonValueKind.Object)
        {
            if (lexical.TryGetProperty("explicit_concept_label_match", out var concept) &&
                concept.ValueKind == JsonValueKind.True)
                evidence.Add("business_concept_label_match");
            if (lexical.TryGetProperty("description_exact_label_mention", out var description) &&
                description.ValueKind == JsonValueKind.True)
                evidence.Add("business_description_label_match");
        }
        return evidence.ToArray();
    }

    // Match Python's ensure_ascii=False JSON representation for generated results.
    // Numeric lexemes are preserved: alternate encodings fail closed against the
    // independently pinned revision instead of being treated as equivalent.
    public static string Digest(JsonElement value)
    {
        var text = new StringBuilder();
        WriteCanonical(value, text);
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text.ToString())));
    }

    static void WriteString(string value, StringBuilder output)
    {
        output.Append('"');
        foreach (var rune in value.EnumerateRunes())
        {
            output.Append(rune.Value switch {
                34 => "\\\"", 92 => "\\\\", 8 => "\\b", 12 => "\\f",
                10 => "\\n", 13 => "\\r", 9 => "\\t",
                < 32 => "\\u" + rune.Value.ToString("x4"), _ => rune.ToString() });
        }
        output.Append('"');
    }

    static int CompareUnicode(string? left, string? right)
    {
        var a = left!.EnumerateRunes().Select(r => r.Value).ToArray();
        var b = right!.EnumerateRunes().Select(r => r.Value).ToArray();
        for (var i = 0; i < Math.Min(a.Length, b.Length); i++)
            if (a[i] != b[i]) return a[i].CompareTo(b[i]);
        return a.Length.CompareTo(b.Length);
    }

    static void WriteCanonical(JsonElement value, StringBuilder output)
    {
        switch (value.ValueKind)
        {
            case JsonValueKind.Object:
                output.Append('{');
                var first = true;
                foreach (var item in value.EnumerateObject().OrderBy(p => p.Name,
                    Comparer<string>.Create(CompareUnicode)))
                {
                    if (!first) output.Append(',');
                    first = false;
                    WriteString(item.Name, output);
                    output.Append(':');
                    WriteCanonical(item.Value, output);
                }
                output.Append('}');
                break;
            case JsonValueKind.Array:
                output.Append('[');
                for (var i = 0; i < value.GetArrayLength(); i++)
                {
                    if (i > 0) output.Append(',');
                    WriteCanonical(value[i], output);
                }
                output.Append(']');
                break;
            case JsonValueKind.String: WriteString(value.GetString()!, output); break;
            case JsonValueKind.Number: output.Append(value.GetRawText()); break;
            case JsonValueKind.True: output.Append("true"); break;
            case JsonValueKind.False: output.Append("false"); break;
            case JsonValueKind.Null: output.Append("null"); break;
            default: throw new AiPreviewInvalidException("Unsupported JSON value");
        }
    }
}
