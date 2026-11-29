// 2026-11-19(목) [프로파일링 · DQ 검사 · DQ 리뷰 화면이 같은 Fabric 결과를 쓰도록] 배치별 결과 조회를 한 곳으로 모으고 화면 모양으로 바꾸는 서비스 추가
using System.Globalization;
using System.Text.RegularExpressions;
using Maps.Api.Domain;
using Microsoft.Extensions.Caching.Memory;

namespace Maps.Api.Integrations;

public interface IMetaSqlEndpointRefresher : ISqlEndpointRefresher;

public class MetaSqlEndpointRefresher(ISqlEndpointRefresher inner) : IMetaSqlEndpointRefresher
{
    public Task RefreshAsync(CancellationToken ct) => inner.RefreshAsync(ct);
}

public class NotConfiguredMetaSqlEndpointRefresher : IMetaSqlEndpointRefresher
{
    public Task RefreshAsync(CancellationToken ct) => Task.CompletedTask;
}

public enum ResultsLookup { NotStarted, NotConfigured, NotVisible, Ok }

public record ResultsSnapshot(IReadOnlyList<BronzeTableInfo> Tables, FabricRunInfo? Run, MetaResults Meta);

public class ProfilingResultService(IFabricGateway fabric, BronzeSnapshotService bronze, IMetaReader meta, IMetaSqlEndpointRefresher refresher, IMemoryCache cache, ILogger<ProfilingResultService> log)
{
    // 한 화면이 세 번 연달아 읽어도 Fabric SQL을 한 번만 부르도록 잠깐만 기억한다
    static readonly TimeSpan Keep = TimeSpan.FromSeconds(8);
    static readonly TimeSpan RefreshEvery = TimeSpan.FromSeconds(30);

    public async Task<(ResultsLookup Status, ResultsSnapshot? Snapshot)> GetAsync(Batch b, CancellationToken ct)
    {
        if (b.ReviewedAt is null || b.ProfilingRunId is null) return (ResultsLookup.NotStarted, null);
        // 2026-11-25(수) [다시 시작한 직후에도 이전 실행의 실패 결과가 8초 동안 남아 화면이 실패로 멈춰서] 기억해 두는 키에 실행 ID를 넣어 수정
        var key = $"results:{b.Id}:{b.ProfilingRunId}";
        if (cache.TryGetValue(key, out ResultsSnapshot? hit) && hit is not null) return (ResultsLookup.Ok, hit);

        var (status, snap) = await bronze.GetAsync(b, ct);
        if (status != BronzeLookup.Ok || snap is null) return (ResultsLookup.NotVisible, null);

        var run = await fabric.GetProfilingRunAsync(b.ProfilingRunId, ct);
        var rows = await meta.GetAsync(b.Id, ct);
        if (rows is null) return (ResultsLookup.NotConfigured, null);

        // 새 행이 SQL 엔드포인트에 늦게 보이는 경우를 줄이려고 파일이 다 안 보이면 메타데이터를 새로고침한 뒤 한 번 더 읽는다 (배치당 30초에 한 번)
        if ((run?.Status is "running" or "succeeded") && !AllVisible(snap.Tables, rows) && !cache.TryGetValue($"results-refresh:{b.Id}", out _))
        {
            cache.Set($"results-refresh:{b.Id}", true, RefreshEvery);
            await refresher.RefreshAsync(ct);
            rows = await meta.GetAsync(b.Id, ct) ?? rows;
            log.LogInformation("프로파일링 · DQ 결과 새로고침 batch={BatchId} 컬럼={Columns} 실행={Runs} 규칙={Rules}", b.Id, rows.Columns.Count, rows.Runs.Count, rows.Rules.Count);
        }

        var result = new ResultsSnapshot(snap.Tables, run, rows);
        cache.Set(key, result, Keep);
        return (ResultsLookup.Ok, result);
    }

    static bool AllVisible(IReadOnlyList<BronzeTableInfo> tables, MetaResults rows) =>
        tables.All(t => t.FileId is { } id && rows.Columns.Any(c => c.FileId == id) && rows.Runs.Any(r => r.FileId == id && r.CompletedAt is not null));
}

// 2026-11-28(토) [프로파일링 리뷰 화면 목업 반영]으로 컬럼별 집계값(전체 · NULL · 빈값 · 형식 검사 건수 · 값 유형)을 이름 그대로 전달하도록 추가
public record ProfilingColumnDto(string Name, bool Pii, string InferredFormat, int? MatchRate, string[] Samples, long Unique, string Range,
    long? Total = null, long? NullCount = null, long? EmptyCount = null, long? BlankCount = null, long? TypeInvalidCount = null, long? StandardCount = null, long? NormalizableCount = null, long? InvalidCount = null, string? SemanticType = null, string? SemanticStatus = null, string? DisplayType = null,
    string? ValueDistributionStatus = null, ValueDistributionDto? ValueDistribution = null);
// 2026-11-29(일) [값 분포 컬럼이 생겨서] column_profile.value_distribution(JSON)을 화면용으로 풀어 전달. 필드 이름은 한 컬럼의 실제 값에서 본 것이고 뜻은 데이터 팀 확인 전
public record ValueDistributionDto(long? ValidCount, long? MissingCount, long? DistinctCount, int? TopLimit, ValueCountDto[] TopValues, long? OtherCount, long? OtherDistinctCount, double? OtherRatio);
public record ValueCountDto(string Value, long Count, double? Ratio);
public record ProfilingFileDto(string Id, string Label, string KindText, ProfilingColumnDto[] Columns, int? CategoricalCount);
public record ProcessingFileDto(string Id, string Name, string KindText, int ProfilingPercent, int DqPercent, string Status, string? QuarantineSummary);
// 2026-11-19(목) [파일이 하나일 때 끝나기 전까지 게이지가 0%라 진행을 알 수 없어서] 실행 시작 시각(StartedAt)과 지금 하는 일(StepText) 추가
public record ProcessingDto(int? Percent, string EtaText, string SummaryText, string AiText, ProcessingFileDto[] Files, string? FailedText, DateTime? StartedAt = null, string? StepText = null);
public record ProfilingDto(ProcessingDto? Processing, ProfilingFileDto[] Files, object[] PiiByFile);

// 2026-11-29(일) [DQ 결과 화면 요약 카드에 실제 행 수를 보여주려고] 파일별 · 전체 입력 행 · Silver 후보 · 격리 · 빈 행 제외 · 후보 비율과 행 수 저장 여부(State) 추가. 행 수를 저장하지 않은 실행은 0이 아니라 null이다
public record DqFileDto(string Id, string Label, long? Total, long? Ok, long? Quarantined, long? ExcludedBlank = null, double? Rate = null, string State = "counts_not_recorded",
    // 2026-11-29(일) [보련님 문서 Q1a: 완료 결과를 보여 주되 더 새로운 시도가 아직 끝나지 않았다는 배너를 띄우려고] 완료 실행보다 늦게 시작한 시도가 있는지 추가
    bool NewerAttempt = false);
public record DqReasonDto(string Id, string Title, string Code, long Count);
public record DqMatrixDto(string FileId, long[] Counts);
// 2026-11-29(일) [DQ 결과 화면 2단계: 기술 경고 · 의미 타입 검사 탭을 dq_check_result 집계로 채우려고] 파일별 기술 경고(규칙 3개)와 의미 타입 검사 행, 더 새로운 시도가 있는 파일 수 추가. 건수가 null이면 값을 알 수 없다(0과 다름)
public record DqWarningDto(string FileId, string RuleId, string Name, long? Affected, long? Evaluated, double? Rate);
public record DqSemanticDto(string FileId, int Position, string Column, string? SemanticType, string State, string? RuleId, long? Evaluated, long? NullOrBlank, long? InitialPass, long? InitialFail, long? CleansedPass, long? FinalFail);
public record DqCheckDto(long? Total, long? Ok, long? Quarantined, DqFileDto[] Files, DqReasonDto[] Reasons, DqMatrixDto[] Matrix, long? ExcludedBlank = null, double? Rate = null, int PendingFiles = 0, int CountsMissingFiles = 0,
    DqWarningDto[]? Warnings = null, DqSemanticDto[]? Semantic = null, int NewerAttemptFiles = 0, int DetailNotReadyFiles = 0);

public record KeyValueDto(string Key, string Value);
public record RuleBarDto(string Title, long Count);
public record DqReviewFileDto(string Id, string Label, string FileName, string RunId, string Status, long? Ok, long? Quarantined, KeyValueDto[] Summary, RuleBarDto[] RuleBars, string[] QuarantineColumns, object[] QuarantineRows);
public record QuarantineTarget(string FileId, string FileName, QuarantineRun Run, long Rows);
public record DqReviewDto(DqReviewFileDto[] Files, string? WaitingText);

/// <summary>Fabric 결과를 화면 타입으로 바꾼다. 격리는 2026-11-20 회의에서 정하므로 정상 · 격리 건수는 값을 만들지 않고 null로 둔다.</summary>
public static partial class ResultsMapper
{
    // 추정 형식 이름 목록은 확인 안 됨. 숫자 · 날짜로 읽히는 것만 값 범위를 보여주고, 나머지는 개인정보가 섞일 수 있어 글자 수 범위만 보여준다
    [GeneratedRegex("int|long|short|byte|decimal|numeric|double|float|number|date|time|숫자|날짜", RegexOptions.IgnoreCase)]
    private static partial Regex RangeType();
    [GeneratedRegex("fail|error|abort|cancel|실패|오류", RegexOptions.IgnoreCase)]
    private static partial Regex FailedText();

    record FileState(BronzeTableInfo Table, string Id, List<ProfileColumnRow> Columns, DqRunRow? Run, List<DqRuleRow> Rules, List<DqCheckRow>? CheckRows = null, bool NewerAttempt = false)
    {
        public List<DqCheckRow> Checks => CheckRows ?? [];
        public bool Profiled => Columns.Count > 0;
        public bool DqFailed => Run is { } r && (r.FailedStage is { Length: > 0 } || r.ErrorCode is { Length: > 0 } || (r.RunStatus is { } s && FailedText().IsMatch(s)));
        public bool DqDone => Run is { CompletedAt: not null } && !DqFailed;
        public string Label => Path.GetFileNameWithoutExtension(Table.SourceFileName);
        public long Rows => Columns.Count > 0 ? Columns.Max(c => c.TotalCount) : Table.RowCount;
        public long Evaluated => Rules.Count > 0 ? Rules.Max(r => r.EvaluatedRowCount) : Table.RowCount;
        // 2026-11-29(일) [보련님 문서: 성공하고 게시까지 끝났고 행 수 4개가 모두 있을 때만 숫자를 보여 준다]로 행 수 저장 여부 판단 추가
        public bool CountsRecorded => Run is { InputRowCount: not null, CandidateRowCount: not null, QuarantineRowCount: not null, ExcludedBlankRowCount: not null } r
            && string.Equals(r.RunStatus, "SUCCEEDED", StringComparison.OrdinalIgnoreCase) && string.Equals(r.PublishStatus, "CANDIDATE_PUBLISHED", StringComparison.OrdinalIgnoreCase);
    }

    static bool RunFailed(DqRunRow r) => r.FailedStage is { Length: > 0 } || r.ErrorCode is { Length: > 0 } || (r.RunStatus is { } s && FailedText().IsMatch(s));

    // 2026-11-29(일) [보련님 문서 Q1a: 파일마다 가장 최근에 끝난 성공 실행을 보여 주려고] preferCompleted일 때 끝난 실행이 있으면 그것을 고르고, 그보다 늦게 시작한 시도가 있으면 NewerAttempt로 표시하도록 수정. 기본(false)은 가장 최근 시도 그대로
    static List<FileState> States(ResultsSnapshot s, bool preferCompleted = false) =>
        s.Tables.Where(t => t.FileId is not null).Select(t =>
        {
            var id = t.FileId!;
            var runs = s.Meta.Runs.Where(r => r.FileId == id).OrderByDescending(r => r.StartedAt ?? DateTime.MinValue).ThenByDescending(r => r.AttemptNo).ToList();
            var run = (preferCompleted ? runs.FirstOrDefault(r => r.CompletedAt is not null && !RunFailed(r)) : null) ?? runs.FirstOrDefault();
            var newer = preferCompleted && run is not null && runs.IndexOf(run) > 0;
            var rules = run is null ? [] : s.Meta.Rules.Where(r => r.FileId == id && r.DqRunId == run.DqRunId && r.AttemptNo == run.AttemptNo).ToList();
            var checks = run is null ? [] : s.Meta.Checks.Where(c => c.FileId == id && c.DqRunId == run.DqRunId && c.AttemptNo == run.AttemptNo).ToList();
            return new FileState(t, id, s.Meta.Columns.Where(c => c.FileId == id).OrderBy(c => c.Position).ToList(), run, rules, checks, newer);
        }).ToList();

    // 2026-11-29(일) [보련님 문서 3-3: 규칙 이름은 테이블에 없어 규칙 CSV 값을 옮겨 둔다]
    static readonly (string Id, string Name)[] TechnicalRules =
    [
        ("DQ_INFERRED_TYPE_FORMAT", "추론 타입 형식 불일치"),
        ("DQ_REPLACEMENT_CHARACTER", "대체 문자(U+FFFD) 포함"),
        ("DQ_UNEXPECTED_CONTROL_CHARACTER", "탭 · 줄바꿈 이외의 제어 문자"),
    ];

    /// <summary>파일별 기술 경고 3개. 결과 행이 없고 검사 행 수를 아는 완료 실행은 0건, 아무것도 모르면 null(조회 불가)</summary>
    static IEnumerable<DqWarningDto> Warnings(FileState f)
    {
        long? runEvaluated = f.Run is { InputRowCount: { } i, ExcludedBlankRowCount: { } b } ? i - b : null;
        // dq_check_result에 이 시도의 행이 하나도 없을 때만 옛 표(dq_rule_result)로 대신한다
        var hasCheck = f.Checks.Count > 0;
        foreach (var (id, name) in TechnicalRules)
        {
            long? affected, evaluated;
            if (hasCheck && f.Checks.FirstOrDefault(c => c.ScopeType == "FILE" && c.RuleId == id) is { } c)
            {
                affected = c.AffectedRowCount;
                evaluated = c.EvaluatedRowCount ?? runEvaluated;
            }
            else if (!hasCheck && f.Rules.FirstOrDefault(r => r.RuleId == id) is { } o)
            {
                affected = o.AffectedRowCount;
                evaluated = o.EvaluatedRowCount;
            }
            else
            {
                affected = runEvaluated is null ? null : 0;
                evaluated = runEvaluated;
            }
            yield return new DqWarningDto(f.Id, id, name, affected, evaluated, affected is { } a && evaluated is > 0 ? (double)a / evaluated.Value : null);
        }
    }

    /// <summary>의미 타입 검사 행. 자동 판정 확정(CONFIRMED)인데 저장된 집계가 없는 컬럼은 숫자를 비운 not_stored로 낸다</summary>
    static IEnumerable<DqSemanticDto> Semantic(FileState f)
    {
        var stored = f.Checks.Where(c => c.ScopeType == "COLUMN").ToList();
        foreach (var c in stored.OrderBy(c => c.ColumnPosition ?? int.MaxValue).ThenBy(c => c.RuleId, StringComparer.Ordinal))
        {
            var profile = f.Columns.FirstOrDefault(p => p.Position == c.ColumnPosition);
            yield return new DqSemanticDto(f.Id, c.ColumnPosition ?? 0, c.ColumnName ?? profile?.Name ?? "", c.SemanticType ?? profile?.SemanticType, "stored", c.RuleId,
                c.EvaluatedCount, c.NullOrBlankCount, c.InitialPassCount, c.InitialFailCount, c.CleansedPassCount, c.FinalFailCount);
        }
        foreach (var p in f.Columns.Where(p => p.SemanticType is { Length: > 0 } && string.Equals(p.SemanticStatus, "CONFIRMED", StringComparison.OrdinalIgnoreCase) && !stored.Any(c => c.ColumnPosition == p.Position)))
            yield return new DqSemanticDto(f.Id, p.Position, p.Name, p.SemanticType, "not_stored", null, null, null, null, null, null, null);
    }

    static string Kind(FileState f) => $"{Path.GetExtension(f.Table.SourceFileName).TrimStart('.').ToUpperInvariant()} · {f.Rows.ToString("N0", CultureInfo.InvariantCulture)}건";

    static string RangeOf(ProfileColumnRow c)
    {
        if (c.InferredType is { } t && RangeType().IsMatch(t) && c.MinValue is { } min && c.MaxValue is { } max) return $"{min} ~ {max}";
        return c.MinLength is { } lo && c.MaxLength is { } hi ? $"{lo}~{hi}자" : "-";
    }

    /// <summary>value_distribution JSON을 푼다. 비었거나 모양이 다르면 null (화면은 데이터 없음으로 보인다)</summary>
    internal static ValueDistributionDto? ParseDistribution(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            using var doc = System.Text.Json.JsonDocument.Parse(json);
            var r = doc.RootElement;
            if (r.ValueKind != System.Text.Json.JsonValueKind.Object) return null;
            long? L(string n) => r.TryGetProperty(n, out var v) && v.ValueKind == System.Text.Json.JsonValueKind.Number && v.TryGetInt64(out var x) ? x : null;
            double? D(string n) => r.TryGetProperty(n, out var v) && v.ValueKind == System.Text.Json.JsonValueKind.Number ? v.GetDouble() : null;
            var tops = new List<ValueCountDto>();
            if (r.TryGetProperty("top_values", out var arr) && arr.ValueKind == System.Text.Json.JsonValueKind.Array)
                foreach (var e in arr.EnumerateArray())
                {
                    if (e.ValueKind != System.Text.Json.JsonValueKind.Object || !e.TryGetProperty("count", out var c) || !c.TryGetInt64(out var count)) continue;
                    var value = e.TryGetProperty("value", out var v) ? (v.ValueKind == System.Text.Json.JsonValueKind.String ? v.GetString() : v.ToString()) : "";
                    tops.Add(new ValueCountDto(value ?? "", count, e.TryGetProperty("ratio", out var rt) && rt.ValueKind == System.Text.Json.JsonValueKind.Number ? rt.GetDouble() : null));
                }
            return new ValueDistributionDto(L("valid_count"), L("missing_count"), L("distinct_count"), (int?)L("top_limit"), tops.ToArray(), L("other_count"), L("other_distinct_count"), D("other_ratio"));
        }
        catch (System.Text.Json.JsonException) { return null; }
    }

    public static ProfilingDto ToProfiling(ResultsSnapshot s)
    {
        var states = States(s);
        var runStatus = s.Run?.Status ?? "unknown";
        var firstWaiting = states.FirstOrDefault(f => !f.Profiled);
        var files = states.Where(f => f.Profiled).Select(f => new ProfilingFileDto(
            f.Id, f.Label, Kind(f),
            f.Columns.Select(c => new ProfilingColumnDto(c.Name, false, c.InferredType ?? "알 수 없음", null, [], c.DistinctCount, RangeOf(c),
                c.TotalCount, c.NullCount, c.EmptyCount, c.BlankCount, c.TypeInvalidCount, c.StandardCount, c.NormalizableCount, c.InvalidCount, c.SemanticType, c.SemanticStatus, c.DisplayType, c.ValueDistributionStatus, ParseDistribution(c.ValueDistribution))).ToArray(),
            null)).ToArray();

        var allDone = states.Count > 0 && states.All(f => f.DqDone);
        ProcessingDto? processing = null;
        // 2026-11-27(금) [프로파일링이 100%인데 실행 중으로 뜨던 문제]로 모든 파일의 프로파일링 · DQ 결과가 META에 있으면 파이프라인 상태가 아직 실행 중이거나 읽히지 않아도 완료로 보이도록 수정 (실패는 그대로 알린다)
        if (!(allDone && runStatus != "failed"))
        {
            var rows = states.Select(f => new ProcessingFileDto(
                f.Id, f.Label, Kind(f), f.Profiled ? 100 : 0, f.DqDone ? 100 : 0,
                f.DqDone ? "끝" : f.Profiled ? "DQ 검사 중" : runStatus == "running" && f == firstWaiting ? "프로파일링 중" : "대기 중",
                null)).ToArray();
            var done = rows.Count(r => r.Status == "끝");
            int? percent = rows.Length == 0 ? null : (int)Math.Round(rows.Sum(r => r.ProfilingPercent + r.DqPercent) / (2.0 * rows.Length));
            processing = new ProcessingDto(
                percent, "", $"파일 {rows.Length}개 중 {done}개가 끝났어요", "AI 분석은 아직 연결되지 않았어요", rows,
                runStatus == "failed" ? "프로파일링 · DQ 검사를 마치지 못했어요. 다시 시도하거나 데이터 팀에 문의해 주세요." : null,
                runStatus == "running" ? s.Run?.StartedAt : null,
                // 2026-11-28(토) [실행 중인 활동을 협의한 문구로 보여주려고] 지금 하는 일 문구를 PipelineActivityText로 만들도록 수정
                runStatus == "running" ? PipelineActivityText.For(s.Run?.Steps) : null);
        }
        return new ProfilingDto(processing, files, []);
    }

    /// <summary>DQ 검사가 끝난 파일이 하나도 없으면 null</summary>
    // 2026-11-29(일) [DQ 결과 화면 요약 카드에 실제 행 수를 보여주려고] 파일별 · 전체 행 수와 후보 비율을 dq_run_history 값으로 채우도록 수정. 전체는 모든 파일이 끝나고 행 수가 있을 때만 합계를 낸다
    /// <param name="excludeBlankFromRate">후보 비율의 분모를 입력 행이 아니라 입력 행 - 빈 행 제외로 쓸지(보련님 문서의 B안). 기본은 A안(입력 행)</param>
    public static DqCheckDto? ToDqCheck(ResultsSnapshot s, bool excludeBlankFromRate = false)
    {
        var all = States(s, preferCompleted: true);
        var done = all.Where(f => f.DqDone).ToList();
        if (done.Count == 0) return null;
        var pending = all.Count - done.Count;
        var missing = done.Count(f => !f.CountsRecorded);
        // 2026-11-29(일) [보련님 문서 Q2: 격리 저장 행 수 ≠ 이력이면 결과 반영 중]으로 Silver 격리 행 수 대조 추가. Silver를 읽지 못해 값이 없으면(null) 대조하지 않는다
        var notReady = done.Where(f => f.CountsRecorded && s.Meta.QuarantineStored is { } q
            && q.Where(x => x.FileId == f.Id && x.DqRunId == f.Run!.DqRunId && x.AttemptNo == f.Run.AttemptNo).Sum(x => x.StoredRows) != f.Run.QuarantineRowCount).Select(f => f.Id).ToHashSet();
        var newer = done.Count(f => f.NewerAttempt);
        static double? RateOf(long ok, long input, long blank, bool exclude)
        {
            var denominator = exclude ? input - blank : input;
            return denominator <= 0 ? null : (double)ok / denominator;
        }
        var reasons = done.SelectMany(f => f.Rules)
            .GroupBy(r => r.RuleId)
            .Select(g => new DqReasonDto(g.Key, g.Key, g.Select(x => x.RuleSetVersion).FirstOrDefault(v => !string.IsNullOrEmpty(v)) ?? "", g.Sum(x => x.AffectedRowCount)))
            .OrderByDescending(r => r.Count).ThenBy(r => r.Id, StringComparer.Ordinal).ToArray();
        var files = done.Select(f => notReady.Contains(f.Id)
            ? new DqFileDto(f.Id, f.Label, null, null, null, State: "detail_not_ready", NewerAttempt: f.NewerAttempt)
            : f.CountsRecorded
            ? new DqFileDto(f.Id, f.Label, f.Run!.InputRowCount, f.Run.CandidateRowCount, f.Run.QuarantineRowCount, f.Run.ExcludedBlankRowCount,
                RateOf(f.Run.CandidateRowCount!.Value, f.Run.InputRowCount!.Value, f.Run.ExcludedBlankRowCount!.Value, excludeBlankFromRate), "completed", f.NewerAttempt)
            : new DqFileDto(f.Id, f.Label, null, null, null, NewerAttempt: f.NewerAttempt)).ToArray();
        var matrix = done.Select(f => new DqMatrixDto(f.Id, reasons.Select(r => f.Rules.Where(x => x.RuleId == r.Id).Sum(x => x.AffectedRowCount)).ToArray())).ToArray();
        var warnings = done.SelectMany(Warnings).ToArray();
        var semantic = done.SelectMany(Semantic).ToArray();
        if (pending > 0 || missing > 0 || notReady.Count > 0) return new DqCheckDto(null, null, null, files, reasons, matrix, null, null, pending, missing, warnings, semantic, newer, notReady.Count);
        long input = files.Sum(f => f.Total!.Value), candidate = files.Sum(f => f.Ok!.Value), quarantine = files.Sum(f => f.Quarantined!.Value), blank = files.Sum(f => f.ExcludedBlank!.Value);
        return new DqCheckDto(input, candidate, quarantine, files, reasons, matrix, blank, RateOf(candidate, input, blank, excludeBlankFromRate), 0, 0, warnings, semantic, newer);
    }

    // 2026-11-29(일) [DQ 결과 화면 3단계: 격리 상세가 화면에서 보는 실행과 같은 실행을 읽게] 파일별로 보여 주는 완료 실행(행 수가 저장된 것)과 격리 행 수를 돌려준다. fileId가 all이면 모든 파일
    public static IReadOnlyList<QuarantineTarget> QuarantineTargets(ResultsSnapshot s, string fileId) =>
        States(s, preferCompleted: true).Where(f => f.DqDone && f.CountsRecorded && (fileId == "all" || f.Id == fileId))
            .Select(f => new QuarantineTarget(f.Id, f.Table.SourceFileName, new QuarantineRun(f.Id, f.Run!.DqRunId, f.Run.AttemptNo), f.Run.QuarantineRowCount!.Value)).ToList();

    // 2026-11-20(금) [승인과 반영을 나눠서] 승인됨 · Silver 반영 중 · Silver 반영 실패 상태를 추가하고, Silver 반영 완료는 META의 반영 상태(PUBLISHED)나 성공한 Silver 적재 실행으로 정하도록 수정
    /// <param name="decisions">파일 ID → 지금 유효한 결정("승인", 이전 방식의 "Silver 반영", "반려")</param>
    /// <param name="silver">파일 ID → 가장 최근 Silver 적재 실행 상태(running · succeeded · failed · unknown). 시작한 적이 없으면 없다</param>
    public static DqReviewDto? ToDqReview(ResultsSnapshot s, IReadOnlyDictionary<string, string> decisions, IReadOnlyDictionary<string, string>? silver = null)
    {
        var states = States(s);
        if (states.Count == 0) return null;
        var files = states.Select(f =>
        {
            var run = silver is not null && silver.TryGetValue(f.Id, out var rs) ? rs : null;
            var status = f.DqFailed ? "검사 실패"
                : !f.DqDone ? "검사 중"
                : f.Run?.PublishStatus == "PUBLISHED" || run == "succeeded" ? "Silver 반영 완료"
                : !decisions.TryGetValue(f.Id, out var d) ? "승인 대기"
                : d == "반려" ? "반려"
                : run is null ? "승인됨"
                : run == "failed" ? "Silver 반영 실패"
                : "Silver 반영 중";
            var summary = new List<KeyValueDto> { new("파일", f.Table.SourceFileName), new("DQ 실행 ID", f.Run?.DqRunId ?? "-"), new("검사 대상", f.DqDone ? $"{f.Evaluated.ToString("N0", CultureInfo.InvariantCulture)}건" : "-"), new("Silver 후보", "데이터 없음"), new("격리", "데이터 없음") };
            if (f.DqFailed) summary.Add(new("검사 상태", "검사를 마치지 못했어요"));
            return new DqReviewFileDto(f.Id, f.Label, f.Table.SourceFileName, f.Run?.DqRunId ?? "", status, null, null, summary.ToArray(),
                f.Rules.OrderByDescending(r => r.AffectedRowCount).ThenBy(r => r.RuleId, StringComparer.Ordinal).Select(r => new RuleBarDto(r.RuleId, r.AffectedRowCount)).ToArray(), [], []);
        }).ToArray();
        var waiting = files.Count(f => f.Status is "검사 중" or "검사 실패");
        return new DqReviewDto(files, waiting > 0 ? $"검사가 끝난 파일부터 리뷰할 수 있어요 · 남은 파일 {waiting}개" : null);
    }
}
