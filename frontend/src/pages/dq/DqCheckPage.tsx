// 2026-11-23(월) [프로파일링 리뷰에서 DQ 검사 결과 화면을 그대로 보여주려고] 결과 화면만 따로 쓸 수 있게 DqCheckView 추가
// 2026-11-22(일) [DQ 검사를 프로파일링 단계에 합쳐서] 프로파일링 단계의 자세히 보기 화면으로 단계 표시 · 제목 · 다음 버튼 수정
// 2026-11-04(수) [화면설계서 SCR-007 구현]으로 DQ 검사 화면(정상 비율 · 파일별 결과 · 격리 사유 · 분포) 추가
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Donut } from '../../components/Donut';
import { EmptyStage, INBOX_ICON } from '../../components/EmptyStage';
import { LoadErrorNote } from '../../components/LoadErrorNote';
import { useDataProvider } from '../../data/DataProviderContext';
import type { DqCheckResult } from '../../data/types';
import { StageFrame } from '../../layout/StageFrame';
import { stageSteps } from '../../layout/stageSteps';
import { ROUTES } from '../../routes';
import { QuarantineModal } from './QuarantineModal';

const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
const card = { background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '20px 24px' } as const;

// 2026-11-19(목) [격리 방식을 2026-11-20 회의에서 정해서 정상 · 격리 건수가 아직 없어] 값이 null이면 비율을 계산하지 않고 "데이터 없음"으로 보여주도록 수정
const pct = (ok: number | null, total: number): number | null => (ok === null ? null : total === 0 ? 0 : Math.round((ok / total) * 1000) / 10);
const n = (v: number) => v.toLocaleString('ko-KR');
const NONE = '데이터 없음';
const num = (v: number | null) => (v === null ? <span style={{ fontSize: 16, fontWeight: 500, color: 'var(--f6E6E73)' }}>{NONE}</span> : n(v));

function headline(p: number): string {
  if (p >= 95) return '거의 모두 바로 쓸 수 있어요';
  if (p >= 85) return '10건 중 9건은 바로 쓸 수 있어요';
  return '격리가 많아요. 원인을 먼저 확인해 주세요';
}

/** 프로파일링 리뷰 안에서 쓰는 DQ 검사 결과 (제목줄 없이 결과 화면만) */
export function DqCheckView() {
  const provider = useDataProvider();
  const [result, setResult] = useState<DqCheckResult | null | undefined>(undefined);
  const [fileId, setFileId] = useState<string>('all');
  const [qOpen, setQOpen] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    provider.getDqCheck().then(
      (r) => {
        if (!alive) return;
        setResult(r);
        setLoadError(false);
      },
      () => alive && setLoadError(true),
    );
    return () => {
      alive = false;
    };
  }, [provider, tick]);
  return (
    <>
      {result === undefined ? (
        loadError ? <LoadErrorNote onRetry={() => setTick((x) => x + 1)} /> : null
      ) : result === null ? (
        <EmptyStage icon={INBOX_ICON} title="아직 받은 데이터가 없어요" description="처리할 회원사를 선택하고 적재 확인을 마치면, 이 화면에 결과가 표시돼요." />
      ) : (
        <Body result={result} fileId={fileId} onFile={setFileId} onQuarantine={() => setQOpen(true)} />
      )}
      {qOpen && <QuarantineModal onClose={() => setQOpen(false)} />}
    </>
  );
}

/** SCR-007 DQ 검사 (관리자 · 조회자) */
export function DqCheckPage() {
  const provider = useDataProvider();
  const navigate = useNavigate();
  const [result, setResult] = useState<DqCheckResult | null | undefined>(undefined);
  const [fileId, setFileId] = useState<string>('all');
  const [qOpen, setQOpen] = useState(false);
  // 2026-11-19(목) [DQ 검사가 끝나는 대로 화면에 나타나게] 읽기 실패 안내 · 결과가 아직 없을 때 10초 간격 다시 읽기 추가
  const [loadError, setLoadError] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    provider.getDqCheck().then(
      (r) => {
        if (!alive) return;
        setResult(r);
        setLoadError(false);
      },
      () => alive && setLoadError(true),
    );
    return () => {
      alive = false;
    };
  }, [provider, tick]);

  const waiting = provider.kind === 'api' && result === null;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => setTick((x) => x + 1), 10000);
    return () => clearInterval(t);
  }, [waiting]);

  const actions = result ? (
    <button type="button" onClick={() => navigate(ROUTES.dqReview)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
      프로파일링 리뷰로 이동
    </button>
  ) : null;

  return (
    <StageFrame steps={stageSteps(result ? 3 : 2)} current={2} kicker="3단계 · 자동" chip={result ? '완료' : '실행 중'} title="DQ 검사 결과" actions={actions}>
      {result === undefined ? (
        loadError ? <LoadErrorNote onRetry={() => setTick((x) => x + 1)} /> : null
      ) : result === null ? (
        // 2026-11-18(수) [용어를 회원사로 통일하고 선택한 회원사 기준으로 안내]하려고 빈 화면 안내 문구 수정
        <EmptyStage icon={INBOX_ICON} title="아직 받은 데이터가 없어요" description="처리할 회원사를 선택하고 적재 확인을 마치면, 이 화면에 결과가 표시돼요." />
      ) : (
        <Body result={result} fileId={fileId} onFile={setFileId} onQuarantine={() => setQOpen(true)} />
      )}
      {qOpen && <QuarantineModal onClose={() => setQOpen(false)} />}
    </StageFrame>
  );
}

function Body({ result, fileId, onFile, onQuarantine }: { result: DqCheckResult; fileId: string; onFile: (id: string) => void; onQuarantine: () => void }) {
  const cur = fileId === 'all' ? { label: '전체', total: result.total, ok: result.ok, quarantined: result.quarantined } : result.files.find((f) => f.id === fileId) ?? { label: '전체', total: result.total, ok: result.ok, quarantined: result.quarantined };
  const p = pct(cur.ok, cur.total);
  const scope = fileId === 'all' ? `전체 파일 ${result.files.length}개` : cur.label;
  const cellMax = Math.max(1, ...result.matrix.flatMap((m) => m.counts));

  return (
    <>
      <section aria-label="품질 검사 결과" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '28px 32px 24px', marginBottom: 16 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '220px minmax(0, 1fr)', gap: 44, alignItems: 'center' }}>
          <Donut size={220} stroke={22} okPercent={p ?? 0}>
            <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
              <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>정상 비율</span>
              <span style={{ fontSize: p === null ? 22 : 46, fontWeight: 700, letterSpacing: -1.4, lineHeight: 1.1 }}>{p === null ? NONE : `${p}%`}</span>
              <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{n(cur.total)}건 중</span>
            </div>
          </Donut>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginBottom: 4 }}>{scope}</div>
            <h2 style={{ margin: 0, fontSize: 28, fontWeight: 700, letterSpacing: -0.4 }}>{p === null ? '규칙별 검사 결과를 먼저 보여줘요' : headline(p)}</h2>
            <p style={{ margin: '6px 0 22px', fontSize: 15, color: 'var(--f6E6E73)' }}>{p === null ? '정상 · 격리 건수는 아직 연결되지 않았어요.' : '격리된 데이터는 지우지 않고 보관해요. 처리는 회원사와 협의해서 정해요.'}</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', borderTop: '1px solid var(--fF0F0F2)' }}>
              <div style={{ padding: '16px 16px 0 0' }}>
                <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>검사 대상</div>
                <div style={{ fontSize: 30, fontWeight: 600, letterSpacing: -0.6 }}>{n(cur.total)}</div>
                <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{fileId === 'all' ? `파일 ${result.files.length}개` : '건'}</div>
              </div>
              <div style={{ padding: '16px 16px 0', borderLeft: '1px solid var(--fF0F0F2)' }}>
                <div style={{ fontSize: 13, color: 'var(--f6E6E73)', display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--f1D1D1F)' }} />정상</div>
                <div style={{ fontSize: 30, fontWeight: 600, letterSpacing: -0.6 }}>{num(cur.ok)}</div>
                <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>Silver 후보</div>
              </div>
              <div style={{ padding: '16px 0 0 16px', borderLeft: '1px solid var(--fF0F0F2)' }}>
                <div style={{ fontSize: 13, color: 'var(--f6E6E73)', display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--fAEAEB2)' }} />격리</div>
                <div style={{ fontSize: 30, fontWeight: 600, letterSpacing: -0.6 }}>{num(cur.quarantined)}</div>
                <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{p === null ? '' : `${Math.round((100 - p) * 10) / 10}% · 보관`}</div>
              </div>
            </div>
            <button type="button" onClick={onQuarantine} style={{ font: 'inherit', marginTop: 22, fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
              격리 데이터 보기
            </button>
          </div>
        </div>
        <div role="radiogroup" aria-label="파일별 결과 보기" style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 8, marginTop: 26, paddingTop: 20, borderTop: '1px solid var(--fF0F0F2)' }}>
          {[{ id: 'all', label: '전체', total: result.total, ok: result.ok, quarantined: result.quarantined }, ...result.files].map((f) => {
            const on = f.id === fileId;
            const fp = pct(f.ok, f.total);
            return (
              <button key={f.id} type="button" role="radio" aria-checked={on} onClick={() => onFile(f.id)} className="e-dqf" style={{ font: 'inherit', display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, padding: 10, borderRadius: 14, border: on ? '1.5px solid var(--f1D1D1F)' : '1px solid var(--fE5E5EA)', background: on ? 'var(--bF5F5F7)' : 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: 'pointer', textAlign: 'left' }}>
                <Donut size={44} stroke={6} okPercent={fp ?? 0} />
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.label}</span>
                  <span style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>{fp === null ? '—' : `${fp}%`}</span>
                  <span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)', whiteSpace: 'nowrap' }}>{f.quarantined === null ? `${n(f.total)}건 검사` : `격리 ${n(f.quarantined)}건`}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <div style={{ display: 'grid', gridTemplateColumns: '3fr 2fr', gap: 16 }}>
        <section style={card}>
          <h2 style={{ margin: '0 0 14px', fontSize: 17, fontWeight: 600 }}>파일별 결과</h2>
          {result.files.map((f) => (
            <div key={f.id} className="e-it" style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, marginBottom: 6 }}>
                <span style={{ fontWeight: 500 }}>{f.label}</span>
                <span style={{ color: 'var(--f6E6E73)' }}>{f.ok === null || f.quarantined === null ? `검사 ${n(f.total)}건` : `정상 ${n(f.ok)} · 격리 ${n(f.quarantined)}`}</span>
              </div>
              {f.ok !== null && (
                <div style={{ display: 'flex', height: 8, borderRadius: 4, overflow: 'hidden', background: 'var(--fEDEDF0)' }}>
                  <div className="e-bar" style={{ width: `${pct(f.ok, f.total) ?? 0}%`, background: 'var(--b1D1D1F)' }} />
                  <div style={{ flex: 1, background: 'repeating-linear-gradient(135deg,var(--bC7C7CC) 0 3px,var(--bEDEDF0) 3px 6px)' }} />
                </div>
              )}
            </div>
          ))}
        </section>
        <section style={card}>
          <h2 style={{ margin: '0 0 8px', fontSize: 17, fontWeight: 600 }}>격리 사유</h2>
          {result.reasons.map((v) => (
            <div key={v.id} className="e-it" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', minHeight: 50, borderBottom: '1px solid var(--fF0F0F2)' }}>
              <span>
                <span style={{ display: 'block', fontSize: 15 }}>{v.title}</span>
                <span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)' }}>{v.code}</span>
              </span>
              <span style={{ fontSize: 17, fontWeight: 500 }}>{n(v.count)}</span>
            </div>
          ))}
        </section>
      </div>

      <section style={{ ...card, marginTop: 16 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>파일 × 규칙 격리 분포</h2>
          <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>칸이 진할수록 격리 건수가 많아요</span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: 760 }}>
            <div style={{ display: 'grid', gridTemplateColumns: `150px repeat(${result.reasons.length}, minmax(0, 1fr)) 80px`, gap: 4, fontSize: 12, color: 'var(--f6E6E73)', marginBottom: 4 }}>
              <span />
              {result.reasons.map((v) => <span key={v.id} style={{ textAlign: 'center' }}>{v.title}</span>)}
              <span style={{ textAlign: 'right' }}>합계</span>
            </div>
            {result.matrix.map((m) => {
              const f = result.files.find((x) => x.id === m.fileId);
              return (
                <div key={m.fileId} className="e-it" style={{ display: 'grid', gridTemplateColumns: `150px repeat(${result.reasons.length}, minmax(0, 1fr)) 80px`, gap: 4, marginBottom: 4, alignItems: 'center' }}>
                  <span style={{ fontSize: 14, fontWeight: 500 }}>{f?.label ?? m.fileId}</span>
                  {m.counts.map((c, i) => {
                    const t = c / cellMax;
                    return (
                      <span key={i} style={{ height: 40, borderRadius: 6, boxSizing: 'border-box', background: c === 0 ? 'var(--bF5F5F7)' : `rgba(var(--ink-rgb), ${(0.12 + t * 0.78).toFixed(2)})`, color: c === 0 ? 'var(--f6E6E73)' : t > 0.45 ? 'var(--on-strong)' : 'var(--f1D1D1F)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 500 }}>
                        {c}
                      </span>
                    );
                  })}
                  <span style={{ textAlign: 'right', fontSize: 15, fontWeight: 500 }}>{n(m.counts.reduce((a, b) => a + b, 0))}</span>
                </div>
              );
            })}
          </div>
        </div>
        <span style={{ display: 'none', fontFamily: mono }} />
      </section>
    </>
  );
}
