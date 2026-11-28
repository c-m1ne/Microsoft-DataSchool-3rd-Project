// 2026-11-28(토) [실행 중인 파이프라인 활동 문구 협의안]으로 문구 표 테스트 추가
using Maps.Api.Integrations;

namespace Maps.Api.Tests;

public class PipelineActivityTextTests
{
    static FabricStep Run(string name) => new(name, "running");

    [Fact]
    public void 실행_중인_활동_하나는_그_문구를_준다()
    {
        Assert.Equal("업로드한 원본 파일을 Bronze에 적재하고 있어요.", PipelineActivityText.For([Run("Bronze_Load")]));
    }

    [Fact]
    public void 서로_다른_활동이_같이_실행_중이면_공통_문구를_준다()
    {
        Assert.Equal("파일별로 데이터를 분석하고 있어요.", PipelineActivityText.For([Run("type_inference"), Run("technical_Dq")]));
    }

    [Fact]
    public void 같은_문구가_여러_번_나와도_하나로_본다()
    {
        Assert.Equal("원본 데이터를 분석해 컬럼별 데이터 타입을 추정하고 있어요.", PipelineActivityText.For([Run("type_inference"), Run("Data_Type_inference")]));
    }

    [Fact]
    public void 표에_없거나_끝난_활동은_무시한다()
    {
        Assert.Null(PipelineActivityText.For([Run("ForEach1"), new FabricStep("Bronze_Load", "succeeded")]));
        Assert.Null(PipelineActivityText.For(null));
    }

    [Fact]
    public void 이름의_대소문자는_구분하지_않는다()
    {
        Assert.Equal("확정된 데이터를 Silver에 적재하고 있어요.", PipelineActivityText.For([Run("Silver_Load")]));
    }
}
