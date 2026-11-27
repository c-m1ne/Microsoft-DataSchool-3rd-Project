// 2026-11-27(금) [회원사 진행 상황이 관리자 진행 현황과 같은 단계를 보이게 하려고] 파일 상태로 프로파일링 · 실버 단계 상태를 정하는 규칙 테스트 추가
using Maps.Api.Integrations;
using Xunit;

namespace Maps.Api.Tests;

public class MemberStagesTests
{
    static DqReviewDto Review(params string[] statuses) =>
        new(statuses.Select((s, i) => new DqReviewFileDto($"f{i}", $"f{i}", $"f{i}.csv", "r", s, null, null, [], [], [], [])).ToArray(), null);

    [Fact]
    public void Unreadable_review_means_profiling_is_still_preparing()
        => Assert.Equal(new MemberStageDto("run", "next"), MemberStages.From(null));

    [Fact]
    public void Checking_files_keep_profiling_running()
        => Assert.Equal("run", MemberStages.From(Review("검사 중", "승인 대기")).Profiling);

    [Fact]
    public void Waiting_for_approval_is_silver_now()
        => Assert.Equal(new MemberStageDto("done", "now"), MemberStages.From(Review("승인 대기", "승인됨")));

    [Fact]
    public void Loading_into_silver_is_run_and_failure_is_err()
    {
        Assert.Equal("run", MemberStages.From(Review("Silver 반영 중", "승인 대기")).Silver);
        Assert.Equal("err", MemberStages.From(Review("Silver 반영 실패", "Silver 반영 중")).Silver);
    }

    [Fact]
    public void All_loaded_or_rejected_is_silver_done()
        => Assert.Equal(new MemberStageDto("done", "done"), MemberStages.From(Review("Silver 반영 완료", "반려")));

    [Fact]
    public void Only_failed_checks_make_profiling_err()
        => Assert.Equal(new MemberStageDto("err", "next"), MemberStages.From(Review("검사 실패")));
}
