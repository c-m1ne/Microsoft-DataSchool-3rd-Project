using Maps.Api.Data;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Endpoints;

public static class MappingReviewEndpoints
{
    /// <summary>Read only the active review inventory and ledger status; never expose customer row values.</summary>
    public static async Task<IResult> ReadAsync(Guid batchId, MapsDbContext db, IMappingAuthority authority,
        HttpResponse response, CancellationToken ct)
    {
        response.Headers.CacheControl = "no-store";
        var gate = await authority.CheckAsync(batchId, ct);
        if (!gate.Allowed || gate.Binding is not { } binding || gate.Scope is not { } scope)
            return Results.Conflict(new { code = "AI_MAPPING_AUTHORITY_REQUIRED" });
        var rows = await (from a in db.MappingApprovals.AsNoTracking()
                          join d in db.Decisions.AsNoTracking() on a.DecisionId equals d.Id
                          where a.BatchId == batchId && d.BatchId == batchId &&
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
