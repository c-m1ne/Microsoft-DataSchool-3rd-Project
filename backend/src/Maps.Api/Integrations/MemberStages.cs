// 2026-11-27(금) [회원사 진행 상황이 관리자 진행 현황과 같은 단계를 보이게 하려고] 파일별 DQ 리뷰 · 실버 반영 상태에서 프로파일링 · 실버 테이블 적재 단계 상태를 정하는 계산 추가
namespace Maps.Api.Integrations;

/// <summary>회원사 화면에 보이는 두 단계의 상태. 값은 run · now · err · done · next (관리자 진행 현황의 단계 상태와 같다)</summary>
// 2026-11-27(금) [관리자가 AI 매핑 중인데 회원사 화면은 실버 적재로 보이던 문제]로 타겟 설계 · AI 매핑 단계 값 추가
public record MemberStageDto(string Profiling, string Silver, string Target = "next", string Mapping = "next");

public static class MemberStages
{
    /// <summary>
    /// 관리자 진행 현황(progressFromBatch.ts)과 같은 기준으로 센다.
    /// 읽을 수 없으면(review가 null) 프로파일링을 준비 중으로 보고 실버는 대기로 둔다.
    /// </summary>
    public static MemberStageDto From(DqReviewDto? review)
    {
        if (review is null || review.Files.Length == 0) return new("run", "next");
        var files = review.Files;
        var checking = files.Count(f => f.Status == "검사 중");
        var checkFailed = files.Count(f => f.Status == "검사 실패");
        var ready = files.Where(f => f.Status is not ("검사 중" or "검사 실패")).ToArray();
        int Count(string status) => ready.Count(f => f.Status == status);

        var profiling = checking > 0 ? "run" : checkFailed > 0 && ready.Length == 0 ? "err" : "done";

        var pending = Count("승인 대기");
        var toLoad = Count("승인됨");
        var loading = Count("Silver 반영 중");
        var failed = Count("Silver 반영 실패");
        var loaded = Count("Silver 반영 완료");
        var rejected = Count("반려");
        var silver = failed > 0 ? "err"
            : loading > 0 ? "run"
            : pending + toLoad > 0 ? "now"
            : loaded > 0 && loaded + rejected == ready.Length ? "done"
            : "next";
        return new(profiling, silver);
    }

    /// <summary>
    /// 실버 적재가 끝난 뒤의 두 단계는 서버에 남은 성공 기록으로 정한다.
    /// 타겟 설계는 타겟 확정 기록이 있으면 끝, 없으면 지금 단계이고, AI 매핑은 매핑엔진이 성공(후보 준비)하면 끝이다.
    /// 골드 적재는 시작 · 성공 기록을 저장하지 않아서 여기서 정하지 않고 대기로 둔다.
    /// </summary>
    // 2026-11-27(금) [타겟 확정과 매핑엔진 성공이라는 명확한 성공 기록이 있는데 회원사 화면이 못 따르던 문제]로 타겟 확정 · 매핑엔진 성공 기록까지 반영하도록 수정
    public static MemberStageDto WithMapping(MemberStageDto stages, MappingSignals signals)
    {
        if (stages.Silver != "done") return stages;
        var targetDone = signals.TargetConfirmed || signals.MappingStarted;
        if (!targetDone) return stages with { Target = "now" };
        var mapping = signals.CandidateReady ? "done" : signals.MappingStarted ? "run" : "now";
        return stages with { Target = "done", Mapping = mapping };
    }
}

/// <summary>한 건에 남은 타겟 확정 · 매핑 · 매핑엔진 성공 기록 여부</summary>
public record MappingSignals(bool TargetConfirmed, bool MappingStarted, bool CandidateReady);
