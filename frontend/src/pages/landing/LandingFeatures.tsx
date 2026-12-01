import { Banner } from './LandingLayout';
import { ExportVisual, FeatureRow, FormatsVisual, ProfileVisual, QualityVisual } from './landingParts';

const targetColumns = [
  { logicalName: '고객번호', physicalName: 'CUST_NO', dataType: 'VARCHAR(20)' },
  { logicalName: '고객명', physicalName: 'CUST_NM', dataType: 'VARCHAR(100)' },
  { logicalName: '등록일자', physicalName: 'REG_DT', dataType: 'DATE' },
];

function TargetDesignVisual() {
  return (
    <>
      {targetColumns.map(({ logicalName, physicalName, dataType }) => (
        <div className="lp-item" key={physicalName} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) auto', gap: 12 }}>
          <span className="nm">{logicalName}</span>
          <span style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 14, overflowWrap: 'anywhere' }}>{physicalName}</span>
          <span className="lp-chip" style={{ fontSize: 12 }}>{dataType}</span>
        </div>
      ))}
      <div className="lp-note">담당자가 추천 컬럼을 검토하고 확정합니다</div>
    </>
  );
}

export function LandingFeatures() {
  return (
    <>
      <Banner title="주요 기능" seed={31} />
      <FeatureRow kind="AI 타겟 설계" title={'표준에 맞는\n데이터 구조를 설계합니다'} desc={'원본 스키마와 표준 사전을 바탕으로 컬럼을 추천합니다\n논리명, 물리명, 자료형을 검토하고 확정할 수 있습니다'} caption="AI 타겟 컬럼 추천 (예시)" visual={<TargetDesignVisual />} />
      <FeatureRow flip kind="프로파일링" title={'적재한 데이터를\n먼저 살펴봅니다'} desc={'적재한 데이터를 컬럼별로 살펴보고 담당자가 검토합니다\n문제가 있는 부분을 미리 찾아낼 수 있습니다'} caption="컬럼별 요약 (예시)" visual={<ProfileVisual />} />
      <FeatureRow kind="데이터 품질 검사" title={'규칙에 맞지 않으면\n격리합니다'} desc={'품질 규칙에 맞지 않는 데이터는 삭제하지 않고 격리합니다\n위반한 규칙과 함께 보관합니다'} caption="검사 결과 (예시)" visual={<QualityVisual />} />
      <FeatureRow flip kind="내보내기" title={'승인된 데이터를\n그대로 내보냅니다'} desc="골드 테이블에 적재된 데이터를 다른 DB로 내보낼 수 있습니다" caption="내보내기 흐름" visual={<ExportVisual />} />
      <FeatureRow kind="파일 형식" title={'여러 형식의\n파일을 받습니다'} desc={'CSV, XLSX, JSON, TXT 파일을 올릴 수 있습니다\n음성 파일은 받지 않습니다'} caption="지원하는 파일" visual={<FormatsVisual />} />
      <div className="lp-tail" />
    </>
  );
}
