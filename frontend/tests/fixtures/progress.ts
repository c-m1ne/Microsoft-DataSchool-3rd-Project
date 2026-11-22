// 2026-11-22(일) [프로파일링과 DQ 검사를 합치고 실버 적재를 나눠서] 진행 현황 가짜 데이터를 새 단계 순서로 수정
// 2026-11-04(수) [화면설계서 SCR-003과의 화면 비교]로 테스트 전용 진행 현황 데이터 추가
import type { ProgressSnapshot, StageInfo } from '../../src/data/types';

/**
 * 테스트 전용 고정 데이터 — 화면설계서 v0.9 p.15 (DQ 리뷰 대기) 화면과 비교하기 위한 값.
 * 앱 코드에는 포함되지 않는다.
 */
const done = (big: string, unit: string, caption: string, completedAt: string): StageInfo => ({
  state: 'done',
  big,
  unit,
  caption,
  completedAt,
});

export const dqReviewWaiting: ProgressSnapshot = {
  stages: [
    done('5', '파일', '7,667건 등록', '08:02'),
    done('7,667', '건', '원본 그대로 보관', '08:06'),
    done('142', '컬럼', '파일 5개 분석 · 격리 711건 별도 보관', '08:12'),
    { state: 'now', big: '0', unit: '/ 5 파일', caption: '수동 승인 필요', nowCta: '검토 시작', agentLabel: '금융' },
    { state: 'next', big: '0', unit: '/ 5 파일', caption: '승인한 파일을 실버에 적재' },
    { state: 'next', big: '0', unit: '/ 37 컬럼', caption: '표준 테이블 6개' },
    { state: 'next', big: '18', unit: '규칙', caption: '승인된 규칙으로 변환' },
  ],
  kpi: [
    { title: 'Bronze', value: '7,667', percent: '100%' },
    { title: 'DQ 처리', value: '7,667', percent: '100%' },
    { title: 'Silver 후보', value: '6,956', percent: '90.7%' },
    { title: '격리', value: '711', percent: '9.3%' },
    { title: '프로파일링 리뷰', value: '0 / 5', percent: '0%' },
    { title: 'AI 매핑', value: '0 / 37', percent: '0%' },
  ],
  activity: [{ time: '08:12', message: 'DQ 검사 완료' }],
  todo: { title: '프로파일링 리뷰', description: '5개 파일이 승인을 기다려요', ctaLabel: '바로 가기', targetStage: 3 },
};
