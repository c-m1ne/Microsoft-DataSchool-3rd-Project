// 2026-11-24(화) [랜딩 리뉴얼 목업 확정]으로 서비스 소개 화면 추가
import { Banner } from './LandingLayout';
import { BarsVisual, BronzeVisual, FeatureRow, FilesVisual, GoldVisual, MapsVisual, ReviewVisual } from './landingParts';

export function LandingIntro() {
  return (
    <>
      <Banner title="서비스 소개" seed={21} />
      <section className="lp-lead">
        <div className="eyebrow">MAPS · Mapping Alignment Pathfinding Standardization</div>
        <p>
          표, 텍스트, JSON 등 어떤 형식이든 업로드하면 품질을 검사하고
          <br />
          표준화된 데이터 형식으로 옮기는 서비스입니다
        </p>
      </section>
      {/* 2026-11-27(금) [소개 문구를 '데이터를 업로드만 하면'으로 바꿔 달라는 요청]으로 제목 수정 */}
      <FeatureRow kind="데이터 등록" title={'데이터를\n업로드만 하면'} desc={'상담 기록 표, 통화 텍스트, 챗봇 로그까지\n파일을 끌어다 놓으면 형식을 알아보고 그대로 적재합니다'} caption="등록한 파일 (예시)" visual={<FilesVisual />} />
      <FeatureRow flip kind="브론즈 테이블 적재" title={'원본 그대로\n쌓아 둡니다'} desc={'변환하기 전에 원본을 그대로 적재합니다\n이후의 모든 단계는 이 원본에서 시작합니다'} caption="원본 적재 결과 (예시)" visual={<BronzeVisual />} />
      <FeatureRow kind="프로파일링" title={'버리지 않고,\n가려냅니다'} desc={'품질 규칙에 맞지 않는 데이터는 지우지 않고 격리합니다\n위반한 규칙과 함께 보관합니다'} caption="파일별 정상 비율 (예시)" visual={<BarsVisual />} />
      <FeatureRow flip kind="프로파일링 리뷰" title={'사람이 먼저\n검토합니다'} desc={'점검 결과를 담당자가 확인하고\n실버 테이블 적재 여부를 결정합니다'} caption="담당자 결정 (예시)" visual={<ReviewVisual />} />
      <FeatureRow kind="AI 매핑" title={'추천은 AI가,\n결정은 담당자가'} desc={'표준 사전과 과거 결정을 근거로 매핑을 추천하고\n신뢰도와 판단 이유를 함께 보여 드립니다'} caption="추천 매핑과 신뢰도 (예시)" visual={<MapsVisual />} />
      <FeatureRow flip kind="골드 테이블 적재" title={'승인된 것만\n남깁니다'} desc={'승인된 규칙으로 변환한 뒤 한 번 더 검증하며\n실패한 레코드는 위반 규칙과 함께 보관합니다'} caption="검증 결과 (예시)" visual={<GoldVisual />} />
      <div className="lp-tail" />
    </>
  );
}
