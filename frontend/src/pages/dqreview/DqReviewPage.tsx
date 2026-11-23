// 2026-11-23(월) [버튼 하나로 프로파일링 리뷰와 DQ 검사 결과 화면을 오가려고] 탭을 지우고 DQ 검사 결과 화면 전환 추가
// 2026-11-23(월) [리뷰는 결과를 확인하는 화면으로 두려고] 승인 · 반려 · 되돌리기 · 실버 테이블 적재 시작을 실버 테이블 적재 화면으로 옮기고 프로파일링 결과 탭 추가
// 2026-11-22(일) [프로파일링과 DQ 검사를 한 단계로 합치고 실버 적재를 나눠서] 화면 이름을 프로파일링 리뷰로 바꾸고 실버 적재 시작 후 실버 적재 단계로 이동하도록 수정
// 2026-11-04(수) [화면설계서 SCR-008 구현]으로 DQ 리뷰 화면(파일 카드 · 탭 · 결정 버튼) 추가
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EmptyStage, INBOX_ICON } from '../../components/EmptyStage';
import { LoadErrorNote } from '../../components/LoadErrorNote';
import { ViewerBanner } from '../../components/ViewerBanner';
import { useDataProvider } from '../../data/DataProviderContext';
import type { DqReviewFile, DqReviewResult, ProfilingResult } from '../../data/types';
import { ProfileColumns } from '../profiling/ProfileColumns';
import { DqCheckView } from '../dq/DqCheckPage';
import { StageFrame } from '../../layout/StageFrame';
import { stageSteps } from '../../layout/stageSteps';
import { ROUTES } from '../../routes';
import { useSession } from '../../session/SessionContext';

const n = (v: number) => v.toLocaleString('ko-KR');
// 2026-11-19(목) [격리 방식을 2026-11-20 회의에서 정해서 정상 · 격리 건수가 아직 없어] 값이 null이면 "데이터 없음"으로 보여주도록 수정
const num = (v: number | null) => (v === null ? <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--f6E6E73)' }}>데이터 없음</span> : n(v));

/** SCR-008 DQ 리뷰 (관리자 결정 · 조회자 보기) */
export function DqReviewPage() {
  const provider = useDataProvider();
  const navigate = useNavigate();
  const { session } = useSession();
  const [result, setResult] = useState<DqReviewResult | null | undefined>(undefined);
  const [profiling, setProfiling] = useState<ProfilingResult | null>(null);
  const [fileId, setFileId] = useState<string | null>(null);
  const [view, setView] = useState<'review' | 'dq'>('review');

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
    provider.getProfiling().then((r) => alive && setProfiling(r), () => undefined);
    return () => {
      alive = false;
    };
  }, [provider, tick]);

  const waitingMore = provider.kind === 'api' && (result === null || !!result?.waitingText);
  useEffect(() => {
    if (!waitingMore) return;
    const t = setInterval(() => setTick((x) => x + 1), 10000);
    return () => clearInterval(t);
  }, [waitingMore]);

  const viewer = session?.role === 'viewer';
  const files = result?.files ?? [];
  const file: DqReviewFile | undefined = files.find((f) => f.id === fileId) ?? files[0];
  // 2026-11-20(금) [프로파일링 · DQ 검사가 덜 끝났는데도 리뷰 화면이 열려서] 끝난 파일이 하나도 없으면 리뷰 화면 대신 대기 안내를 보이도록 추가
  const notReady = files.length > 0 && files.every((f) => f.status === '검사 중');

  // 2026-11-23(월) [승인 · 반영은 실버 테이블 적재에서 하려고] 제목줄에는 실버 테이블 적재로 이동하는 버튼만 두도록 수정
  const btn = { font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, cursor: 'pointer', whiteSpace: 'nowrap' } as const;
  const actions = file && !notReady ? (
    <>
      <button type="button" onClick={() => setView(view === 'review' ? 'dq' : 'review')} style={{ ...btn, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)' }}>
        {view === 'review' ? 'DQ 검사 결과 보기' : '프로파일링 리뷰 보기'}
      </button>
      <button type="button" onClick={() => navigate(ROUTES.silverLoad)} style={{ ...btn, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>
        실버 테이블 적재로 이동하기
      </button>
    </>
  ) : null;

  return (
    // 2026-11-23(월) [단계 막대가 5단계로 합쳐져서] 단계 번호를 데이터 준비 기준으로 수정
    // 2026-11-23(월) [회원사를 고르지 않았는데 완료로 보여서] 파일이 없으면 대기 중으로 보이도록 수정
    <StageFrame steps={stageSteps(3)} current={3} kicker="확인" chip={!file || notReady ? '대기 중' : '완료'} title="프로파일링 리뷰" actions={actions}>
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
          {result.waitingText && (
            <div role="note" style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--bF5F5F7)', borderRadius: 12, padding: '12px 16px', marginBottom: 16, fontSize: 14, color: 'var(--f3A3A3C)' }}>
              <span style={{ flex: 1 }}>{result.waitingText}</span>
            </div>
          )}
          {view === 'dq' ? <DqCheckView /> : (<>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 12, marginBottom: 20 }}>
            {files.map((b) => {
              const on = b.id === file?.id;
              return (
                <button key={b.id} type="button" className="e-it" onClick={() => setFileId(b.id)} aria-pressed={on} style={{ font: 'inherit', textAlign: 'left', border: on ? '1.5px solid var(--f1D1D1F)' : '1px solid var(--fE5E5EA)', borderRadius: 16, background: 'var(--bFFFFFF)', padding: '18px 20px', cursor: 'pointer', color: 'var(--f1D1D1F)' }}>
                  <span style={{ display: 'block', fontSize: 16, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{b.label}</span>
                  <span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)', marginTop: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{b.fileName}</span>
                  <span style={{ display: 'flex', gap: 20, marginTop: 14 }}>
                    <span><span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)' }}>정상</span><span style={{ fontSize: 20, fontWeight: 500 }}>{num(b.ok)}</span></span>
                    <span><span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)' }}>격리</span><span style={{ fontSize: 20, fontWeight: 500 }}>{num(b.quarantined)}</span></span>
                  </span>
                </button>
              );
            })}
          </div>

          {file && (profiling ? <ProfileColumns result={profiling} label={file.label} /> : (
            <section style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '28px 24px', fontSize: 14, color: 'var(--f6E6E73)' }}>데이터 없음 · 프로파일링 결과를 아직 받지 못했어요</section>
          ))}
          </>)}
        </>
      )}
    </StageFrame>
  );
}
