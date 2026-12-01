using Maps.Api.Data;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public static class MappingReviewEndpoints
{
    public sealed record QuestionTurn(string? Role, string? Text);
    public sealed record MappingQuestion(string? ResultVersion, string? ResultFingerprint, string? TargetVersion,
        string? TargetFingerprint, string? TableId, string? Question, List<QuestionTurn>? RecentTurns);

    public static async Task<IResult> AskAsync(Guid batchId, MappingQuestion body, IMappingAuthority authority,
        HttpContext context, CancellationToken ct, Guid? fileId = null)
    {
        context.Response.Headers.CacheControl = "no-store";
        var gate = await authority.CheckAsync(batchId, fileId, ct);
        if (!gate.Allowed || gate.Binding is not { } binding || gate.Scope is not { } scope ||
            body.ResultVersion != binding.ResultVersion || body.ResultFingerprint != binding.ResultFingerprint ||
            body.TargetVersion != binding.TargetVersion || body.TargetFingerprint != binding.TargetFingerprint)
            return Results.Conflict(new { code = "AI_MAPPING_STALE_VERSION" });
        if (body.Question?.Trim() is not { Length: > 0 and <= 240 } question ||
            body.TableId is null || !scope.Targets.Any(t => t.TableId == body.TableId) ||
            body.RecentTurns is { Count: > 6 } ||
            (body.RecentTurns ?? []).Any(t => t is null || t.Role is not ("user" or "assistant") ||
                t.Text is not { Length: > 0 and <= 2400 }))
            return Results.BadRequest(new { code = "AI_MAPPING_REVIEW_INVALID" });
        if (AgentQuestionPrivacy.ContainsIdentifier(question) ||
            (body.RecentTurns ?? []).Any(turn => AgentQuestionPrivacy.ContainsIdentifier(turn.Text)))
            return Results.BadRequest(new { code = "PERSONAL_IDENTIFIER_NOT_ALLOWED" });
        if (!AzureOpenAiEvidenceAssistant.IsEnabled(context.RequestServices.GetRequiredService<IConfiguration>()))
            return Results.Json(new { code = "AZURE_OPENAI_UNAVAILABLE" }, statusCode: 503);
        var evidence = scope.Targets.Where(t => t.TableId == body.TableId).Take(64).Select(t =>
        {
            var matches = scope.Candidates.Where(c => c.TargetTableId == t.TableId && c.TargetColumnId == t.ColumnId)
                .Select(c => scope.Sources.Single(s => s.ColumnId == c.SourceColumnId).Name + " (" + c.Kind + ")" +
                    (string.IsNullOrWhiteSpace(c.Reason) ? "" : ": " + c.Reason)).ToArray();
            return new TargetMappingEvidence(t.Name, t.DataType, matches.Length == 0 ? "no_registered_candidate" : "review_only",
                string.Join(", ", matches), null);
        }).ToArray();
        var sourceSchema = scope.Sources.Where(s => !AgentQuestionPrivacy.ContainsIdentifier(s.Name))
            .Take(64).Select(s => new MappingSourceEvidence(s.Name, s.InferredType ?? s.SourceDataType)).ToArray();
        var history = string.Join("\n", (body.RecentTurns ?? []).Select(t => t.Role + ": " + t.Text));
        try
        {
            var answer = await AzureOpenAiEvidenceAssistant.GenerateAsync(context, question,
                null, null, null, null, ["Selected confirmed table: " + body.TableId],
                businessDefinition: history, mappingCandidates: evidence, sourceSchema: sourceSchema);
            var latest = await authority.CheckAsync(batchId, fileId, ct);
            if (!latest.Allowed || latest.Binding != binding)
                return Results.Conflict(new { code = "AI_MAPPING_STALE_VERSION" });
            return Results.Ok(new { answer, executionAllowed = false });
        }
        catch (AzureEvidenceUnavailableException)
        {
            return Results.Json(new { code = "AZURE_OPENAI_UNAVAILABLE" }, statusCode: 503);
        }
    }

    /// <summary>Read only the active review inventory and ledger status; never expose customer row values.</summary>
    public static async Task<IResult> ReadAsync(Guid batchId, MapsDbContext db, IMappingAuthority authority,
        HttpResponse response, CancellationToken ct, Guid? fileId = null)
    {
        response.Headers.CacheControl = "no-store";
        var gate = await authority.CheckAsync(batchId, fileId, ct);
        if (!gate.Allowed || gate.Binding is not { } binding || gate.Scope is not { } scope)
            return Results.Conflict(new { code = "AI_MAPPING_AUTHORITY_REQUIRED" });
        var others = TargetEndpoints.OtherConfirmedRevisions(db, batchId, binding.TargetVersion);
        var rows = await (from a in db.MappingApprovals.AsNoTracking()
                          join d in db.Decisions.AsNoTracking() on a.DecisionId equals d.Id
                          where a.BatchId == batchId && d.BatchId == batchId && !others.Contains(a.TargetVersion) &&
                            (fileId == null || (a.SourceTableId == scope.TableId && a.SourceSystemId == scope.SystemId &&
                                a.TargetVersion == binding.TargetVersion && a.ResultVersion == binding.ResultVersion)) &&
                            d.Stage == DecisionEndpoints.StageMapping && d.RevertedByDecisionId == null
                          select new Stage12LedgerRow(a, d.Action)).ToListAsync(ct);
        if (rows.Any(r => r.Approval.SourceSystemId != scope.SystemId ||
            r.Approval.SourceTableId != scope.TableId ||
            !scope.Sources.Any(c => c.ColumnId == r.Approval.SourceColumnId) ||
            r.Action is not (MappingLedger.Approve or MappingLedger.Reject)) ||
            rows.Select(r => r.Approval.SourceColumnId).Distinct(StringComparer.Ordinal).Count() != rows.Count)
            return Results.Conflict(new { code = "AI_MAPPING_LEDGER_SCOPE_MISMATCH" });

        var decisions = rows.Select(r =>
        {
            var a = r.Approval;
            return new
            {
                sourceColumnId = a.SourceColumnId,
                decisionId = a.DecisionId,
                status = r.Action == MappingLedger.Reject ? "rejected" :
                    a.MappingType == "EXCLUDE" ? "excluded" : "approved",
                targetTableId = a.TargetTableId, targetColumnId = a.TargetColumnId,
                processType = a.ProcessType,
                stale = a.ResultVersion != binding.ResultVersion || a.ResultFingerprint != binding.ResultFingerprint ||
                    a.TargetVersion != binding.TargetVersion || a.TargetFingerprint != binding.TargetFingerprint,
            };
        }).ToArray();
        return Results.Ok(new { batchId, binding, scope, decisions, executionAllowed = false });
    }
}
