// 2026-11-16(월) [적재 · 결과 대기가 길어 지루하지 않도록] 대기 중 고양이 게임 초대 문구와 게임 영역 추가
// 2026-11-16(월) [게임을 하려고 스크롤을 내려야 하는 불편을 줄이려고] 위쪽 간격을 줄이고 게임을 열면 게임 영역이 보이도록 스크롤하게 수정
import { useEffect, useRef, useState } from 'react';
import { CAT_SPRITES } from './catSprites';
import { MiniGame, type GameStatus } from './MiniGame';

interface Props {
  /** 기다리던 일이 끝났을 때. 게임 중이면 게임이 끝날 때까지 남겨 둔다 */
  done: boolean;
  nextLabel?: string;
  onNext?: () => void;
  /** 게임이 진행 중인지(열려 있고 시작한 상태) 알려준다 */
  onActiveChange?: (active: boolean) => void;
  /** 초대 문구 아래 안내. 기다리는 일에 맞춰 넘긴다 */
  hint?: string;
}

// 2026-11-18(수) [회원사 화면은 제출 용어를 쓰도록] 대기 안내 문구를 화면이 정하도록 hint 속성 추가
export function WaitCompanion({ done, nextLabel, onNext, onActiveChange, hint = '적재가 끝나면 알려드릴게요.' }: Props) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<GameStatus>('idle');
  const active = open && status !== 'idle';
  const gameRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    gameRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' });
  }, [open]);

  useEffect(() => {
    onActiveChange?.(active);
  }, [active, onActiveChange]);

  if (done && !active) return null;
  return (
    <div style={{ marginTop: 16, textAlign: 'left' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 18, flexWrap: 'wrap' }}>
        <img src={CAT_SPRITES.sit} width={72} height={69} alt="" style={{ imageRendering: 'pixelated', flex: 'none' }} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 700 }}>기다리는 동안 냥이랑 놀아요</div>
          <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 2 }}>{hint}</div>
        </div>
        {!open && (
          <button type="button" onClick={() => setOpen(true)} style={{ font: 'inherit', fontSize: 14, fontWeight: 600, minHeight: 40, padding: '0 18px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
            게임 시작
          </button>
        )}
      </div>
      {open && (
        <div ref={gameRef} style={{ marginTop: 12 }}>
          <MiniGame
            onStatus={setStatus}
            onClose={() => {
              setStatus('idle');
              setOpen(false);
            }}
            nextLabel={done ? nextLabel : undefined}
            onNext={done ? onNext : undefined}
          />
        </div>
      )}
    </div>
  );
}
