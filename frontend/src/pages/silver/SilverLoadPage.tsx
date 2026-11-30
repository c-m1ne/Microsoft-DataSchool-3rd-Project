// 2026-11-30(월) [정상 건수 데이터 없음 문구를 빼 달라는 추가 요청]으로 정상 건수가 없으면 요약 칸과 파일별 문구를 숨기도록 수정
// 2026-11-29(일) [프로파일링과 프로파일링 리뷰를 한 화면으로 합쳐서] 이동 문구를 프로파일링으로 수정
// 2026-11-27(금) [DQ 검사 결과를 버튼으로 오가지 않고 실버 테이블 적재 화면에서 바로 보게 해 달라는 요청]으로 DQ 검사 결과 보기 전환 버튼을 없애고 결과를 파일별 반영 아래에 함께 표시
// 2026-11-26(목) [DQ 검사 결과를 승인 · 반영하는 화면에서 보려고] 프로파일링 리뷰에 있던 DQ 검사 결과 화면과 전환 버튼 추가
// 2026-11-23(월) [승인과 반영을 실버 테이블 적재에서 하려고] 승인 · 반려 · 되돌리기 · 반영하기 확인 창을 이 화면으로 옮기고 반영이 끝나면 브론즈처럼 반영 완료 요약을 보이도록 수정
// 2026-11-22(일) [프로파일링 리뷰에서 승인한 파일의 실버 적재 진행을 따로 보여주려고] 실버 적재 화면(파일별 적재 상태 · 다시 시도 · AI 매핑 이동) 추가
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DangerNotice } from '../../components/DangerNotice';
import { EmptyStage, INBOX_ICON } from '../../components/EmptyStage';
import { LoadErrorNote } from '../../components/LoadErrorNote';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { ViewerBanner } from '../../components/ViewerBanner';
import { DqCheckView } from '../dq/DqCheckPage';
import { useDataProvider } from '../../data/DataProviderContext';
import type { DqReviewFile, DqReviewResult, DqReviewStatus } from '../../data/types';
import { StageFrame } from '../../layout/StageFrame';
import { MAPPING_LOCK_HINT, useMappingGate } from '../../layout/useMappingGate';
import { stageSteps } from '../../layout/stageSteps';
import { ROUTES } from '../../routes';
import { useSession } from '../../session/SessionContext';

const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
const n = (v: number) => v.toLocaleString('ko-KR');

const LABEL: Partial<Record<DqReviewStatus, string>> = {
  '승인 대기': '승인 대기',
  '승인됨': '승인됨',
  '반려': '반려',
  'Silver 반영 중': '반영 중',
  'Silver 반영 실패': '반영 실패',
  'Silver 반영 완료': '반영 완료',
};

function chip(status: DqReviewStatus) {
  if (status === 'Silver 반영 완료' || status === 'Silver 반영 실패') return { bg: 'var(--b1D1D1F)', fg: 'var(--fFFFFFF)' };
  if (status === '승인됨' || status === 'Silver 반영 중') return { bg: 'var(--bE8E8ED)', fg: 'var(--f1D1D1F)' };
  return { bg: 'var(--bF2F2F4)', fg: 'var(--f3A3A3C)' };
}

const primaryBtn = { font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer', whiteSpace: 'nowrap' } as const;
const softBtn = { ...primaryBtn, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)' } as const;
const rowBtn = { font: 'inherit', fontSize: 13, fontWeight: 500, minHeight: 34, padding: '0 14px', borderRadius: 9, border: 0, whiteSpace: 'nowrap' } as const;

/** 실버 테이블 적재: 승인 · 반영하기 (관리자), 보기 (조회자) */
export function SilverLoadPage() {
  const provider = useDataProvider();
  const toast = useToast();
  const navigate = useNavigate();
  const { session } = useSession();
  const [result, setResult] = useState<DqReviewResult | null | undefined>(undefined);
  const [loadError, setLoadError] = useState(false);
  const [tick, setTick] = useState(0);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const gate = useMappingGate();

  const load = () => provider.getDqReview().then(setResult);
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

  const files: DqReviewFile[] = (result?.files ?? []).filter((f) => f.status !== '검사 중' && f.status !== '검사 실패');
  const by = (s: DqReviewStatus) => files.filter((f) => f.status === s);
  const pending = by('승인 대기');
  const loading = by('Silver 반영 중').length;
  const failed = by('Silver 반영 실패').length;
  const loaded = by('Silver 반영 완료');
  const rejected = by('반려').length;
  const loadable = files.filter((f) => f.status === '승인됨' || f.status === 'Silver 반영 실패');
  const allDone = loaded.length > 0 && files.every((f) => f.status === 'Silver 반영 완료' || f.status === '반려');
  const okSum = loaded.every((f) => f.ok !== null) ? loaded.reduce((a, f) => a + (f.ok ?? 0), 0) : null;
  const polling = provider.kind === 'api' && loading > 0;
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(() => setTick((x) => x + 1), 10000);
    return () => clearInterval(t);
  }, [polling]);

  const viewer = session?.role === 'viewer';
  const canDecide = !viewer && !!provider.decideDqReview;
  const canRetry = !viewer && !!provider.startSilverLoad;

  const guarded = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      toast.show((e as Error).message);
      await load().catch(() => undefined);
    }
  };
  const undo = (ids: string[]) =>
    guarded(async () => {
      await provider.undoDqReview?.(ids);
      await load();
      toast.show('결정을 되돌렸어요');
    });
  const decide = (ids: string[], decision: 'silver' | 'reject', message: string) =>
    guarded(async () => {
      await provider.decideDqReview?.(ids, decision);
      await load();
      toast.show(message, provider.undoDqReview ? () => void undo(ids) : undefined);
    });
  const startLoad = async (ids: string[], retry = false) => {
    setStarting(true);
    await guarded(async () => {
      await provider.startSilverLoad?.(ids);
      setConfirming(false);
      await load();
      setTick((x) => x + 1);
      toast.show(retry ? '실버 테이블 적재를 다시 시작했어요' : `${ids.length}개 파일을 실버 테이블에 반영하기 시작했어요`);
    });
    setStarting(false);
    setRetrying(null);
  };

  const headline = allDone ? '실버 테이블에 반영됐어요' : failed > 0 && loading === 0 ? '실버 테이블 반영에 실패한 파일이 있어요' : loading > 0 ? '승인한 파일을 실버 테이블에 반영하고 있어요' : pending.length > 0 ? '결과를 확인하고 파일을 승인해 주세요' : '승인한 파일을 실버 테이블에 반영해 주세요';
  const chipText = allDone ? '완료' : loading > 0 ? '진행 중' : failed > 0 ? '오류' : '지금 할 일';

  const dis = (on: boolean) => ({ cursor: on ? 'pointer' : 'not-allowed', opacity: on ? 1 : 0.5 });
  const tip = viewer ? '조회 권한으로는 할 수 없어요' : !provider.decideDqReview ? '백엔드 연동 후 사용할 수 있어요' : undefined;
  const canLoad = canDecide && !!provider.startSilverLoad && loadable.length > 0 && loading === 0;
  const actions = files.length > 0 ? (
    allDone ? (
      <button type="button" disabled={gate.locked} title={gate.locked ? MAPPING_LOCK_HINT : undefined} onClick={() => navigate(ROUTES.aiMapping)} style={{ ...primaryBtn, ...dis(!gate.locked) }}>AI 매핑으로 이동하기</button>
    ) : (
      <>
        <button type="button" disabled={!canDecide || pending.length === 0} title={tip} onClick={() => void decide(pending.map((f) => f.id), 'silver', `${pending.length}개 파일을 승인했어요`)} style={{ ...softBtn, ...dis(canDecide && pending.length > 0) }}>모두 승인하기</button>
        <button type="button" disabled={!canLoad} title={tip} onClick={() => setConfirming(true)} style={{ ...primaryBtn, background: canLoad ? 'var(--b1D1D1F)' : 'var(--bAEAEB2)', ...dis(canLoad) }}>
          {loadable.length > 0 ? `실버 테이블에 반영하기 · ${loadable.length}` : '실버 테이블에 반영하기'}
        </button>
      </>
    )
  ) : null;

  return (
    // 2026-11-23(월) [단계 막대가 5단계로 합쳐져서] 단계 번호를 데이터 준비 기준으로 수정
    <StageFrame steps={stageSteps(4)} current={4} kicker="수동" chip={files.length === 0 ? '대기 중' : chipText} title="실버 테이블 적재" actions={actions}>
      {result === undefined ? (
        loadError ? <LoadErrorNote onRetry={() => setTick((x) => x + 1)} /> : null
      ) : files.length === 0 ? (
        <EmptyStage
          icon={INBOX_ICON}
          title="아직 승인할 파일이 없어요"
          description="프로파일링에서 결과를 확인하면, 이 화면에서 파일을 승인하고 실버 테이블에 반영할 수 있어요."
          actions={<button type="button" onClick={() => navigate(ROUTES.profiling)} style={primaryBtn}>프로파일링으로 이동하기</button>}
        />
      ) : (
        <>
          {viewer && <ViewerBanner />}
          {confirming && (
            // 2026-11-28(토) [실버 반영 팝업을 위로 올리고 되돌릴 수 없다는 안내를 줄바꿈해 빨간 주의로 보여 달라는 요청]으로 팝업 위치와 문구 수정
            <Modal label="실버 테이블 반영 확인" width={420} raised onClose={() => !starting && setConfirming(false)}>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>실버 테이블에 반영할까요?</h2>
              <p style={{ margin: '10px 0 0', fontSize: 15, lineHeight: 1.5, color: 'var(--f3A3A3C)' }}>
                승인한 파일 {loadable.length}개를 실버 테이블에 반영해요.
              </p>
              <DangerNotice title="시작하면 되돌릴 수 없어요" />
              <ul style={{ margin: '12px 0 0', padding: '0 0 0 18px', fontSize: 14, color: 'var(--f3A3A3C)' }}>
                {loadable.map((f) => <li key={f.id}>{f.label}</li>)}
              </ul>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 22 }}>
                <button type="button" disabled={starting} onClick={() => setConfirming(false)} style={{ ...softBtn, cursor: 'pointer' }}>취소</button>
                <button type="button" disabled={starting} onClick={() => void startLoad(loadable.map((f) => f.id))} style={{ ...primaryBtn, cursor: starting ? 'wait' : 'pointer', opacity: starting ? 0.6 : 1 }}>{starting ? '시작하는 중이에요' : '반영하기'}</button>
              </div>
            </Modal>
          )}
          <section aria-label="실버 테이블 적재 요약" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '24px 28px', marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
              {/* 2026-11-26(목) [체크 배경을 동그라미로 해 달라는 요청]으로 모서리 수정 */}
              <span style={{ width: 56, height: 56, borderRadius: '50%', background: allDone ? 'var(--b1D1D1F)' : 'var(--bF2F2F4)', color: allDone ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
                {allDone ? (
                  <svg className="e-draw" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                ) : failed > 0 && loading === 0 ? (
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 8v4 M12 16h.01" /><circle cx="12" cy="12" r="10" /></svg>
                ) : loading > 0 ? (
                  <svg className="e-spin" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10" opacity=".25" /><path d="M12 2a10 10 0 0 1 10 10" /></svg>
                ) : (
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                )}
              </span>
              <div style={{ flex: '1 1 280px', minWidth: 0 }}>
                <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{allDone ? '반영 완료' : '관리자가 확인해요'}</div>
                <div style={{ fontSize: 26, fontWeight: 700, letterSpacing: -0.4, marginTop: 2 }}>{headline}</div>
                <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 2 }}>
                  {allDone ? `파일 ${loaded.length}개를 실버 테이블에 반영했어요${rejected > 0 ? ` · 반려한 파일 ${rejected}개는 넣지 않았어요` : ''}` : rejected > 0 ? `반려한 파일 ${rejected}개는 반영하지 않아요` : '격리한 데이터는 실버 테이블에 넣지 않아요'}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 28 }}>
                {(allDone
                  ? [['반영한 파일', `${loaded.length}개`], ...(okSum === null ? [] : [['정상 건수', `${n(okSum)}건`]]), ['반려', `${rejected}개`]]
                  : [['반영 완료', `${loaded.length} / ${files.length - rejected}`], ['반영 중', String(loading)], ['실패', String(failed)]]
                ).map(([l, v]) => (
                  <div key={l}>
                    <div style={{ fontSize: 12.5, color: 'var(--f6E6E73)' }}>{l}</div>
                    <div style={{ fontSize: 22, fontWeight: 600, letterSpacing: -0.4 }}>{v}</div>
                  </div>
                ))}
              </div>
            </div>
            {!allDone && files.length - rejected > 0 && (
              <div style={{ height: 6, borderRadius: 3, background: 'var(--bF2F2F4)', marginTop: 20, overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${Math.round((loaded.length / (files.length - rejected)) * 100)}%`, borderRadius: 3, background: 'var(--b1D1D1F)' }} />
              </div>
            )}
          </section>

          <section aria-label="파일별 반영" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '18px 24px 22px', marginBottom: 16 }}>
            <h2 style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 600 }}>{allDone ? '반영한 파일' : '파일'}</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {files.map((f) => {
                const c = chip(f.status);
                const bad = f.status === 'Silver 반영 실패';
                return (
                  <div key={f.id}>
                    <div className="e-it" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 16px', borderRadius: 14, border: bad ? '1.5px solid var(--f1D1D1F)' : '1px solid var(--fE5E5EA)' }}>
                      <span style={{ minWidth: 0, flex: 1 }}>
                        <b style={{ display: 'block', fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{f.label}</b>
                        <span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)', fontFamily: mono, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{f.fileName}</span>
                      </span>
                      {f.ok !== null && <span style={{ fontSize: 13, color: 'var(--f6E6E73)', whiteSpace: 'nowrap' }}>{`정상 ${n(f.ok)}건`}</span>}
                      <span style={{ fontSize: 12, fontWeight: 500, padding: '3px 8px', borderRadius: 6, background: c.bg, color: c.fg, whiteSpace: 'nowrap' }}>{LABEL[f.status]}</span>
                      {f.status === '승인 대기' && (
                        <>
                          <button type="button" disabled={!canDecide} title={tip} onClick={() => void decide([f.id], 'reject', `${f.label}을 반려했어요`)} style={{ ...rowBtn, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', ...dis(canDecide) }}>반려</button>
                          <button type="button" disabled={!canDecide} title={tip} onClick={() => void decide([f.id], 'silver', `${f.label}을 승인했어요`)} style={{ ...rowBtn, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', ...dis(canDecide) }}>승인하기</button>
                        </>
                      )}
                      {(f.status === '승인됨' || f.status === '반려') && (
                        <button type="button" disabled={!canDecide || !provider.undoDqReview} title={tip} onClick={() => void undo([f.id])} style={{ ...rowBtn, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', ...dis(canDecide && !!provider.undoDqReview) }}>되돌리기</button>
                      )}
                      {bad && (
                        <button type="button" disabled={!canRetry || retrying === f.id} onClick={() => { setRetrying(f.id); void startLoad([f.id], true); }} title={viewer ? '조회 권한으로는 할 수 없어요' : !provider.startSilverLoad ? '백엔드 연동 후 사용할 수 있어요' : undefined} style={{ ...rowBtn, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', ...dis(canRetry && retrying !== f.id) }}>
                          {retrying === f.id ? '시작하는 중이에요' : '다시 시도'}
                        </button>
                      )}
                    </div>
                    {bad && <div role="alert" style={{ margin: '6px 4px 0', fontSize: 13, color: 'var(--f3A3A3C)' }}>실버 테이블 반영에 실패했어요. 다시 시도하면 이 파일만 이어서 반영해요.</div>}
                  </div>
                );
              })}
            </div>
          </section>

          <section aria-label="DQ 검사 결과" style={{ marginBottom: 16 }}>
            <h2 style={{ margin: '0 0 14px', fontSize: 20, fontWeight: 600 }}>DQ 검사 결과</h2>
            <DqCheckView />
          </section>

          {(!allDone || gate.locked) && (
            <div role="note" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', borderRadius: 12, background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', fontSize: 14, color: 'var(--f3A3A3C)' }}>
              AI 매핑은 실버 테이블 반영과 타겟 테이블 설계가 모두 끝나야 열려요
            </div>
          )}
        </>
      )}
    </StageFrame>
  );
}
