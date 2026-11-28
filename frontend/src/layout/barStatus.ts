// 2026-11-28(토) [처리할 일 바를 모든 화면의 하단바로 옮기는 개편]으로 하단바에 보일 상태 계산 추가
import type { ProgressSnapshot } from '../data/types';

export type BarKind = 'idle' | 'run' | 'err';

export interface BarStatus {
  kind: BarKind;
  title: string;
  sub: string;
  cta?: { label: string; stage: number };
}

interface Input {
  /** 처리할 회원사 건(또는 연동 회원사)을 골랐는지 */
  company: string | null;
  /** 건 없이 연동 회원사만 고른 상태 */
  linkedOnly: boolean;
  snapshot: ProgressSnapshot | null;
  stageTitles: readonly string[];
}

export function barStatus({ company, linkedOnly, snapshot, stageTitles }: Input): BarStatus {
  if (!company) return { kind: 'idle', title: '처리할 회원사를 선택해 주세요', sub: '파일을 업로드한 회원사를 위 버튼으로 골라요.' };
  if (linkedOnly) return { kind: 'idle', title: `${company}은(는) 시스템 연동 회원사예요`, sub: '데이터 등록 카드에서 연동 데이터를 가져와요.' };
  if (!snapshot) return { kind: 'idle', title: `${company} 건의 진행 상황을 확인하고 있어요`, sub: '' };

  const { todo, stages, halted, allDone } = snapshot;
  const cta = todo.ctaLabel && todo.targetStage !== undefined ? { label: todo.ctaLabel, stage: todo.targetStage } : undefined;
  if (halted) return { kind: 'err', title: halted.title, sub: halted.description };
  if (allDone) return { kind: 'idle', title: '마이그레이션을 모두 마쳤어요', sub: allDone.summary };
  if (stages.some((s) => s.state === 'err')) return { kind: 'err', title: todo.title, sub: todo.description, cta };
  const runIdx = stages.findIndex((s) => s.state === 'run');
  if (runIdx >= 0) {
    const title = `${stageTitles[runIdx]} 단계를 실행하고 있어요`;
    return { kind: 'run', title, sub: todo.title === title ? todo.description : stages[runIdx].caption, cta };
  }
  return { kind: 'idle', title: todo.title, sub: todo.description, cta };
}
