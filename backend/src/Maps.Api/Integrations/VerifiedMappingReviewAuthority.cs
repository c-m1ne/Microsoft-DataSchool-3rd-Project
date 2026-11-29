using System.Text.Json;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Endpoints;
using Microsoft.EntityFrameworkCore;

namespace Maps.Api.Integrations;

public sealed record MappingReviewEvidence(string BatchId, string FileId, string ProfilingRunId,
    string SourceSchemaId, string SourceSchemaSha256, string SourceRevision, string DqRunId,
    int DqAttemptNo, string DqRuleRevision, long DqCompletedTicks, Guid DqApprovalDecisionId,
    string SilverLoadRunId, int SilverAttemptNo, string SilverSnapshotId, string SilverTable,
    long SilverDeltaVersion, long CandidateRowCount, long LoadedRowCount, long SilverCompletedTicks)
{
    public JsonElement ToJson() => JsonSerializer.SerializeToElement(this, new JsonSerializerOptions(JsonSerializerDefaults.Web));
}

/// <summary>Reads current META evidence without writes, pipeline execution or release activation.</summary>
public sealed class MappingReviewEvidenceReader(MapsDbContext db, IFabricGateway fabric, IBronzeReader bronze,
    IMetaReader meta, ISilverLoadReader silver, ILogger<MappingReviewEvidenceReader> log)
{
    static bool Status(string? actual, string expected) =>
        string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase);
    static bool Present(string? value) => !string.IsNullOrWhiteSpace(value);
    static bool Hash(string? value) => value is { Length: 64 } &&
        value.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');

    public async Task<MappingReviewEvidence?> ReadAsync(Batch batch, string fileId, SourceSchemaView source, CancellationToken ct) =>
        (await ReadSelectedAsync(batch, new Dictionary<string, SourceSchemaView> { [fileId] = source },
            ct))?.SingleOrDefault();

    internal async Task<MappingReviewEvidence[]?> ReadSelectedAsync(Batch batch,
        IReadOnlyDictionary<string, SourceSchemaView> selected, CancellationToken ct)
    {
        if (batch.FinishedAt is not null || batch.RejectedAt is not null || batch.ReviewedAt is null ||
            !Present(batch.ProfilingRunId) || selected.Count == 0 ||
            selected.Any(item => !Guid.TryParseExact(item.Key, "D", out _) || item.Value.State != SourceSchemaEvaluator.Ready))
            return null;
        try
        {
            var files = await db.BatchFiles.AsNoTracking().Where(f => f.BatchId == batch.Id)
                .Select(f => f.Id).ToListAsync(ct);
            var tables = await bronze.GetTablesAsync(batch.Id, ct);
            if (tables is null) return null;
            foreach (var (fileId, source) in selected)
            {
                if (!files.Contains(Guid.Parse(fileId))) return null;
                var matches = tables.Where(table => table.FileId == fileId).Take(2).ToArray();
                if (matches.Length != 1 ||
                    !matches[0].Columns.SequenceEqual(source.Columns.Select(c => c.Name), StringComparer.Ordinal)) return null;
            }
            var run = await fabric.GetProfilingRunAsync(batch.ProfilingRunId!, ct);
            if (run is null) return null;
            var runs = await meta.GetRunsAsync(batch.Id, ct);
            var history = await silver.GetAsync(batch.Id, ct);
            if (runs is null || history is null) return null;
            var decisions = await db.Decisions.AsNoTracking().Where(d => d.BatchId == batch.Id &&
                d.Stage == SilverLoad.Stage && d.RevertedByDecisionId == null).ToListAsync(ct);
            var pins = new List<MappingReviewEvidence>(selected.Count);
            foreach (var (fileId, source) in selected.OrderBy(item => item.Key, StringComparer.Ordinal))
            {
                var pin = Select(batch, fileId, source, run, runs, history, decisions);
                if (pin is null) return null;
                pins.Add(pin);
            }
            var stillCurrent = await db.Batches.AsNoTracking().AnyAsync(b => b.Id == batch.Id &&
                b.CompanyId == batch.CompanyId && b.ProfilingRunId == batch.ProfilingRunId &&
                b.FabricRunId == batch.FabricRunId && b.ReviewedAt == batch.ReviewedAt &&
                b.FinishedAt == null && b.RejectedAt == null, ct);
            return stillCurrent ? pins.ToArray() : null;
        }
        catch (Exception ex) when (ex is not OperationCanceledException && !ct.IsCancellationRequested)
        {
            log.LogWarning("Mapping review evidence lookup failed: {FailureType}", ex.GetType().Name);
            return null;
        }
    }

    public static MappingReviewEvidence? Select(Batch batch, string fileId, SourceSchemaView source, FabricRunInfo run,
        IReadOnlyList<DqRunRow> dqRows, IReadOnlyList<SilverLoadRow> silverRows, IReadOnlyList<Decision> decisions)
    {
        if (batch.ReviewedAt is null || !Present(batch.ProfilingRunId) ||
            !Status(run.Status, "SUCCEEDED") || run.StartedAt is not { } runStart ||
            run.EndedAt is not { } runEnd || runEnd < runStart ||
            source.State != SourceSchemaEvaluator.Ready || !Present(source.SchemaId) ||
            !Hash(source.SchemaHash) || !Hash(source.Revision)) return null;

        // Never fall back to a prior successful run when a newer attempt fails.
        var dq = dqRows.Where(row => row.FileId == fileId)
            .OrderByDescending(row => row.StartedAt).ThenByDescending(row => row.AttemptNo).Take(2).ToArray();
        if (dq.Length == 0 || (dq.Length > 1 && dq[0].StartedAt == dq[1].StartedAt &&
            dq[0].AttemptNo == dq[1].AttemptNo)) return null;
        var d = dq[0];
        if (d.SourceBatchId != batch.Id.ToString("D") || d.SchemaId != source.SchemaId ||
            !Present(d.DqRunId) || !Present(d.RuleSetVersion) || d.AttemptNo < 1 ||
            !Status(d.RunStatus, "SUCCEEDED") || !Status(d.PublishStatus, "CANDIDATE_PUBLISHED") ||
            Present(d.ErrorCode) || Present(d.FailedStage) || d.StartedAt is not { } dqStart ||
            d.CompletedAt is not { } dqEnd || dqStart < runStart || dqEnd < dqStart || dqEnd > runEnd) return null;
        var reviews = decisions.Where(row => row.BatchId == batch.Id && row.Stage == SilverLoad.Stage &&
            row.Target == fileId && row.RevertedByDecisionId is null && row.At >= dqEnd &&
            (SilverLoad.IsApprove(row.Action) || row.Action == "반려")).OrderByDescending(row => row.At).Take(2).ToArray();
        if (reviews.Length == 0 || (reviews.Length > 1 && reviews[0].At == reviews[1].At) ||
            !SilverLoad.IsApprove(reviews[0].Action) || reviews[0].Id == Guid.Empty) return null;
        var loads = silverRows.Where(row => row.FileId == fileId)
            .OrderByDescending(row => row.StartedAt).ThenByDescending(row => row.AttemptNo).Take(2).ToArray();
        if (loads.Length == 0 || (loads.Length > 1 && loads[0].StartedAt == loads[1].StartedAt &&
            loads[0].AttemptNo == loads[1].AttemptNo)) return null;
        var s = loads[0];
        if (s.SourceBatchId != batch.Id.ToString("D") || s.DqRunId != d.DqRunId ||
            s.SchemaId != source.SchemaId || s.SchemaHash != source.SchemaHash ||
            !Status(s.RunStatus, "SUCCEEDED") || !Status(s.CopyStatus, "COMPLETED") ||
            Present(s.ErrorCode) || Present(s.FailedStage) || s.AttemptNo < 1 ||
            s.StartedAt is not { } silverStart || s.CompletedAt is not { } silverEnd ||
            silverStart < reviews[0].At || silverEnd < silverStart ||
            !Present(s.SilverLoadRunId) || !Present(s.SnapshotId) || !Present(s.SilverTable) ||
            s.DeltaVersion is null or < 0 || s.CandidateRowCount is null or < 0 ||
            s.LoadedRowCount is null or < 0 || s.CandidateRowCount != s.LoadedRowCount) return null;
        return new(batch.Id.ToString("D"), fileId, batch.ProfilingRunId!, source.SchemaId,
            source.SchemaHash, source.Revision, d.DqRunId, d.AttemptNo, d.RuleSetVersion!, dqEnd.Ticks,
            reviews[0].Id, s.SilverLoadRunId!, s.AttemptNo, s.SnapshotId!, s.SilverTable!,
            s.DeltaVersion.Value, s.CandidateRowCount.Value, s.LoadedRowCount.Value, silverEnd.Ticks);
    }
}

/// <summary>Human review authority for the verified latest result. Never grants Gold execution.</summary>
public sealed class VerifiedMappingReviewAuthority(MapsDbContext db, IBronzeReader bronze,
    ISourceSchemaReader schemas, ITargetDocumentReader targets, IMappingResultReader results,
    MappingReviewEvidenceReader evidence, ILogger<VerifiedMappingReviewAuthority> log) : IMappingAuthority
{
    static MappingAuthorityResult Denied() => new(false, null);

    // Scope candidate selection before checking the latest result and its evidence.
    // Legacy unscoped records still require the stored source identity to be verified.
    internal static IQueryable<MappingResultRecord> ConfirmedSourceResults(MapsDbContext db, Guid batchId,
        string targetVersion, Guid sourceFileId, bool allowLegacy)
    {
        var records = db.MappingResultRecords.AsNoTracking().Where(r =>
            r.BatchId == batchId && r.TargetVersion == targetVersion);
        return records.Where(r => r.SourceFileId == sourceFileId || (allowLegacy && r.SourceFileId == null));
    }

    public Task<MappingAuthorityResult> CheckAsync(Guid batchId, CancellationToken ct) => CheckAsync(batchId, null, ct);

    public async Task<MappingAuthorityResult> CheckAsync(Guid batchId, Guid? fileId, CancellationToken ct)
    {
        try
        {
            var batch = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == batchId &&
                b.FinishedAt == null && b.RejectedAt == null, ct);
            if (batch is null) return Denied();
            var active = await TargetEndpoints.ActiveAsync(db, batchId, ct);
            if (active is null) return Denied();
            var target = await ConfirmedTargetReader.ReadAsync(batch, active, targets, ct);
            if (target is null) return Denied();
            var design = await TargetDesignSelectionStore.ReadDesignAsync(batch, active, target, targets, ct);
            if (design is null || TargetSourceBinding.SelectForMapping(design, fileId) is not { } source) return Denied();
            var resolved = await TargetSourceBinding.ResolveAsync(batchId,
                [new TargetSourceReference(source.FileId, source.SchemaRevision)], db, bronze, schemas, ct);
            if (resolved is not { Length: 1 } || resolved[0] != source) return Denied();
            var view = await BronzeSourceEndpoints.CurrentViewAsync(batchId, source.FileId, schemas, ct);
            if (view is null || view.State != SourceSchemaEvaluator.Ready || view.Revision != source.SchemaRevision)
                return Denied();
            if (!Guid.TryParseExact(source.FileId, "D", out var sourceFileId)) return Denied();
            var records = ConfirmedSourceResults(db, batchId, target.Version, sourceFileId, fileId is null);
            var record = await records.OrderByDescending(r => r.Sequence).FirstOrDefaultAsync(ct);
            if (record is null || !record.ObjectKey.StartsWith(MappingResultRegistrar.KeyPrefix, StringComparison.Ordinal) ||
                record.TargetVersion != target.Version || record.TargetFingerprint != target.DocumentFingerprint ||
                record.StructureFingerprint != target.StructureFingerprint) return Denied();
            using var verified = await WebResultVerifier.VerifyAsync(batch, active, record, results, targets, schemas, ct);
            if (verified.Failure != ResultFailure.None) return Denied();
            var envelope = verified.Envelope;
            if (envelope.GetProperty("kind").GetString() is not (MappingResultRegistrar.RuleKind or MappingResultRegistrar.AiKind) ||
                !envelope.TryGetProperty("review_evidence", out var stored) || stored.ValueKind != JsonValueKind.Object)
                return Denied();
            var pin = envelope.GetProperty("source");
            if (pin.GetProperty("file_id").GetString() != source.FileId ||
                pin.GetProperty("revision").GetString() != view.Revision ||
                pin.GetProperty("schema_id").GetString() != view.SchemaId ||
                pin.GetProperty("schema_hash").GetString() != view.SchemaHash) return Denied();
            var bound = envelope.GetProperty("target_binding").EnumerateArray().Select(row =>
                (row.GetProperty("table_id").GetString(), row.GetProperty("column_id").GetString())).ToArray();
            var expected = target.Columns.Select(c => ((string?)c.TableId, (string?)c.ColumnId)).ToHashSet();
            if (bound.Length != expected.Count || !expected.SetEquals(bound)) return Denied();
            var current = await evidence.ReadAsync(batch, source.FileId, view, ct);
            if (current is null || ResultDigest.Compute(stored) != ResultDigest.Compute(current.ToJson()))
                return Denied();
            var latest = await records.OrderByDescending(r => r.Sequence).Select(r => r.Id).FirstOrDefaultAsync(ct);
            var confirmation = await TargetEndpoints.ActiveAsync(db, batchId, ct);
            if (latest != record.Id || confirmation is null || confirmation.Id != active.Id ||
                confirmation.Target != active.Target || confirmation.Note != active.Note) return Denied();
            return new(true, new(record.ResultVersion, record.ResultFingerprint, target.Version, target.DocumentFingerprint),
                MappingReviewScope.Create(source, view, target, design, envelope));
        }
        catch (Exception ex) when (ex is not OperationCanceledException && !ct.IsCancellationRequested)
        {
            log.LogWarning("Mapping review authority lookup failed: {FailureType}", ex.GetType().Name);
            return Denied();
        }
    }
}
