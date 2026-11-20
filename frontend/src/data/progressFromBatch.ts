// 2026-11-19(목) [진행 현황이 선택한 회원사의 현재 단계를 색으로 보여주려고] 제출 요약 · 프로파일링 · DQ 리뷰 결과로 7단계 상태를 계산하는 함수 추가
import type { BatchSummary, DqReviewResult, ProfilingResult, ProgressSnapshot, StageInfo, TodoInfo } from './types';

const idle = (): StageInfo => ({ state: 'next', big: '—', unit: '', caption: '' });

/**
 * 선택한 회원사 건의 7단계 상태.
 * 값이 없는 단계(AI 매핑 · Gold)는 대기 중으로 둔다. 숫자는 화면에서 읽은 파일 수만 쓴다.
 */
export function buildProgress(summary: BatchSummary, profiling: ProfilingResult | null, review: DqReviewResult | null): ProgressSnapshot {
  const stages: StageInfo[] = Array.from({ length: 7 }, idle);
  let todo: TodoInfo | undefined;

  if (summary.submittedAt) stages[0] = { state: 'done', big: '—', unit: '', caption: '회원사가 제출했어요' };

  if (summary.submittedAt && !summary.reviewedAt) {
    stages[1] = { state: 'now', big: '—', unit: '', caption: '적재 결과를 확인해 주세요', nowCta: '적재 확인하기' };
    todo = { title: '적재 결과를 확인해 주세요', description: '표를 확인한 뒤 다음 단계로 넘겨요', ctaLabel: 'Bronze 적재 열기', targetStage: 1 };
  }

  if (summary.reviewedAt) {
    stages[1] = { state: 'done', big: '—', unit: '', caption: '적재를 확인했어요' };
    const proc = profiling?.processing;
    const files = proc?.files ?? [];
    const count = files.length || profiling?.files.length || 0;
    const big = count > 0 ? String(count) : '—';
    const unit = count > 0 ? '개 파일' : '';
    if (!profiling) {
      stages[2] = { state: 'run', big, unit, caption: '프로파일링을 준비하고 있어요' };
    } else if (proc?.failedText) {
      stages[2] = { state: 'err', big, unit, caption: '프로파일링에서 멈췄어요' };
      todo = { title: '프로파일링에서 멈췄어요', description: '프로파일링 화면에서 다시 시작해 주세요', ctaLabel: '프로파일링 열기', targetStage: 2 };
    } else if (proc) {
      const profRunning = files.some((f) => f.status === '대기 중' || f.status === '프로파일링 중');
      const dqRunning = files.some((f) => f.status === 'DQ 검사 중');
      stages[2] = profRunning ? { state: 'run', big, unit, caption: '프로파일링 중이에요' } : { state: 'done', big, unit, caption: '프로파일링을 마쳤어요' };
      stages[3] = dqRunning ? { state: 'run', big, unit, caption: 'DQ 검사 중이에요' } : profRunning ? idle() : { state: 'done', big, unit, caption: 'DQ 검사를 마쳤어요' };
    } else {
      stages[2] = { state: 'done', big, unit, caption: '프로파일링을 마쳤어요' };
      stages[3] = { state: 'done', big, unit, caption: 'DQ 검사를 마쳤어요' };
    }

    // 검사가 끝난 파일부터 리뷰할 수 있어서, 승인 대기 파일이 있으면 DQ 검사가 덜 끝나도 DQ 리뷰가 지금 할 일이다
    const pending = review?.files.filter((f) => f.status === '승인 대기').length ?? 0;
    if (pending > 0) {
      stages[4] = { state: 'now', big: String(pending), unit: '개 파일', caption: '승인을 기다려요', nowCta: '리뷰 시작' };
      todo = { title: 'DQ 리뷰를 해 주세요', description: `파일 ${pending}개가 승인을 기다려요`, ctaLabel: 'DQ 리뷰 열기', targetStage: 4 };
    } else if (review && review.files.length > 0) {
      // 2026-11-20(금) [승인과 Silver 반영을 나눠서] 승인만 하고 반영 전 · 반영 중 · 반영 실패 파일이 있으면 아직 진행 중으로 안내
      const toLoad = review.files.filter((f) => f.status === '승인됨' || f.status === 'Silver 반영 실패').length;
      const loading = review.files.filter((f) => f.status === 'Silver 반영 중').length;
      if (toLoad > 0) {
        stages[4] = { state: 'now', big: String(toLoad), unit: '개 파일', caption: 'Silver 반영을 기다려요', nowCta: '리뷰 이어서' };
        todo = { title: 'Silver에 반영해 주세요', description: `승인한 파일 ${toLoad}개가 아직 Silver에 반영되지 않았어요`, ctaLabel: 'DQ 리뷰 열기', targetStage: 4 };
      } else if (loading > 0) {
        stages[4] = { state: 'run', big: String(loading), unit: '개 파일', caption: 'Silver에 반영 중이에요' };
      } else if (review.files.every((f) => f.status === 'Silver 반영 완료' || f.status === '반려')) {
        stages[4] = { state: 'done', big: String(review.files.length), unit: '개 파일', caption: '모든 파일을 결정했어요' };
      }
    }

    if (!todo && stages.some((s) => s.state === 'run')) {
      todo = { title: '자동 단계를 실행하고 있어요', description: '프로파일링과 DQ 검사가 끝나면 DQ 리뷰로 이어져요', ctaLabel: '진행 보기', targetStage: 2 };
    }
  }

  return {
    stages,
    kpi: [],
    activity: [],
    todo: todo ?? { title: `${summary.company} 건을 처리하고 있어요`, description: '단계 카드를 눌러 이어서 진행해요' },
  };
}
