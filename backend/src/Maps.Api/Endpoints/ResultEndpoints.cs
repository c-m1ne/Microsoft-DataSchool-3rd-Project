// 2026-11-19(목) [프로파일링(SCR-006) · DQ 검사(SCR-007) · DQ 리뷰(SCR-008) 화면에 Fabric 결과를 보여주려고] 결과 조회 엔드포인트 추가
using System.Security.Claims;
using Maps.Api.Auth;
using Maps.Api.Data;
using Maps.Api.Domain;
using Maps.Api.Integrations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Maps.Api.Endpoints;

// 2026-11-29(일) [DQ 결과 화면 3단계] 격리 상세 응답. 사용자 결정으로 한 번에 30행. Values가 null이면 원본 값을 읽지 못한 것이고 Failures가 비면 실패 사유가 저장되지 않은 실행이다
public record QuarantineFieldDto(string Name, string? Value);
public record QuarantineFailureDto(string? Column, string? SemanticType, string? RuleId, string? Value);
public record QuarantineRowDto(string FileId, string FileName, string RecordId, DateTime? QuarantinedAt, QuarantineFailureDto[] Failures, QuarantineFieldDto[]? Fields);
public record QuarantinePageDto(long Total, int Offset, int PageSize, QuarantineRowDto[] Rows);

public static class ResultEndpoints
{
    const int QuarantinePageSize = 30;

    public static void MapResults(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/batches");
        g.AddEndpointFilter<RequesterBatchOwnerFilter>();

        g.MapGet("{batchId:guid}/profiling", (Guid batchId, MapsDbContext db, ProfilingResultService results, ILogger<Program> log, CancellationToken ct) =>
            Read(batchId, db, results, log, ct, s => ResultsMapper.ToProfiling(s)))
            .RequireAuthorization(Policies.AdminOrViewer);

        // 2026-11-29(일) [Silver 후보 비율의 분모가 아직 정해지지 않아서] 설정(Dq:SilverRateDenominator = ExcludingBlank)으로 B안을 고를 수 있게 추가. 기본은 입력 행(A안)
        g.MapGet("{batchId:guid}/dq", (Guid batchId, MapsDbContext db, ProfilingResultService results, IConfiguration config, ILogger<Program> log, CancellationToken ct) =>
            Read(batchId, db, results, log, ct, s => ResultsMapper.ToDqCheck(s, string.Equals(config["Dq:SilverRateDenominator"], "ExcludingBlank", StringComparison.OrdinalIgnoreCase))))
            .RequireAuthorization(Policies.AdminOrViewer);

        // 2026-11-29(일) [DQ 결과 화면 3단계: 사용자 결정 — 관리자만, 원본 그대로, 열람 기록 없음, 한 번에 30행] 격리 상세 한 페이지. 원본 값은 로그에 남기지 않는다
        g.MapGet("{batchId:guid}/quarantine", (Guid batchId, string? file, int? offset, MapsDbContext db, ProfilingResultService results, IQuarantineReader reader, ILogger<Program> log, CancellationToken ct) =>
            ReadAsync(batchId, db, results, log, ct, async s =>
            {
                var targets = ResultsMapper.QuarantineTargets(s, string.IsNullOrWhiteSpace(file) ? "all" : file);
                var from = Math.Max(0, offset ?? 0);
                var total = targets.Sum(t => t.Rows);
                if (targets.Count == 0 || from >= total) return new QuarantinePageDto(total, from, QuarantinePageSize, []);
                var page = await reader.GetPageAsync(batchId, targets.Select(t => t.Run).ToList(), from, QuarantinePageSize, ct);
                if (page is null) return null;
                var names = targets.ToDictionary(t => t.FileId, t => t.FileName);
                return new QuarantinePageDto(total, from, QuarantinePageSize, page.Select(r => new QuarantineRowDto(
                    r.FileId, names.GetValueOrDefault(r.FileId, r.FileId), r.RecordId, r.QuarantinedAt,
                    r.Failures.Select(f => new QuarantineFailureDto(f.Column, f.SemanticType, f.RuleId,
                        f.Column is not null && r.Values?.FirstOrDefault(v => string.Equals(v.Key, f.Column, StringComparison.OrdinalIgnoreCase)) is { Key: not null } hit ? hit.Value : null)).ToArray(),
                    r.Values?.Select(v => new QuarantineFieldDto(v.Key, v.Value)).ToArray())).ToArray());
            }))
            .RequireAuthorization(Policies.AdminOnly);

        // 결정은 우리 DB에 있어서 파일별로 지금 유효한 결정만 모아 상태에 반영한다 (되돌린 결정은 빼고 결정 대상은 파일 ID)
        g.MapGet("{batchId:guid}/dq-review", async (Guid batchId, MapsDbContext db, ProfilingResultService results, IFabricGateway fabric, IMemoryCache cache, ILogger<Program> log, CancellationToken ct) =>
        {
            // 2026-11-20(금) [승인과 반영을 나눠서] 반영 시작 기록은 결정과 따로 읽고, Silver 적재 실행 상태를 합쳐서 반영 중 · 완료 · 실패를 보여주도록 수정
            var active = await ActiveDecisionsAsync(db, batchId, ct);
            var silver = await SilverLoad.StatusesAsync(db, fabric, cache, batchId, log, ct);
            return await Read(batchId, db, results, log, ct, s => ResultsMapper.ToDqReview(s, active, silver));
        }).RequireAuthorization(Policies.AdminOrViewer);
    }

    // 2026-11-27(금) [DQ 리뷰 화면과 회원사 진행 상황이 같은 결정 목록을 쓰게] 지금 유효한 결정을 모으는 부분을 함수로 분리
    static async Task<Dictionary<string, string>> ActiveDecisionsAsync(MapsDbContext db, Guid batchId, CancellationToken ct) =>
        (await db.Decisions.AsNoTracking()
                .Where(d => d.BatchId == batchId && d.Stage == "DQ 리뷰" && d.Action != "되돌림" && d.Action != SilverLoad.StartAction && d.RevertedByDecisionId == null)
                .OrderBy(d => d.At).ToListAsync(ct))
            .GroupBy(d => d.Target).ToDictionary(x => x.Key, x => x.Last().Action);

    // 2026-11-27(금) [회원사 진행 상황이 관리자 진행 현황과 같은 단계를 보이게 하려고] 관리자 DQ 리뷰 화면과 같은 방식으로 파일별 상태를 읽는 함수 추가. 읽을 수 없으면 null
    internal static async Task<DqReviewDto?> ReadReviewAsync(Batch b, MapsDbContext db, ProfilingResultService results, IFabricGateway fabric, IMemoryCache cache, ILogger log, CancellationToken ct)
    {
        var (status, snap) = await results.GetAsync(b, ct);
        if (status != ResultsLookup.Ok || snap is null) return null;
        var active = await ActiveDecisionsAsync(db, b.Id, ct);
        var silver = await SilverLoad.StatusesAsync(db, fabric, cache, b.Id, log, ct);
        return ResultsMapper.ToDqReview(snap, active, silver);
    }

    static Task<IResult> Read<T>(Guid batchId, MapsDbContext db, ProfilingResultService results, ILogger<Program> log, CancellationToken ct, Func<ResultsSnapshot, T?> map) where T : class =>
        ReadAsync(batchId, db, results, log, ct, s => Task.FromResult(map(s)));

    static async Task<IResult> ReadAsync<T>(Guid batchId, MapsDbContext db, ProfilingResultService results, ILogger<Program> log, CancellationToken ct, Func<ResultsSnapshot, Task<T?>> map) where T : class
    {
        if (await db.Batches.AsNoTracking().FirstOrDefaultAsync(x => x.Id == batchId, ct) is not { } b) return Results.NotFound();
        if (b.RejectedAt is not null) return Results.NotFound(new { message = "반려한 제출이에요." });
        try
        {
            var (status, snap) = await results.GetAsync(b, ct);
            if (status == ResultsLookup.NotStarted) return Results.NotFound(new { message = "아직 검사를 시작하지 않았어요." });
            if (status == ResultsLookup.NotConfigured) return Results.NotFound(new { message = "검사 결과를 읽을 설정이 아직 없어요." });
            if (status == ResultsLookup.NotVisible || snap is null) return Results.NotFound(new { message = "검사 결과를 아직 읽을 수 없어요. 잠시 뒤 다시 확인해 주세요.", retry = true });
            return await map(snap) is { } body ? Results.Ok(body) : Results.NotFound(new { message = "검사가 끝난 파일이 아직 없어요.", retry = true });
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogError(ex, "프로파일링 · DQ 결과 조회에 실패했어요. batch={BatchId}", batchId);
            return Results.Json(new { message = "검사 결과를 읽지 못했어요. 잠시 뒤 다시 시도해 주세요." }, statusCode: StatusCodes.Status502BadGateway);
        }
    }
}
