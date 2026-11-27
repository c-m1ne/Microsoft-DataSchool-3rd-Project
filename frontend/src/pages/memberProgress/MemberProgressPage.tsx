// 2026-11-26(목) [회원사가 올린 데이터가 어디까지 진행됐는지 보게 해 달라는 요청]으로 회원사 진행 상황 화면 추가
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDataProvider } from '../../data/DataProviderContext';
import type { MemberBatch } from '../../data/types';
import { ROUTES } from '../../routes';
import { StageFlow, type FlowTile } from '../progress/ProgressView';
import { STAGE_IDLE_CAPTION } from '../progress/stages';
import { isActivePhase, memberHeadline, memberProgressText, memberTimeline, memberTiles } from './memberFlow';

const REFRESH_MS = 30_000;
const CAPTIONS = ['회원사가 파일을 올려요', STAGE_IDLE_CAPTION[1], '컬럼 특성과 DQ를 검사하고 결과를 확인해요', '정제된 테이블로 적재해요', '옮겨 갈 타겟 테이블 구조를 설계해요', '타깃 구조에 맞춰 매핑해요', STAGE_IDLE_CAPTION[6]] as const;
const AGENT = new Set([2, 5]);

const TONE: Record<'wait' | 'run' | 'done' | 'rej', CSSProperties> = {
  wait: { background: 'var(--bF0F0F2)', color: 'var(--f333336)' },
  run: { background: 'var(--accent-soft)', color: 'var(--accent)' },
  done: { background: 'var(--accent-soft)', color: 'var(--accent)' },
  rej: { background: 'var(--bF0F0F2)', color: 'var(--f6E6E73)' },
};

const card: CSSProperties = { background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 4 };
const pageBtn: CSSProperties = { font: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 8, height: 44, padding: '0 20px', border: '1px solid var(--fC7C7CC)', borderRadius: 2, background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', fontSize: 15, fontWeight: 500, cursor: 'pointer', whiteSpace: 'nowrap' };

function Svg({ d, size = 16, sw = 1.8 }: { d: string; size?: number; sw?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

// 2026-11-27(금) [회원사 진행 상황이 관리자 진행 현황과 같은 단계를 보이게 하려고] 칩 문구에 단계 상태(stages)를 반영하도록 수정
function Chip({ phase, stages }: { phase: MemberBatch['phase']; stages?: MemberBatch['stages'] }) {
  const h = memberHeadline(phase, stages);
  return <span style={{ ...TONE[h.tone], display: 'inline-flex', alignItems: 'center', height: 22, padding: '0 8px', borderRadius: 2, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>{h.chip}</span>;
}

function uploadLabel(b: MemberBatch) {
  return b.submittedAt ?? '';
}

/** 회원사 진행 상황: 올린 데이터가 어디까지 진행됐는지 관리자 메인과 같은 단계 카드로 보여 준다 */
export function MemberProgressPage() {
  const provider = useDataProvider();
  const navigate = useNavigate();
  const [list, setList] = useState<MemberBatch[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [readAt, setReadAt] = useState('');
  const [tick, setTick] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  const load = useCallback(() => setTick((x) => x + 1), []);

  useEffect(() => {
    let alive = true;
    if (!provider.getMyBatches) {
      setList([]);
      return;
    }
    provider.getMyBatches().then(
      (r) => {
        if (!alive) return;
        setList(r);
        setFailed(false);
        setReadAt(new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' }));
      },
      () => alive && (setFailed(true), setList((cur) => cur ?? [])),
    );
    return () => {
      alive = false;
    };
  }, [provider, tick]);

  const current = list?.find((b) => b.id === picked) ?? list?.[0] ?? null;
  const active = !!current && isActivePhase(current.phase);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(load, REFRESH_MS);
    return () => clearInterval(t);
  }, [active, load]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const head = (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 24, flexWrap: 'wrap' }}>
      <div>
        <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>
          <span style={{ fontSize: 12, fontWeight: 500, padding: '2px 8px', borderRadius: 6, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>진행 확인</span>
        </div>
        <h1 style={{ margin: '6px 0 0', fontSize: 28, fontWeight: 600, letterSpacing: -0.3 }}>진행 상황</h1>
      </div>
      <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
        <button type="button" className="wa-btn" onClick={load} style={pageBtn}>
          <Svg d="M20 11a8 8 0 1 0-2.3 5.7 M20 4v7h-7" />
          새로 고침
        </button>
      </div>
    </div>
  );

  if (list === null) {
    return (
      <main className="e-in e-pg" style={{ padding: '20px 24px 48px 8px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
        {head}
        <div role="status" style={{ ...card, padding: 24, fontSize: 14, color: 'var(--f6E6E73)' }}>불러오는 중이에요</div>
      </main>
    );
  }

  if (!current) {
    return (
      <main className="e-in e-pg" style={{ padding: '20px 24px 48px 8px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
        {head}
        <div style={{ ...card, padding: 24, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>{failed ? '진행 상황을 불러오지 못했어요' : '아직 올린 데이터가 없어요'}</div>
          <div style={{ fontSize: 14, color: 'var(--f6E6E73)' }}>{failed ? '잠시 뒤 다시 열어 주세요' : '파일을 올리면 이곳에서 어디까지 진행됐는지 확인할 수 있어요'}</div>
          <button type="button" className="wa-btn" onClick={() => navigate(ROUTES.dataRegistration)} style={{ height: 36, padding: '0 14px', border: '1px solid var(--fE5E5EA)', borderRadius: 4, background: 'var(--bFFFFFF)', fontSize: 14, marginTop: 8 }}>
            파일 업로드로 가기
          </button>
        </div>
      </main>
    );
  }

  const h = memberHeadline(current.phase, current.stages);
  const states = memberTiles(current.phase, current.stages);
  const allDone = current.phase === 'finished';
  const tiles: FlowTile[] = states.map((t, i) => {
    const big = i === 0 ? { big: String(current.fileCount), unit: '개 파일' } : { big: '—', unit: '' };
    return {
      info: { state: t.state, ...big, caption: '', nowCta: t.footText },
      caption: CAPTIONS[i],
      agent: AGENT.has(i),
      locked: false,
      footText: t.footText,
      open: () => undefined,
    };
  });
  const timeline = memberTimeline(current);
  const many = list.length > 1;

  return (
    <main className="e-in e-pg" style={{ padding: '20px 24px 48px 8px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
      {head}

      <section aria-label="업로드 선택" ref={boxRef} style={{ ...card, position: 'relative', zIndex: 5, padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--f6E6E73)' }}>업로드 선택</span>
        <button
          type="button"
          onClick={() => many && setOpen((v) => !v)}
          aria-haspopup={many ? 'listbox' : undefined}
          aria-expanded={many ? open : undefined}
          style={{ font: 'inherit', flex: '1 1 420px', maxWidth: 640, minHeight: 44, padding: '0 14px', border: '1px solid var(--fC7C7CC)', borderRadius: 2, background: 'var(--bFFFFFF)', display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, color: 'var(--f1D1D1F)', cursor: many ? 'pointer' : 'default', textAlign: 'left' }}
        >
          <b style={{ fontWeight: 600 }}>{uploadLabel(current)}</b>
          <span style={{ color: 'var(--f6E6E73)' }}>파일 {current.fileCount}개</span>
          <Chip phase={current.phase} stages={current.stages} />
          {current.id === list[0].id && many && <span style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>최근 업로드</span>}
          {many && (
            <span style={{ marginLeft: 'auto', display: 'flex', color: 'var(--f6E6E73)' }}>
              <Svg d="M6 9l6 6 6-6" size={14} sw={2} />
            </span>
          )}
        </button>
        <span style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--f6E6E73)' }}>{failed ? '불러오지 못했어요' : readAt ? `마지막 확인 ${readAt}` : ''}</span>
        {many && open && (
          <div role="listbox" aria-label="업로드 목록" style={{ position: 'absolute', zIndex: 20, left: 110, top: 68, width: 640, maxWidth: 'calc(100% - 130px)', background: 'var(--bFFFFFF)', border: '1px solid var(--fC7C7CC)', borderRadius: 4, boxShadow: '0 10px 32px rgba(0,0,0,.18)', padding: '4px 0' }}>
            <div style={{ padding: '8px 14px 6px', fontSize: 12, color: 'var(--f6E6E73)' }}>여러 번 올리셨다면 보고 싶은 업로드를 골라 주세요. 가장 최근 업로드를 먼저 보여드려요.</div>
            {list.map((b, i) => (
              <button
                key={b.id}
                type="button"
                role="option"
                aria-selected={b.id === current.id}
                onClick={() => {
                  setPicked(b.id);
                  setOpen(false);
                }}
                style={{ font: 'inherit', width: '100%', minHeight: 52, padding: '6px 14px', border: 0, borderTop: '1px solid var(--fF0F0F2)', background: b.id === current.id ? 'var(--bF5F5F7)' : 'var(--bFFFFFF)', display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, color: 'var(--f1D1D1F)', cursor: 'pointer', textAlign: 'left' }}
              >
                <span style={{ width: 16, flex: 'none', display: 'flex', color: 'var(--accent)' }}>{b.id === current.id && <Svg d="M20 6 9 17l-5-5" sw={2.2} />}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b style={{ fontWeight: 600 }}>{uploadLabel(b)}</b>
                  <span style={{ color: 'var(--f6E6E73)' }}> · 파일 {b.fileCount}개{i === 0 ? ' · 최근 업로드' : ''}</span>
                </span>
                <Chip phase={b.phase} stages={b.stages} />
              </button>
            ))}
          </div>
        )}
      </section>

      <section aria-label="진행 상태" style={{ ...card, padding: '20px 24px', display: 'flex', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <span aria-hidden="true" style={{ ...TONE[h.tone], width: 40, height: 40, flex: 'none', borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Svg d={h.tone === 'rej' ? 'M18 6 6 18 M6 6l12 12' : 'M20 6 9 17l-5-5'} size={20} sw={2.2} />
        </span>
        <div style={{ flex: '1 1 320px', minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, lineHeight: 1.35 }}>{h.title}</h2>
          <p style={{ margin: '4px 0 0', fontSize: 14, color: 'var(--f6E6E73)', lineHeight: 1.6 }}>{h.description}</p>
        </div>
        <span style={{ display: 'inline-flex', alignItems: 'center', height: 28, padding: '0 10px', border: '1px solid var(--fE5E5EA)', borderRadius: 4, fontSize: 13, fontWeight: 600 }}>{memberProgressText(current.phase, current.stages)}</span>
      </section>

      <section aria-label="처리 단계">
        <StageFlow tiles={tiles} allDone={allDone} readOnly top={0} />
      </section>

      <section style={{ ...card, display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '20px 24px', display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 32 }}>
          <div>
            <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 600 }}>처리 이력</h3>
            <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {timeline.map((r, i) => (
                <li key={r.text} style={{ display: 'flex', gap: 12, minHeight: 44 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: 20, flex: 'none' }}>
                    <TimelineDot state={r.state} />
                    {i < timeline.length - 1 && <span aria-hidden="true" style={{ flex: 1, width: 2, margin: '2px 0', background: r.state === 'done' ? 'var(--b1D1D1F)' : 'var(--fD1D1D6)' }} />}
                  </div>
                  <div style={{ flex: 1, minWidth: 0, paddingBottom: 12, display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ fontSize: 14, fontWeight: 500, color: r.state === 'next' ? 'var(--fAEAEB2)' : 'var(--f1D1D1F)' }}>{r.text}</span>
                    <span style={{ fontSize: 13, whiteSpace: 'nowrap', color: r.state === 'bad' ? 'var(--danger)' : 'var(--f6E6E73)' }}>{r.time ?? r.note ?? ''}</span>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 600 }}>업로드한 파일 · {current.fileCount}개</h3>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, border: '1px solid var(--fE5E5EA)', borderRadius: 4 }}>
              {current.files.map((name, i) => (
                <li key={name} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, padding: '0 12px', borderTop: i === 0 ? 0 : '1px solid var(--fF0F0F2)' }}>
                  <span style={{ display: 'flex', color: 'var(--f6E6E73)' }}>
                    <Svg d="M6 3h8l4 4v14H6z M14 3v4h4" />
                  </span>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
                </li>
              ))}
              {current.files.length === 0 && <li style={{ minHeight: 44, display: 'flex', alignItems: 'center', padding: '0 12px', fontSize: 14, color: 'var(--f6E6E73)' }}>파일 목록이 없어요</li>}
            </ul>
          </div>
        </div>
        <div style={{ padding: '14px 24px', borderTop: '1px solid var(--fE5E5EA)', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>자세한 처리 내용은 관리자가 확인해요.</span>
          {current.phase === 'rejected' && (
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
              <button type="button" onClick={() => navigate(ROUTES.dataRegistration)} style={{ font: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 7, height: 36, padding: '0 16px', borderRadius: 4, border: '1px solid var(--b1D1D1F)', background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', fontSize: 14, fontWeight: 500, cursor: 'pointer' }}>
                <Svg d="M12 16V4 M7 9l5-5 5 5 M4 20h16" size={15} />
                파일 다시 올리기
              </button>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}

function TimelineDot({ state }: { state: 'done' | 'now' | 'next' | 'bad' }) {
  if (state === 'done')
    return (
      <span style={{ width: 20, height: 20, borderRadius: 10, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Svg d="M20 6 9 17l-5-5" size={12} sw={3} />
      </span>
    );
  if (state === 'bad')
    return (
      <span style={{ width: 20, height: 20, borderRadius: 10, background: 'var(--danger)', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Svg d="M18 6 6 18 M6 6l12 12" size={12} sw={3} />
      </span>
    );
  if (state === 'now')
    return (
      <span style={{ width: 20, height: 20, borderRadius: 10, border: '2px solid var(--accent)', background: 'var(--bFFFFFF)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box' }}>
        <span style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--accent)' }} />
      </span>
    );
  return <span style={{ width: 20, height: 20, borderRadius: 10, border: '1px solid var(--fC7C7CC)', background: 'var(--bFFFFFF)', boxSizing: 'border-box' }} />;
}
