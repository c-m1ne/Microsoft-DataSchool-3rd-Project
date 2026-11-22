// 2026-11-22(일) [프로파일링과 DQ 검사를 한 단계로 합치고 실버 적재를 나눠서] 화면 이름을 프로파일링 리뷰로 바꾸고 실버 적재 시작 후 실버 적재 단계로 이동하도록 수정
// 2026-11-04(수) [화면설계서 SCR-008 구현]으로 DQ 리뷰 화면(파일 카드 · 탭 · 결정 버튼) 추가
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EmptyStage, INBOX_ICON } from '../../components/EmptyStage';
import { LoadErrorNote } from '../../components/LoadErrorNote';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { ViewerBanner } from '../../components/ViewerBanner';
import { useDataProvider } from '../../data/DataProviderContext';
import type { DqReviewFile, DqReviewResult, DqReviewStatus } from '../../data/types';
import { StageFrame } from '../../layout/StageFrame';
import { stageSteps } from '../../layout/stageSteps';
import { ROUTES } from '../../routes';
import { useSession } from '../../session/SessionContext';

const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
const TABS = ['요약', '규칙 결과', '격리 데이터'] as const;
const n = (v: number) => v.toLocaleString('ko-KR');
// 2026-11-19(목) [격리 방식을 2026-11-20 회의에서 정해서 정상 · 격리 건수가 아직 없어] 값이 null이면 "데이터 없음"으로 보여주도록 수정
const num = (v: number | null) => (v === null ? <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--f6E6E73)' }}>데이터 없음</span> : n(v));

// 2026-11-22(일) [실버 적재를 단계로 나눠서] 칩에 보이는 상태 이름을 실버 적재로 바꾸는 표시 이름 추가
const statusLabel = (s: DqReviewStatus) => (s === 'Silver 반영 중' ? '실버 테이블 적재 중' : s === 'Silver 반영 실패' ? '실버 테이블 적재 실패' : s === 'Silver 반영 완료' ? '실버 테이블 적재 완료' : s);

// 2026-11-20(금) [승인과 Silver 반영을 나눠서] 승인됨은 옅은 테두리 칩, 반영 완료만 진한 칩으로 구분하도록 수정
function chip(status: DqReviewStatus) {
  if (status === 'Silver 반영 완료' || status === '반려') return { bg: 'var(--b1D1D1F)', fg: 'var(--fFFFFFF)' };
  if (status === '승인됨' || status === 'Silver 반영 중') return { bg: 'var(--bE8E8ED)', fg: 'var(--f1D1D1F)' };
  return { bg: 'var(--bF2F2F4)', fg: 'var(--f3A3A3C)' };
}

// 2026-11-20(금) [승인한 파일만 Silver에 반영하려고] 파일 상태별 안내 문구 추가
const statusNote: Partial<Record<DqReviewStatus, string>> = {
  '승인됨': '승인했어요. 실버 테이블 적재 시작 버튼을 누를 때까지는 되돌릴 수 있어요.',
  'Silver 반영 중': '실버에 적재하고 있어요. 진행 상황은 실버 테이블 적재 단계에서 볼 수 있어요.',
  'Silver 반영 실패': '실버 테이블 적재에 실패했어요. 실버 테이블 적재 단계에서 다시 시도할 수 있어요.',
  'Silver 반영 완료': '실버에 적재했어요.',
};

/** SCR-008 DQ 리뷰 (관리자 결정 · 조회자 보기) */
export function DqReviewPage() {
  const provider = useDataProvider();
  const toast = useToast();
  const navigate = useNavigate();
  const { session } = useSession();
  const [result, setResult] = useState<DqReviewResult | null | undefined>(undefined);
  const [fileId, setFileId] = useState<string | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>('요약');

  const load = () => provider.getDqReview().then(setResult);
  // 2026-11-19(목) [DQ 검사가 끝나는 대로 리뷰할 수 있게] 읽기 실패 안내 · 결과가 없거나 검사 중인 파일이 있으면 10초 간격 다시 읽기 추가
  const [loadError, setLoadError] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    provider.getDqReview().then(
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

  const loading = (result?.files ?? []).some((f) => f.status === 'Silver 반영 중');
  const waitingMore = provider.kind === 'api' && (result === null || !!result?.waitingText || loading);
  useEffect(() => {
    if (!waitingMore) return;
    const t = setInterval(() => setTick((x) => x + 1), 10000);
    return () => clearInterval(t);
  }, [waitingMore]);

  const viewer = session?.role === 'viewer';
  const canDecide = !viewer && !!provider.decideDqReview;
  const files = result?.files ?? [];
  const file: DqReviewFile | undefined = files.find((f) => f.id === fileId) ?? files[0];
  const pending = files.filter((f) => f.status === '승인 대기');
  // 2026-11-20(금) [프로파일링 · DQ 검사가 덜 끝났는데도 리뷰 화면이 열려서] 끝난 파일이 하나도 없으면 리뷰 화면 대신 대기 안내를 보이도록 추가
  const notReady = files.length > 0 && files.every((f) => f.status === '검사 중');

  // 2026-11-20(금) [승인과 Silver 반영을 나눠서] 승인 · 반려는 되돌릴 수 있게 기록만 하고, Silver 반영은 확인 창을 거쳐 따로 시작하도록 수정
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const loadable = files.filter((f) => f.status === '승인됨' || f.status === 'Silver 반영 실패');

  const guarded = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      toast.show((err as Error).message);
      await load().catch(() => undefined);
    }
  };

  const decide = (ids: string[], decision: 'silver' | 'reject', message: string) =>
    guarded(async () => {
      if (viewer) {
        toast.show('조회 권한으로는 할 수 없어요');
        return;
      }
      await provider.decideDqReview?.(ids, decision);
      await load();
      toast.show(message, provider.undoDqReview ? () => void undo(ids) : undefined);
    });

  const undo = (ids: string[]) =>
    guarded(async () => {
      await provider.undoDqReview?.(ids);
      await load();
      toast.show('결정을 되돌렸어요');
    });

  const startLoad = async () => {
    const ids = loadable.map((f) => f.id);
    setStarting(true);
    await guarded(async () => {
      await provider.startSilverLoad?.(ids);
      setConfirming(false);
      await load();
      setTick((x) => x + 1);
      toast.show(`${ids.length}개 파일의 실버 테이블 적재를 시작했어요`);
      navigate(ROUTES.silverLoad);
    });
    setStarting(false);
  };

  const btn = (label: string, primary: boolean, enabled: boolean, onClick: () => void) => (
    <button type="button" disabled={!enabled && !viewer} onClick={onClick} title={viewer ? '조회 권한으로는 할 수 없어요' : !provider.decideDqReview ? '백엔드 연동 후 사용할 수 있어요' : undefined}
      style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: primary ? (canDecide && enabled ? 'var(--b1D1D1F)' : 'var(--bAEAEB2)') : 'var(--bE8E8ED)', color: primary ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', cursor: canDecide && enabled ? 'pointer' : 'not-allowed', opacity: viewer || !canDecide || !enabled ? 0.5 : 1, whiteSpace: 'nowrap' }}>
      {label}
    </button>
  );

  // 2026-11-22(일) [실버 적재를 단계로 나눠서] 적재를 시작했거나 끝난 파일이 있으면 실버 적재 단계로 이동하는 버튼을 보이도록 추가
  const inSilver = files.some((f) => f.status === 'Silver 반영 중' || f.status === 'Silver 반영 실패' || f.status === 'Silver 반영 완료');
  const canStart = canDecide && !!provider.startSilverLoad && loadable.length > 0;
  const undoable = file && (file.status === '승인됨' || file.status === '반려');
  const actions = file && !notReady ? (
    <>
      {btn('모두 승인', false, canDecide && pending.length > 0, () => void decide(pending.map((f) => f.id), 'silver', `${pending.length}개 파일을 승인했어요`))}
      {undoable
        ? btn('되돌리기', false, canDecide && !!provider.undoDqReview, () => void undo([file.id]))
        : btn('반려', false, canDecide && file.status === '승인 대기', () => void decide([file.id], 'reject', `${file.label} 리뷰를 반려했어요`))}
      {btn('승인', false, canDecide && file.status === '승인 대기', () => void decide([file.id], 'silver', `${file.label} 리뷰를 승인했어요`))}
      {inSilver && loadable.length === 0
        ? btn('실버 테이블 적재 보기', true, true, () => navigate(ROUTES.silverLoad))
        : btn(loadable.length > 0 ? `실버 테이블 적재 시작 · ${loadable.length}` : '실버 테이블 적재 시작', true, canStart, () => setConfirming(true))}
    </>
  ) : null;

  return (
    // 2026-11-23(월) [단계 막대가 5단계로 합쳐져서] 단계 번호를 데이터 준비 기준으로 수정
    <StageFrame steps={stageSteps(3)} current={3} kicker="수동" chip={notReady ? '대기 중' : pending.length || loadable.length || !result ? '지금 할 일' : '완료'} title="프로파일링 리뷰" actions={actions}>
      {result === undefined ? (
        loadError ? <LoadErrorNote onRetry={() => setTick((x) => x + 1)} /> : null
      ) : result === null ? (
        // 2026-11-18(수) [용어를 회원사로 통일하고 선택한 회원사 기준으로 안내]하려고 빈 화면 안내 문구 수정
        <EmptyStage icon={INBOX_ICON} title="아직 받은 데이터가 없어요" description="처리할 회원사를 선택하고 적재 확인을 마치면, 이 화면에 결과가 표시돼요." />
      ) : notReady ? (
        <EmptyStage
          icon={INBOX_ICON}
          title="아직 검사 중이에요"
          description="프로파일링과 DQ 검사가 끝난 파일부터 리뷰할 수 있어요. 끝나면 이 화면에 저절로 나타나요."
          actions={
            <button type="button" onClick={() => navigate(ROUTES.profiling)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
              진행 상황 보기
            </button>
          }
        />
      ) : (
        <>
          {viewer && <ViewerBanner />}
          {confirming && (
            <Modal label="실버 테이블 적재 확인" width={420} onClose={() => !starting && setConfirming(false)}>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>실버 테이블 적재를 시작할까요?</h2>
              <p style={{ margin: '10px 0 0', fontSize: 15, lineHeight: 1.5, color: 'var(--f3A3A3C)' }}>
                승인한 파일 {loadable.length}개를 실버 테이블에 적재해요. 시작하면 되돌릴 수 없어요.
              </p>
              <ul style={{ margin: '12px 0 0', padding: '0 0 0 18px', fontSize: 14, color: 'var(--f3A3A3C)' }}>
                {loadable.map((f) => <li key={f.id}>{f.label}</li>)}
              </ul>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 22 }}>
                <button type="button" disabled={starting} onClick={() => setConfirming(false)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>취소</button>
                <button type="button" disabled={starting} onClick={() => void startLoad()} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: starting ? 'wait' : 'pointer', opacity: starting ? 0.6 : 1 }}>{starting ? '시작하는 중이에요' : '적재 시작'}</button>
              </div>
            </Modal>
          )}
          {result.waitingText && (
            <div role="note" style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--bF5F5F7)', borderRadius: 12, padding: '12px 16px', marginBottom: 16, fontSize: 14, color: 'var(--f3A3A3C)' }}>
              <span style={{ flex: 1 }}>{result.waitingText}</span>
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 12, marginBottom: 20 }}>
            {files.map((b) => {
              const c = chip(b.status);
              const on = b.id === file?.id;
              return (
                <button key={b.id} type="button" className="e-it" onClick={() => setFileId(b.id)} aria-pressed={on} style={{ font: 'inherit', textAlign: 'left', border: on ? '1.5px solid var(--f1D1D1F)' : '1px solid var(--fE5E5EA)', borderRadius: 16, background: 'var(--bFFFFFF)', padding: '18px 20px', cursor: 'pointer', color: 'var(--f1D1D1F)' }}>
                  <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 16, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{b.label}</span>
                    <span style={{ fontSize: 12, fontWeight: 500, padding: '3px 8px', borderRadius: 6, background: c.bg, color: c.fg }}>{statusLabel(b.status)}</span>
                  </span>
                  <span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)', marginTop: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{b.fileName}</span>
                  <span style={{ display: 'flex', gap: 20, marginTop: 14 }}>
                    <span><span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)' }}>정상</span><span style={{ fontSize: 20, fontWeight: 500 }}>{num(b.ok)}</span></span>
                    <span><span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)' }}>격리</span><span style={{ fontSize: 20, fontWeight: 500 }}>{num(b.quarantined)}</span></span>
                  </span>
                </button>
              );
            })}
          </div>

          {file && statusNote[file.status] && (
            <div role="note" style={{ background: 'var(--bF5F5F7)', borderRadius: 12, padding: '12px 16px', marginBottom: 14, fontSize: 14, color: 'var(--f3A3A3C)' }}>{statusNote[file.status]}</div>
          )}
          {file && (
            <>
              <div role="tablist" style={{ display: 'inline-flex', background: 'var(--bE8E8ED)', borderRadius: 9, padding: 2, marginBottom: 14 }}>
                {TABS.map((t) => (
                  <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} style={{ font: 'inherit', fontSize: 14, border: 0, borderRadius: 7, minHeight: 32, padding: '0 18px', cursor: 'pointer', background: tab === t ? 'var(--bFFFFFF)' : 'transparent', boxShadow: tab === t ? '0 1px 2px rgba(0,0,0,.12)' : 'none', color: 'var(--f1D1D1F)', fontWeight: tab === t ? 600 : 400 }}>
                    {t}
                  </button>
                ))}
              </div>

              {tab === '요약' && (
                <section style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '4px 24px' }}>
                  {file.summary.map((d) => (
                    <div key={d.key} className="e-it" style={{ display: 'flex', justifyContent: 'space-between', gap: 20, alignItems: 'center', minHeight: 54, borderBottom: '1px solid var(--fF0F0F2)' }}>
                      <span style={{ fontSize: 15, color: 'var(--f3A3A3C)' }}>{d.key}</span>
                      <span style={{ fontSize: 15, fontWeight: 500, textAlign: 'right' }}>{d.value}</span>
                    </div>
                  ))}
                </section>
              )}

              {tab === '규칙 결과' && (
                <section style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '18px 24px' }}>
                  {file.ruleBars.length === 0 && <div style={{ padding: '20px 0', fontSize: 14, color: 'var(--f6E6E73)' }}>데이터 없음</div>}
                  {file.ruleBars.map((r) => {
                    const max = Math.max(1, ...file.ruleBars.map((x) => x.count));
                    return (
                      <div key={r.title} className="e-it" style={{ display: 'grid', gridTemplateColumns: '180px minmax(0, 1fr) 60px', gap: 16, alignItems: 'center', minHeight: 48 }}>
                        <span style={{ fontSize: 15 }}>{r.title}</span>
                        <span style={{ height: 10, background: 'var(--bEDEDF0)', borderRadius: 5, overflow: 'hidden' }}>
                          <span className="e-bar" style={{ display: 'block', height: '100%', width: `${(r.count / max) * 100}%`, background: 'var(--b1D1D1F)' }} />
                        </span>
                        <span style={{ textAlign: 'right', fontSize: 15, fontWeight: 500 }}>{n(r.count)}</span>
                      </div>
                    );
                  })}
                  <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginTop: 6 }}>{file.quarantined === null ? '규칙별 해당 건수 · 많은 순' : `격리 ${n(file.quarantined)}건 · 많은 순`}</div>
                </section>
              )}

              {tab === '격리 데이터' && file.quarantineRows.length === 0 && (
                <section style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '28px 24px', fontSize: 14, color: 'var(--f6E6E73)' }}>
                  데이터 없음 · 격리 데이터는 아직 연결되지 않았어요
                </section>
              )}
              {tab === '격리 데이터' && file.quarantineRows.length > 0 && (
                <section style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '8px 24px 16px' }}>
                  <div style={{ overflowX: 'auto' }}>
                    <div style={{ minWidth: 760 }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '130px repeat(3, minmax(0, 1fr)) 200px', gap: 8, minHeight: 44, alignItems: 'center', borderBottom: '1px solid var(--fE5E5EA)', fontSize: 12, color: 'var(--f6E6E73)' }}>
                        {[...file.quarantineColumns, '사유'].map((h) => <span key={h} style={{ fontFamily: mono }}>{h}</span>)}
                      </div>
                      {file.quarantineRows.map((r, i) => (
                        <div key={i} className="e-it" style={{ display: 'grid', gridTemplateColumns: '130px repeat(3, minmax(0, 1fr)) 200px', gap: 8, minHeight: 52, alignItems: 'center', borderBottom: '1px solid var(--fF0F0F2)' }}>
                          {r.cells.map((x, j) => (
                            <span key={j} style={{ fontSize: 14, fontWeight: x.bad ? 600 : 400, padding: '6px 10px', borderRadius: 8, background: x.bad ? 'var(--b1D1D1F)' : 'transparent', color: x.bad ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', justifySelf: 'start' }}>{x.value || '빈 칸'}</span>
                          ))}
                          <span style={{ fontSize: 14, color: 'var(--f3A3A3C)' }}>{r.reason}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 13, color: 'var(--f6E6E73)' }}>
                    <span style={{ width: 12, height: 12, borderRadius: 3, background: 'var(--b1D1D1F)' }} />문제가 된 값
                  </div>
                </section>
              )}
            </>
          )}
        </>
      )}
    </StageFrame>
  );
}
