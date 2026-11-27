// 2026-11-27(금) [프로파일링이 100%인데 실행 중으로 뜨던 문제]로 파이프라인 상태와 상관없이 결과가 다 있으면 완료로 보이는지 확인하는 시험 추가
using Maps.Api.Integrations;
using Xunit;

namespace Maps.Api.Tests;

public class ProfilingProcessingTests
{
    const string FileId = "11111111-1111-1111-1111-111111111111";

    static ResultsSnapshot Snapshot(string runStatus, bool dqDone)
    {
        var table = new BronzeTableInfo($"bronze_file_{FileId.Replace("-", "")}", "a.csv", 10, ["id"]);
        var columns = new[] { new ProfileColumnRow(FileId, 1, "id", "int", 10, 0, 0, 10, null, null, "1", "10") };
        var runs = new[] { new DqRunRow("r1", 1, FileId, null, "COMPLETED", DateTime.UtcNow, dqDone ? DateTime.UtcNow : null, null, null, null) };
        return new ResultsSnapshot([table], new FabricRunInfo(runStatus, DateTime.UtcNow, null, null, []), new MetaResults(columns, runs, []));
    }

    [Theory]
    [InlineData("succeeded")]
    [InlineData("running")]
    [InlineData("unknown")]
    public void All_results_present_means_profiling_is_done_whatever_the_pipeline_status(string runStatus)
        => Assert.Null(ResultsMapper.ToProfiling(Snapshot(runStatus, dqDone: true)).Processing);

    [Fact]
    public void Missing_dq_result_keeps_profiling_processing()
        => Assert.NotNull(ResultsMapper.ToProfiling(Snapshot("running", dqDone: false)).Processing);

    [Fact]
    public void Failed_pipeline_still_reports_failure()
        => Assert.NotNull(ResultsMapper.ToProfiling(Snapshot("failed", dqDone: true)).Processing?.FailedText);
}
