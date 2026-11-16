// 2026-11-16(월) [적재 시작 후 Fabric 진행 상태를 보여주려고] 적재 진행 · 완료 · 실패 카드 추가
// 2026-11-16(월) [적재 중임을 한눈에 보이게] 진행 중 아이콘을 돌아가는 스피너로 수정
// 2026-11-16(월) [적재 대기가 길어 지루하지 않도록] 대기 중 고양이 게임을 붙이고 완료 후에도 게임이 끝날 때까지 유지하도록 수정
import { CenterLoading, Spinner } from '../../components/WaitingCard';
import { WaitCompanion } from '../../components/WaitCompanion';
import type { IngestRun, IngestStep } from '../../data/types';

export type IngestPhase = 'starting' | 'running' | 'succeeded' | 'failed' | 'unknown';

const STEP_LABEL: Record<IngestStep['status'], string> = {
  running: '진행 중',
  succeeded: '완료',
  failed: '실패',
  unknown: '확인 중',
};

const TEXT: Record<IngestPhase, { title: string; desc: string }> = {
  starting: { title: '적재를 시작하고 있어요', desc: '잠시만 기다려 주세요' },
  running: { title: 'Bronze 적재 중이에요', desc: '화면을 나가도 적재는 이어서 진행돼요' },
  succeeded: { title: 'Bronze 적재를 마쳤어요', desc: '오른쪽 위 [결과 확인하기]를 눌러 이어서 진행해 주세요' },
  failed: { title: '적재하지 못했어요', desc: '' },
  unknown: { title: '적재 요청을 접수했어요', desc: '진행 상태를 확인할 수 없어요. 관리자에게 문의해 주세요' },
};

const ICON = {
  done: 'M20 6 9 17l-5-5',
  fail: 'M18 6 6 18 M6 6l12 12',
  wait: 'M12 6v6l4 2 M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0',
};

function Svg({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

interface Props {
  phase: IngestPhase;
  run?: IngestRun;
  /** 상태를 몇 번 읽지 못했을 때 */
  stale?: boolean;
  /** 적재가 끝났을 때 게임 오버 화면에서 쓸 [결과 확인하기] 동작 */
  onNext?: () => void;
}

/** 적재 진행 상태 (SCR-004 적재 시작 후) */
export function IngestProgress({ phase, run, stale, onNext }: Props) {
  const text = TEXT[phase];
  const steps = run?.steps ?? [];
  // 2026-11-16(월) [적재 중 로딩이 화면 가운데에 보이도록] 시작 · 진행 중일 때는 가운데 로딩 표시로 수정
  const waiting = phase === 'starting' || phase === 'running';
  const desc = phase === 'failed' ? run?.message || '관리자에게 문의해 주세요' : text.desc;
  return (
    <section aria-label="Bronze 적재 진행" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '24px 28px', marginBottom: 14 }}>
      {waiting ? (
        <CenterLoading title={text.title} description={desc} minHeight={220} />
      ) : (
      <div role="status" aria-live="polite" style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
        <span style={{ width: 52, height: 52, borderRadius: 16, background: 'var(--bF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none', color: 'var(--f1D1D1F)' }}>
          {waiting ? <Spinner /> : <Svg d={phase === 'succeeded' ? ICON.done : phase === 'failed' ? ICON.fail : ICON.wait} size={24} />}
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 25, fontWeight: 700, letterSpacing: -0.4 }}>{text.title}</div>
          <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 4 }}>{desc}</div>
        </div>
      </div>
      )}
      {steps.length > 0 && (
        <ol style={{ listStyle: 'none', margin: '20px 0 0', padding: 0, display: 'grid', gap: 8 }}>
          {steps.map((s, i) => (
            <li key={`${s.name}-${i}`} style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--bF5F5F7)', borderRadius: 14, padding: '12px 16px', fontSize: 15 }}>
              <span style={{ width: 24, display: 'flex', justifyContent: 'center', color: 'var(--f1D1D1F)' }}>
                {s.status === 'running' ? <Spinner size={16} /> : <Svg d={s.status === 'succeeded' ? ICON.done : s.status === 'failed' ? ICON.fail : ICON.wait} />}
              </span>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</span>
              <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{STEP_LABEL[s.status]}</span>
            </li>
          ))}
        </ol>
      )}
      {phase === 'running' && steps.length === 0 && <div style={{ marginTop: 18, fontSize: 14, color: 'var(--f6E6E73)' }}>단계 정보를 불러오는 중이에요</div>}
      {stale && <div style={{ marginTop: 14, fontSize: 13, color: 'var(--f6E6E73)' }}>진행 상태를 읽지 못하고 있어요. 계속 다시 시도하고 있어요</div>}
      <WaitCompanion done={!waiting} nextLabel="결과 확인하기" onNext={phase === 'succeeded' ? onNext : undefined} />
    </section>
  );
}
