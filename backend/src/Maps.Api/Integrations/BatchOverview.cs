// 2026-12-01(화) [관리자가 회원사를 고르기 전에도 모든 건이 어느 단계인지 보려고] 건마다 지금 있는 단계(7칸 중 하나)와 상태를 정하는 계산 추가
namespace Maps.Api.Integrations;

/// <summary>
/// 단계 번호는 진행 현황 카드 순서와 같다: 0 데이터 등록 · 1 브론즈 · 2 프로파일링 · 3 실버 · 4 타겟 모델 설계 · 5 AI 매핑 · 6 골드.
/// 상태는 run · now · err · done · next (관리자 진행 현황의 단계 상태와 같다)
/// </summary>
public record BatchCurrentStage(int Stage, string State);

public static class BatchOverview
{
    /// <param name="queueStage">/api/batches/queue가 쓰는 단계 문구(uploading · uploaded · importing · importFailed · loading · failed · review · working · unknown)</param>
    /// <param name="later">프로파일링을 시작한 건의 프로파일링 · 실버 · 타겟 · AI 매핑 상태. 읽지 못했으면 null</param>
    /// <param name="goldStatus">Gold 적재 기록(MappingExecutionReleases.GoldStatus). 시작 기록이 없으면 null</param>
    // 2026-12-01(화) [AI 매핑 후보가 준비됐어도 관리자가 검토하고 Gold를 시작하기 전이라서] 후보 준비 뒤 Gold 기록이 없으면 AI 매핑 칸의 지금 할 일(now)로 두도록 정함. 관리자가 매핑 검토를 끝냈는지는 읽지 않음(확인 안 됨)
    public static BatchCurrentStage Of(string queueStage, bool profilingStarted, MemberStageDto? later, string? goldStatus)
    {
        if (!profilingStarted)
            return queueStage switch
            {
                "uploading" or "importing" => new(0, "run"),
                "importFailed" => new(0, "err"),
                "loading" => new(1, "run"),
                "failed" => new(1, "err"),
                "working" => new(2, "now"),
                _ => new(1, "now"),
            };

        var s = later ?? MemberStages.From(null);
        (int Stage, string State)[] steps = [(2, s.Profiling), (3, s.Silver), (4, s.Target), (5, s.Mapping)];
        foreach (var (stage, state) in steps)
            if (state != "done") return new(stage, state);

        return goldStatus switch
        {
            null => new(5, "now"),
            "GOLD_LOADED" or "NOTHING_TO_LOAD" => new(6, "done"),
            "FAILED" => new(6, "err"),
            _ => new(6, "run"),
        };
    }
}
