// 2026-11-28(토) [실행 중인 파이프라인 활동을 화면 문구로 보여달라는 협의안]으로 활동 이름 → 문구 표 추가
namespace Maps.Api.Integrations;

public static class PipelineActivityText
{
    const string Common = "파일별로 데이터를 분석하고 있어요.";

    static readonly Dictionary<string, string> Phrases = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Bronze_Load"] = "업로드한 원본 파일을 Bronze에 적재하고 있어요.",
        ["Schema_management"] = "AI 매핑 추천에 필요한 원본 컬럼 정보를 추출하고 있어요.",
        ["type_inference"] = "원본 데이터를 분석해 컬럼별 데이터 타입을 추정하고 있어요.",
        // 이전 이름. 파이프라인이 type_inference로 바뀌기 전 실행 기록이 남아 있어 함께 받는다
        ["Data_Type_inference"] = "원본 데이터를 분석해 컬럼별 데이터 타입을 추정하고 있어요.",
        ["technical_Dq"] = "MAPS 데이터 품질 규칙에 따라 오류가 있는지 검사하고 있어요.",
        ["silver_load"] = "확정된 데이터를 Silver에 적재하고 있어요.",
        ["Mapping_Run"] = "확정된 매핑 규칙에 따라 데이터를 대상 구조로 변환하고 있어요.",
        ["Gold_Lad"] = "변환한 데이터를 최종 결과 테이블에 적재하고 있어요.",
    };

    /// <summary>실행 중인 활동 중 표에 있는 것만 문구로 바꾼다. 표에 없는 이름(ForEach 같은 바깥 활동)은 무시하고, 없으면 null</summary>
    public static string? For(IEnumerable<FabricStep>? steps)
    {
        var phrases = (steps ?? []).Where(s => s.Status == "running" && Phrases.ContainsKey(s.Name)).Select(s => Phrases[s.Name]).Distinct().ToList();
        return phrases.Count switch { 0 => null, 1 => phrases[0], _ => Common };
    }
}
