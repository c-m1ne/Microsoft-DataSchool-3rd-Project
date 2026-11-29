// 2026-11-29(일) [하단바의 "단계 카드를 눌러 이어서 진행해요" 안내를 빼 달라는 요청]으로 해당 단계가 없을 때의 설명 문구 삭제
// 2026-11-19(목) [진행 현황이 선택한 회원사의 현재 단계를 색으로 보여주려고] 제출 요약 · 프로파일링 · 프로파일링 리뷰 결과로 7단계 상태를 계산하는 함수 추가
import type { BatchSummary, DqReviewResult, IngestRun, ProfilingResult, ProgressSnapshot, StageInfo, TodoInfo } from './types';

const idle = (): StageInfo => ({ state: 'next', big: '—', unit: '', caption: '' });

/**
 * 선택한 회원사 건의 7단계 상태.
 * 값이 없는 단계(AI 매핑 · Gold)는 대기 중으로 둔다. 숫자는 화면에서 읽은 파일 수만 쓴다.
 */
export function buildProgress(summary: BatchSummary, profiling: ProfilingResult | null, review: DqReviewResult | null, run: IngestRun | null = null): ProgressSnapshot {
  const stages: StageInfo[] = Array.from({ length: 7 }, idle);
  let todo: TodoInfo | undefined;

  // 2026-11-23(월) [브론즈 적재를 관리자가 시작하게 바뀌어서] 회원사는 업로드까지만 하므로 업로드 단계는 업로드 완료 시각으로 보고, 적재 시작 전 · 적재 중 · 적재 실패 · 적재 확인 대기를 브론즈 단계에 나누어 보여주도록 수정
  const active = !summary.finishedAt && !summary.rejectedAt;
  if (summary.submittedAt) stages[0] = { state: 'done', big: '—', unit: '', caption: '회원사가 업로드했어요' };

  if (active && summary.submittedAt && !summary.startedAt) {
    stages[1] = { state: 'now', big: '—', unit: '', caption: '브론즈 적재를 시작해 주세요', nowCta: '적재 시작' };
    todo = { title: '브론즈 적재를 시작해 주세요', description: '위쪽 "브론즈 적재 시작" 버튼을 눌러 시작해요' };
  }
  if (active && summary.startedAt && !summary.reviewedAt) {
    if (run?.status === 'failed') {
      stages[1] = { state: 'err', big: '—', unit: '', caption: '브론즈 적재에 실패했어요' };
      todo = { title: '브론즈 적재에 실패했어요', description: '데이터 팀에 문의하거나 이 건을 반려해 주세요' };
    } else if (run?.status === 'succeeded' || run?.status === 'unknown') {
      stages[1] = { state: 'now', big: '—', unit: '', caption: '적재 결과를 확인해 주세요', nowCta: '적재 확인하기' };
      todo = { title: '적재 결과를 확인해 주세요', description: '표를 확인한 뒤 다음 단계로 넘겨요', ctaLabel: '브론즈 테이블 적재 열기', targetStage: 1 };
    } else {
      // 2026-11-28(토) [실행 중인 활동을 협의한 문구로 보여주려고] 지금 하는 일 문구가 있으면 단계 문구로 쓰도록 수정
      stages[1] = { state: 'run', big: '—', unit: '', caption: run?.stepText || '브론즈에 적재 중이에요' };
    }
  }

  if (summary.reviewedAt) {
    stages[1] = { state: 'done', big: '—', unit: '', caption: '적재를 확인했어요' };
    const proc = profiling?.processing;
    const files = proc?.files ?? [];
    const count = files.length || profiling?.files.length || 0;
    const big = count > 0 ? String(count) : '—';
    const unit = count > 0 ? '개 파일' : '';
    // 2026-11-22(일) [프로파일링과 DQ 검사를 한 단계로 합쳐서] 프로파일링 단계는 DQ 검사까지 끝나야 완료로 계산하도록 수정
    // 2026-11-23(월) [프로파일링을 프로파일링 화면의 시작 버튼으로 시작하게 바뀌어서] 적재를 확인했지만 시작 전이면 지금 할 일로 보여주도록 수정
    if (summary.profilingStarted === false && active) {
      stages[2] = { state: 'now', big: '—', unit: '', caption: '프로파일링을 시작해 주세요', nowCta: '프로파일링 시작' };
      todo = { title: '프로파일링을 시작해 주세요', description: '프로파일링 화면의 "프로파일링 시작하기" 버튼으로 시작해요', ctaLabel: '프로파일링 열기', targetStage: 2 };
    } else if (!profiling) {
      stages[2] = { state: 'run', big, unit, caption: '프로파일링을 준비하고 있어요' };
    } else if (proc?.failedText) {
      stages[2] = { state: 'err', big, unit, caption: '프로파일링에서 멈췄어요' };
      todo = { title: '프로파일링에서 멈췄어요', description: '프로파일링 화면에서 다시 시작해 주세요', ctaLabel: '프로파일링 열기', targetStage: 2 };
    } else if (proc) {
      const profRunning = files.some((f) => f.status === '대기 중' || f.status === '프로파일링 중');
      const dqRunning = files.some((f) => f.status === 'DQ 검사 중');
      stages[2] = profRunning || dqRunning
        ? { state: 'run', big, unit, caption: proc?.stepText || (profRunning ? '프로파일링 중이에요' : 'DQ 검사 중이에요') }
        : { state: 'done', big, unit, caption: '프로파일링과 DQ 검사를 마쳤어요' };
    } else {
      stages[2] = { state: 'done', big, unit, caption: '프로파일링과 DQ 검사를 마쳤어요' };
    }

    // 2026-11-23(월) [승인 · 반영을 실버 테이블 적재에서 하게 바뀌어서] 프로파일링 리뷰는 결과를 확인하는 단계로 검사가 끝나면 완료로 보고, 승인 대기 · 반영 대기는 실버 테이블 적재가 지금 할 일이 되도록 수정
    const rf = review?.files ?? [];
    if (rf.length > 0) {
      const checking = rf.filter((f) => f.status === '검사 중').length;
      const ready = rf.filter((f) => f.status !== '검사 중' && f.status !== '검사 실패');
      if (checking > 0 && ready.length > 0) {
        stages[3] = { state: 'now', big: String(ready.length), unit: '개 파일', caption: '결과를 확인해요', nowCta: '리뷰 열기' };
      } else if (checking === 0) {
        stages[3] = { state: 'done', big: String(rf.length), unit: '개 파일', caption: '결과를 확인했어요' };
      }
      const count = (st: string) => ready.filter((f) => f.status === st).length;
      const pending = count('승인 대기');
      const toLoad = count('승인됨');
      const loading = count('Silver 반영 중');
      const failed = count('Silver 반영 실패');
      const loaded = count('Silver 반영 완료');
      const rejected = count('반려');
      if (failed > 0) {
        stages[4] = { state: 'err', big: String(failed), unit: '개 파일', caption: '실버 테이블 적재에 실패했어요' };
        todo = { title: '실버 테이블 적재에 실패한 파일이 있어요', description: `파일 ${failed}개를 다시 시도해 주세요`, ctaLabel: '실버 테이블 적재 열기', targetStage: 4 };
      } else if (loading > 0) {
        stages[4] = { state: 'run', big: String(loading), unit: '개 파일', caption: '실버에 적재 중이에요' };
      } else if (pending + toLoad > 0) {
        stages[4] = { state: 'now', big: String(pending + toLoad), unit: '개 파일', caption: pending > 0 ? '승인을 기다려요' : '실버 테이블 반영을 기다려요', nowCta: pending > 0 ? '승인하기' : '반영하기' };
        todo = pending > 0
          ? { title: '실버 테이블 적재에서 파일을 승인해 주세요', description: `파일 ${pending}개가 승인을 기다려요`, ctaLabel: '실버 테이블 적재 열기', targetStage: 4 }
          : { title: '실버 테이블에 반영해 주세요', description: `승인한 파일 ${toLoad}개가 아직 실버에 적재되지 않았어요`, ctaLabel: '실버 테이블 적재 열기', targetStage: 4 };
      } else if (loaded > 0 && loaded + rejected === ready.length) {
        stages[4] = { state: 'done', big: String(loaded), unit: '개 파일', caption: '실버에 적재했어요' };
      }
    }

    // 2026-11-28(토) [어느 단계가 실행 중인지 문구에 보이게 해 달라는 요청]으로 자동 단계 문구를 프로파일링 · 실버 테이블 적재 단계 이름으로 나누도록 수정
    if (!todo && stages[4].state === 'run') {
      todo = { title: '실버 테이블 적재 단계를 실행하고 있어요', description: '적재가 끝나면 다음 단계로 이어져요', ctaLabel: '진행 보기', targetStage: 4 };
    } else if (!todo && stages.some((s) => s.state === 'run')) {
      todo = { title: '프로파일링 단계를 실행하고 있어요', description: '프로파일링과 DQ 검사가 끝나면 프로파일링 리뷰로 이어져요', ctaLabel: '진행 보기', targetStage: 2 };
    }
  }

  return {
    stages,
    kpi: [],
    activity: [],
    todo: todo ?? { title: `${summary.company} 건을 처리하고 있어요`, description: '' },
  };
}
