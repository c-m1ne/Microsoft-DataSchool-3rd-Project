// 2026-11-23(월) [Silver 반영 근거를 데이터 팀 이력(silver_load_history)으로 확인하려고] 파일별 Silver 적재 이력 검증 추가
using Maps.Api.Integrations;
using static Maps.Api.Endpoints.MappingReadinessEndpoints;

namespace Maps.Api.Endpoints;

internal static class SilverEvidence
{
    /// <summary>모든 파일의 최근 Silver 적재 이력이 같은 DQ 실행에서 나와 고정 버전 · COMPLETED · 행 수까지 갖췄는지 확인한다. 하나라도 비면 막는다.</summary>
    internal static Check Evaluate(Guid batchId, IReadOnlyList<string> fileIds, IReadOnlyList<SilverLoadRow> rows, IReadOnlyDictionary<string, string> latestDqRunIds)
    {
        foreach (var id in fileIds)
        {
            var latest = rows.Where(row => string.Equals(row.FileId, id, StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(row => row.AttemptNo).ThenByDescending(row => row.StartedAt).FirstOrDefault();
            if (latest is null) return new(Unknown, "silver_history_unavailable");
            if (!Guid.TryParse(latest.SourceBatchId, out var sourceBatch) || sourceBatch != batchId)
                return new(Unknown, "silver_history_batch_mismatch");
            if (string.IsNullOrWhiteSpace(latest.RunStatus)) return new(Unknown, "silver_history_unavailable");
            if (!string.Equals(latest.RunStatus, "SUCCEEDED", StringComparison.OrdinalIgnoreCase) || latest.CompletedAt is null ||
                !string.IsNullOrEmpty(latest.ErrorCode) || !string.IsNullOrEmpty(latest.FailedStage))
                return new(Incomplete, "silver_not_completed");
            // 새 컬럼이 아직 없거나 값이 비면 고정 버전을 증명할 수 없어서 막는다
            if (latest.DeltaVersion is null or < 0 || string.IsNullOrWhiteSpace(latest.SnapshotId) ||
                latest.LoadedRowCount is null or < 0 || string.IsNullOrWhiteSpace(latest.SilverTable) || latest.CopyStatus is null)
                return new(Unknown, "silver_snapshot_unavailable");
            // 데이터 팀 기준: COMPLETED만 매핑 가능, NOT_REQUIRED 등은 차단 (Yuri 님 readiness.py는 not_required도 허용해서 확인 중)
            if (!string.Equals(latest.CopyStatus, "COMPLETED", StringComparison.OrdinalIgnoreCase))
                return new(Incomplete, "silver_copy_not_completed");
            if (string.IsNullOrWhiteSpace(latest.DqRunId) || !latestDqRunIds.TryGetValue(id, out var dqRunId) ||
                !string.Equals(dqRunId, latest.DqRunId, StringComparison.Ordinal))
                return new(Unknown, "silver_dq_run_mismatch");
        }
        return new(Complete, "silver_evidence_verified");
    }
}
