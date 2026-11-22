// 2026-11-22(일) [프로파일링 리뷰에서 승인한 파일의 실버 적재 진행을 따로 보여주려고] 실버 적재 화면(파일별 적재 상태 · 다시 시도 · AI 매핑 이동) 추가
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EmptyStage, INBOX_ICON } from '../../components/EmptyStage';
import { LoadErrorNote } from '../../components/LoadErrorNote';
import { useToast } from '../../components/Toast';
import { ViewerBanner } from '../../components/ViewerBanner';
import { useDataProvider } from '../../data/DataProviderContext';
import type { DqReviewFile, DqReviewResult, DqReviewStatus } from '../../data/types';
import { StageFrame } from '../../layout/StageFrame';
import { stageSteps } from '../../layout/stageSteps';
import { ROUTES } from '../../routes';
import { useSession } from '../../session/SessionContext';

const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
const n = (v: number) => v.toLocaleString('ko-KR');
const SHOWN: DqReviewStatus[] = ['승인됨', 'Silver 반영 중', 'Silver 반영 실패', 'Silver 반영 완료'];

const LABEL: Partial<Record<DqReviewStatus, string>> = {
  '승인됨': '적재 대기',
  'Silver 반영 중': '적재 중',
  'Silver 반영 실패': '실패',
  'Silver 반영 완료': '완료',
};

function chip(status: DqReviewStatus) {
  if (status === 'Silver 반영 완료') return { bg: 'var(--b1D1D1F)', fg: 'var(--fFFFFFF)' };
  if (status === 'Silver 반영 실패') return { bg: 'var(--b1D1D1F)', fg: 'var(--fFFFFFF)' };
  if (status === 'Silver 반영 중') return { bg: 'var(--bE8E8ED)', fg: 'var(--f1D1D1F)' };
  return { bg: 'var(--bF2F2F4)', fg: 'var(--f3A3A3C)' };
}

const primaryBtn = { font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer', whiteSpace: 'nowrap' } as const;

/** 실버 적재 (관리자 · 조회자) */
export function SilverLoadPage() {
  const provider = useDataProvider();
  const toast = useToast();
  const navigate = useNavigate();
  const { session } = useSession();
  const [result, setResult] = useState<DqReviewResult | null | undefined>(undefined);
  const [loadError, setLoadError] = useState(false);
  const [tick, setTick] = useState(0);
  const [retrying, setRetrying] = useState<string | null>(null);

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

  const all = result?.files ?? [];
  const files: DqReviewFile[] = all.filter((f) => SHOWN.includes(f.status));
  const loading = files.filter((f) => f.status === 'Silver 반영 중').length;
  const failed = files.filter((f) => f.status === 'Silver 반영 실패').length;
  const waiting = files.filter((f) => f.status === '승인됨').length;
  const loaded = files.filter((f) => f.status === 'Silver 반영 완료').length;
  const allDone = files.length > 0 && loaded === files.length;
  const polling = provider.kind === 'api' && loading > 0;
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(() => setTick((x) => x + 1), 10000);
    return () => clearInterval(t);
  }, [polling]);

  const viewer = session?.role === 'viewer';
  const canRetry = !viewer && !!provider.startSilverLoad;

  const retry = async (id: string) => {
    setRetrying(id);
    try {
      await provider.startSilverLoad?.([id]);
      toast.show('실버 테이블 적재를 다시 시작했어요');
      setTick((x) => x + 1);
    } catch (e) {
      toast.show((e as Error).message);
    }
    setRetrying(null);
  };

  const headline = allDone ? `파일 ${files.length}개를 실버에 적재했어요` : failed > 0 ? '실버 테이블 적재에 실패한 파일이 있어요' : loading > 0 ? '승인한 파일을 실버에 적재하고 있어요' : '실버 테이블 적재를 기다리고 있어요';
  const rejected = all.filter((f) => f.status === '반려').length;
  const chipText = allDone ? '완료' : loading > 0 ? '실행 중' : failed > 0 ? '오류' : '지금 할 일';

  const actions = files.length > 0 ? (
    <button type="button" disabled={!allDone} onClick={() => navigate(ROUTES.aiMapping)} title={allDone ? undefined : '실버 테이블 적재가 모두 끝나면 열려요'} style={{ ...primaryBtn, background: allDone ? 'var(--b1D1D1F)' : 'var(--bAEAEB2)', cursor: allDone ? 'pointer' : 'not-allowed', opacity: allDone ? 1 : 0.5 }}>
      AI 매핑으로 이동
    </button>
  ) : null;

  return (
    // 2026-11-23(월) [단계 막대가 5단계로 합쳐져서] 단계 번호를 데이터 준비 기준으로 수정
    <StageFrame steps={stageSteps(4)} current={4} kicker="자동" chip={files.length === 0 ? '대기 중' : chipText} title="실버 테이블 적재" actions={actions}>
      {result === undefined ? (
        loadError ? <LoadErrorNote onRetry={() => setTick((x) => x + 1)} /> : null
      ) : files.length === 0 ? (
        <EmptyStage
          icon={INBOX_ICON}
          title="아직 실버 테이블 적재를 시작하지 않았어요"
          description="프로파일링 리뷰에서 파일을 승인하고 실버 테이블 적재를 시작하면, 이 화면에서 진행 상황을 볼 수 있어요."
          actions={<button type="button" onClick={() => navigate(ROUTES.dqReview)} style={primaryBtn}>프로파일링 리뷰로 이동</button>}
        />
      ) : (
        <>
          {viewer && <ViewerBanner />}
          <section aria-label="실버 테이블 적재 요약" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '24px 28px', marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
              <span style={{ width: 56, height: 56, borderRadius: 28, background: allDone ? 'var(--b1D1D1F)' : 'var(--bF2F2F4)', color: allDone ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
                {allDone ? (
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                ) : failed > 0 && loading === 0 ? (
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 8v4 M12 16h.01" /><circle cx="12" cy="12" r="10" /></svg>
                ) : (
                  <svg className="e-spin" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10" opacity=".25" /><path d="M12 2a10 10 0 0 1 10 10" /></svg>
                )}
              </span>
              <div style={{ flex: '1 1 280px', minWidth: 0 }}>
                <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{allDone ? '실버 테이블 적재를 마쳤어요' : '자동으로 진행해요'}</div>
                <div style={{ fontSize: 26, fontWeight: 700, letterSpacing: -0.4, marginTop: 2 }}>{headline}</div>
                <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 2 }}>
                  {rejected > 0 ? `반려한 파일 ${rejected}개는 적재하지 않아요` : '격리한 데이터는 실버에 넣지 않아요'}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 28 }}>
                {[['적재 완료', `${loaded} / ${files.length}`], ['적재 중', String(loading)], ['실패', String(failed)]].map(([l, v]) => (
                  <div key={l}>
                    <div style={{ fontSize: 12.5, color: 'var(--f6E6E73)' }}>{l}</div>
                    <div style={{ fontSize: 22, fontWeight: 600, letterSpacing: -0.4 }}>{v}</div>
                  </div>
                ))}
              </div>
            </div>
            <div style={{ height: 6, borderRadius: 3, background: 'var(--bF2F2F4)', marginTop: 20, overflow: 'hidden' }}>
              <div style={{ height: '100%', width: `${Math.round((loaded / files.length) * 100)}%`, borderRadius: 3, background: 'var(--b1D1D1F)' }} />
            </div>
          </section>

          <section aria-label="파일별 적재" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '18px 24px 22px', marginBottom: 16 }}>
            <h2 style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 600 }}>승인한 파일</h2>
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
                      <span style={{ fontSize: 13, color: 'var(--f6E6E73)', whiteSpace: 'nowrap' }}>{f.ok === null ? '정상 건수 데이터 없음' : `정상 ${n(f.ok)}건`}</span>
                      <span style={{ fontSize: 12, fontWeight: 500, padding: '3px 8px', borderRadius: 6, background: c.bg, color: c.fg, whiteSpace: 'nowrap' }}>{LABEL[f.status]}</span>
                      {bad && (
                        <button type="button" disabled={!canRetry || retrying === f.id} onClick={() => void retry(f.id)} title={viewer ? '조회 권한으로는 할 수 없어요' : !provider.startSilverLoad ? '백엔드 연동 후 사용할 수 있어요' : undefined} style={{ font: 'inherit', fontSize: 13, fontWeight: 500, minHeight: 34, padding: '0 14px', borderRadius: 9, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: canRetry ? 'pointer' : 'not-allowed', opacity: canRetry && retrying !== f.id ? 1 : 0.5 }}>
                          {retrying === f.id ? '시작하는 중이에요' : '다시 시도'}
                        </button>
                      )}
                    </div>
                    {bad && <div role="alert" style={{ margin: '6px 4px 0', fontSize: 13, color: 'var(--f3A3A3C)' }}>실버 테이블 적재에 실패했어요. 다시 시도하면 이 파일만 이어서 적재해요.</div>}
                  </div>
                );
              })}
            </div>
            {waiting > 0 && <p style={{ margin: '14px 0 0', fontSize: 13, color: 'var(--f6E6E73)' }}>승인만 하고 아직 적재를 시작하지 않은 파일 {waiting}개는 프로파일링 리뷰에서 실버 테이블 적재를 시작할 수 있어요.</p>}
          </section>

          <div role="note" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', borderRadius: 12, background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', fontSize: 14, color: 'var(--f3A3A3C)' }}>
            AI 매핑은 실버 테이블 적재와 타겟 테이블 설계가 모두 끝나야 열려요
          </div>
        </>
      )}
    </StageFrame>
  );
}
