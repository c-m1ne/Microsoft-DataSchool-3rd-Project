using System.Text.Json;
using System.Text.RegularExpressions;
using Maps.Api.Endpoints;

namespace Maps.Api.Integrations;

public sealed record MappingReviewSource(string ColumnId, string Name, string SourceDataType, string? InferredType);
public sealed record MappingReviewTarget(string TableId, string ColumnId, string Name, string DataType, bool IsPrimaryKey);
public sealed record MappingReviewCandidate(string SourceColumnId, string TargetTableId, string TargetColumnId, string Kind, string? Reason = null);

/// <summary>Server-derived review inventory from the exact verified result, never a release plan.</summary>
public sealed record MappingReviewScope(string SystemId, string TableId, string SourceTable,
    IReadOnlyList<MappingReviewSource> Sources, IReadOnlyList<MappingReviewTarget> Targets,
    IReadOnlyList<MappingReviewCandidate> Candidates, string RecommendationKind = "rule_preview", bool ModelUsed = false)
{
    static string? Text(JsonElement row, string name) =>
        row.ValueKind == JsonValueKind.Object && row.TryGetProperty(name, out var value) &&
        value.ValueKind == JsonValueKind.String ? value.GetString() : null;
    static JsonElement Property(JsonElement row, string name) =>
        row.ValueKind == JsonValueKind.Object && row.TryGetProperty(name, out var value) ? value : default;
    static IEnumerable<JsonElement> Rows(JsonElement value) =>
        value.ValueKind == JsonValueKind.Array ? value.EnumerateArray().ToArray() : [];

    public static MappingReviewScope Create(Stage12SourceBinding source, SourceSchemaView view,
        ConfirmedTarget target, TargetDesignSelectionStore.StoredDesign design, JsonElement envelope)
    {
        var sources = view.Columns.Select(c => new MappingReviewSource($"column-{c.Position}", c.Name,
            c.SourceDataType, c.InferredType)).ToArray();
        var physical = design.Tables.SelectMany(t => t.Columns!.Select(c =>
            (t.TableId, c.ColumnId, c.DataType, IsPk: c.ColumnId == t.PrimaryKeyColumnId)))
            .ToDictionary(c => (c.TableId, c.ColumnId));
        var targets = target.Columns.Select(c =>
        {
            var p = physical[(c.TableId, c.ColumnId)];
            return new MappingReviewTarget(c.TableId, c.ColumnId, c.Name, p.DataType, p.IsPk);
        }).ToArray();
        var sourceIds = sources.Select(c => c.ColumnId).ToHashSet(StringComparer.Ordinal);
        var bindings = Rows(Property(envelope, "target_binding")).ToDictionary(
            b => Text(b, "target_id")!, b => (Table: Text(b, "table_id")!, Column: Text(b, "column_id")!),
            StringComparer.Ordinal);
        var candidates = new List<MappingReviewCandidate>();
        void Add(string? sourceId, string? targetId, string kind, string? reason = null)
        {
            if (sourceId is null || targetId is null || !sourceIds.Contains(sourceId) ||
                !bindings.TryGetValue(targetId, out var bound) ||
                !targets.Any(t => t.TableId == bound.Table && t.ColumnId == bound.Column)) return;
            var candidate = new MappingReviewCandidate(sourceId, bound.Table, bound.Column, kind, reason);
            if (!candidates.Contains(candidate)) candidates.Add(candidate);
        }

        var response = Property(envelope, "response");
        var ruleMapping = Property(envelope, "rule_mapping");
        if (ruleMapping.ValueKind != JsonValueKind.Object) ruleMapping = Property(response, "mapping");
        foreach (var row in Rows(Property(ruleMapping, "targets")))
        {
            var hits = Rows(Property(row, "candidates")).ToArray();
            if (Text(row, "status") == "candidate" && hits.Length == 1)
                Add(Text(hits[0], "sourceId"), Text(row, "id"), "rule");
        }
        foreach (var row in Rows(Property(response, "suggestions")))
            if (Text(row, "status") == "suggested")
                Add(Text(row, "sourceId"), Text(row, "targetId"), "ai", Text(row, "reason"));

        var kind = Text(envelope, "kind") == MappingResultRegistrar.AiKind
            ? MappingResultRegistrar.AiKind : MappingResultRegistrar.RuleKind;
        var modelUsed = kind == MappingResultRegistrar.AiKind && Property(response, "modelUsed").ValueKind == JsonValueKind.True;
        return new(source.SystemId, source.TableId, source.SourceTable, sources, targets, candidates, kind, modelUsed);
    }

    public bool Accepts(string targetColumnId, MappingDecisionBody body)
    {
        if (body.Source is not { } source || source.SystemId != SystemId || source.TableId != TableId ||
            Sources.SingleOrDefault(c => c.ColumnId == source.ColumnId) is not { } original ||
            !string.IsNullOrWhiteSpace(body.CodeMappingRule)) return false;
        var overrideReview = body.SelectionKind == "reviewer_override" &&
            !string.IsNullOrWhiteSpace(body.OverrideReason) && body.OverrideReason.Trim().Length <= 500;
        if (body.Decision == "reject")
            return overrideReview && targetColumnId == original.ColumnId && body.TargetTableId is null &&
                body.MappingType is null && body.ProcessType is null && string.IsNullOrWhiteSpace(body.TransformationRule);
        if (body.Decision != "approve") return false;
        if (body.MappingType == "EXCLUDE")
            return overrideReview && targetColumnId == original.ColumnId && body.TargetTableId is null &&
                body.ProcessType == "NONE" && string.IsNullOrWhiteSpace(body.TransformationRule);
        var target = Targets.SingleOrDefault(t => t.TableId == body.TargetTableId && t.ColumnId == targetColumnId);
        if (target is null) return false;
        if (!overrideReview && !((body.SelectionKind is null or "recommended") &&
            body.ProcessType == "COPY" && Candidates.Any(c => c.SourceColumnId == original.ColumnId &&
                c.TargetTableId == target.TableId && c.TargetColumnId == target.ColumnId))) return false;
        if (body.ProcessType == "COPY")
            return body.MappingType == (original.Name == target.Name ? "DIRECT" : "RENAME") &&
                (string.IsNullOrWhiteSpace(body.TransformationRule) || body.TransformationRule == "COPY");
        if (!overrideReview || body.MappingType != "TRANSFORM" || body.ProcessType != "FORMAT" ||
            string.IsNullOrEmpty(body.TransformationRule) || body.TransformationRule.Length > 256) return false;
        try
        {
            using var doc = JsonDocument.Parse(body.TransformationRule);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object || root.EnumerateObject().Count() != 2 ||
                !root.EnumerateObject().All(p => p.Name is "op" or "args")) return false;
            var op = Text(root, "op");
            var args = Property(root, "args");
            var format = Text(args, "format");
            return args.ValueKind == JsonValueKind.Object && args.EnumerateObject().Count() == 1 &&
                format is { Length: > 0 and <= 40 } &&
                Regex.IsMatch(format, @"\A[yMdHhmsSaZXxz'\-/:.\s]{1,40}\z") &&
                (op == "parse_date" && target.DataType == "DATE" ||
                 op == "parse_timestamp" && (target.DataType is "TIMESTAMP" or "DATETIME"));
        }
        catch (JsonException) { return false; }
    }
}
