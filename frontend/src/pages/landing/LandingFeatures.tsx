// 2026-11-24(화) [랜딩 리뉴얼 목업 확정]으로 주요 기능 화면 추가
import { Banner } from './LandingLayout';
import { ExportVisual, FeatureRow, FormatsVisual, MapsVisual, MaskVisual, ProfileVisual, QualityVisual } from './landingParts';

export function LandingFeatures() {
  return (
    <>
      <Banner title="주요 기능" seed={31} />
      <FeatureRow kind="AI 매핑" title={'근거와 함께\n추천합니다'} desc={'표준 사전과 과거 결정을 근거로 매핑을 추천합니다\n신뢰도와 판단 이유도 함께 보여 드립니다'} caption="추천 매핑과 신뢰도 (예시)" visual={<MapsVisual />} />
      <FeatureRow flip kind="프로파일링" title={'적재한 데이터를\n먼저 살펴봅니다'} desc={'적재한 데이터를 컬럼별로 살펴보고 담당자가 검토합니다\n문제가 있는 부분을 미리 찾아낼 수 있습니다'} caption="컬럼별 요약 (예시)" visual={<ProfileVisual />} />
      <FeatureRow kind="데이터 품질 검사" title={'규칙에 맞지 않으면\n격리합니다'} desc={'품질 규칙에 맞지 않는 데이터는 삭제하지 않고 격리합니다\n위반한 규칙과 함께 보관합니다'} caption="검사 결과 (예시)" visual={<QualityVisual />} />
      <FeatureRow flip kind="개인정보 화면 가림" title={'민감한 정보는\n가려서 봅니다'} desc={'화면에 표시되는 개인정보를 가릴 수 있습니다\n한 번 정한 설정은 작업이 끝날 때까지 유지됩니다'} caption="화면 표시 (예시)" visual={<MaskVisual />} />
      <FeatureRow kind="내보내기" title={'승인된 데이터를\n그대로 내보냅니다'} desc="골드 테이블에 적재된 데이터를 다른 DB로 내보낼 수 있습니다" caption="내보내기 흐름" visual={<ExportVisual />} />
      {/* 2026-11-28(토) [ZIP은 받지 않기로 해서] 지원 형식 문구에서 ZIP 제거 */}
      {/* 2026-11-30(월) [주석이 화면에 글자로 보인다는 제보]로 JSX 주석 형식으로 수정 */}
      <FeatureRow flip kind="파일 형식" title={'여러 형식의\n파일을 받습니다'} desc={'CSV, XLSX, JSON, TXT 파일을 올릴 수 있습니다\n음성 파일은 받지 않습니다'} caption="지원하는 파일" visual={<FormatsVisual />} />
      <div className="lp-tail" />
    </>
  );
}
