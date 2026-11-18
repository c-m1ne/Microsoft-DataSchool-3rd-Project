// 2026-11-16(월) [적재 시작 후 Fabric 진행 상태를 보여주려고] 적재 진행 · 완료 · 실패 카드 추가
// 2026-11-16(월) [적재 중임을 한눈에 보이게] 진행 중 아이콘을 돌아가는 스피너로 수정
// 2026-11-16(월) [적재 대기가 길어 지루하지 않도록] 대기 중 고양이 게임을 붙이고 완료 후에도 게임이 끝날 때까지 유지하도록 수정
import { CenterLoading, Spinner } from '../../components/WaitingCard';
import { WaitCompanion } from '../../components/WaitCompanion';

export type IngestPhase = 'starting' | 'running' | 'succeeded' | 'failed' | 'unknown';

// 2026-11-18(수) [회원사 화면은 업로드 · 제출 용어만 쓰려고] 적재 문구를 제출 문구로 수정
const TEXT: Record<IngestPhase, { title: string; desc: string }> = {
  starting: { title: '제출을 시작하고 있어요', desc: '잠시만 기다려 주세요' },
  running: { title: '제출하는 중이에요', desc: '화면을 나가도 제출은 이어서 진행돼요' },
  succeeded: { title: '제출을 마쳤어요', desc: '오른쪽 위 [결과 확인하기]를 눌러 이어서 진행해 주세요' },
  failed: { title: '제출하지 못했어요', desc: '' },
  unknown: { title: '제출 요청을 접수했어요', desc: '진행 상태를 확인할 수 없어요. 관리자에게 문의해 주세요' },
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
  /** 상태를 몇 번 읽지 못했을 때 */
  stale?: boolean;
  /** 제출이 끝났을 때 게임 오버 화면에서 쓸 [결과 확인하기] 동작 */
  onNext?: () => void;
}

/** 제출 진행 상태 (SCR-004 제출 시작 후, 회원사 화면) */
export function IngestProgress({ phase, stale, onNext }: Props) {
  const text = TEXT[phase];
  // 2026-11-16(월) [적재 중 로딩이 화면 가운데에 보이도록] 시작 · 진행 중일 때는 가운데 로딩 표시로 수정
  const waiting = phase === 'starting' || phase === 'running';
  // 2026-11-18(수) [회원사에게 Fabric 단계 이름 · 오류 원문을 보이지 않으려고] 실패 안내를 고정 문구로 수정
  const desc = phase === 'failed' ? '관리자에게 문의해 주세요' : text.desc;
  return (
    <section aria-label="제출 진행" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '24px 28px', marginBottom: 14 }}>
      {waiting ? (
        <CenterLoading title={text.title} description={desc} minHeight={0} />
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
      {stale && <div style={{ marginTop: 14, fontSize: 13, color: 'var(--f6E6E73)' }}>진행 상태를 읽지 못하고 있어요. 계속 다시 시도하고 있어요</div>}
      <WaitCompanion done={!waiting} nextLabel="결과 확인하기" hint="제출이 끝나면 알려드릴게요." onNext={phase === 'succeeded' ? onNext : undefined} />
    </section>
  );
}
