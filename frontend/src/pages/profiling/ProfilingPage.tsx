// 2026-11-29(일) [프로파일링과 프로파일링 리뷰를 한 화면으로 합쳐 달라는 요청]으로 끝나면 완료 안내 대신 프로파일링 결과(리뷰 보드)를 바로 보이고 실버 테이블 적재로 이동하기 버튼을 옮기도록 수정
// 2026-11-23(월) [적재 확인 뒤 프로파일링을 이 화면의 시작 버튼으로 시작하게 바뀌어서] 시작 전에는 프로파일링 시작하기 버튼과 안내를 보이도록 수정
// 2026-11-23(월) [결과는 프로파일링 리뷰에서 보여주려고] 끝나면 완료 안내와 프로파일링 리뷰로 이동하기 버튼만 남기고 DQ 요약 · 파일 카드 · 컬럼 표를 지움
// 2026-11-22(일) [프로파일링과 DQ 검사를 한 단계로 합쳐서] 끝나면 DQ 검사 요약을 보이고 다음 버튼을 프로파일링 리뷰로 수정
// 2026-11-04(수) [화면설계서 SCR-006 구현]로 프로파일링 화면(분야 판별 · 컬럼 표) 추가
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EmptyStage, INBOX_ICON } from '../../components/EmptyStage';
import { LoadErrorNote } from '../../components/LoadErrorNote';
import { ProcessingView } from '../../components/ProcessingView';
import { useToast } from '../../components/Toast';
import { ViewerBanner } from '../../components/ViewerBanner';
import { useDataProvider } from '../../data/DataProviderContext';
import type { BatchSummary, DqReviewResult, ProfilingResult } from '../../data/types';
import { StageFrame } from '../../layout/StageFrame';
import { PiiColumns } from './ProfileColumns';
import { ProfileReviewBoard } from './ProfileReviewBoard';
import { stageSteps } from '../../layout/stageSteps';
import { ROUTES } from '../../routes';
import { useSelectedBatch } from '../../session/selectedBatch';
import { useSession } from '../../session/SessionContext';

/** SCR-006 프로파일링 (관리자 · 조회자) */
export function ProfilingPage() {
  const provider = useDataProvider();
  const navigate = useNavigate();
  const [result, setResult] = useState<ProfilingResult | null | undefined>(undefined);
  const [review, setReview] = useState<DqReviewResult | null>(null);
  const [fileId, setFileId] = useState<string | null>(null);
  // 2026-11-19(목) [프로파일링 · DQ가 도는 동안 화면이 저절로 갱신되게] 읽기 실패 안내 · 다시 읽기 · 진행 중 5초 간격 갱신 · 실패 재시도 추가
  const [loadError, setLoadError] = useState(false);
  const [tick, setTick] = useState(0);
  const toast = useToast();
  const { session } = useSession();
  const selected = useSelectedBatch();
  const [summary, setSummary] = useState<BatchSummary | null>(null);
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    setSummary(null);
    if (!selected?.id || !provider.getBatchSummary) return;
    let alive = true;
    provider
      .getBatchSummary(selected.id)
      .then((x) => alive && setSummary(x))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [provider, selected?.id, tick]);
  useEffect(() => {
    let alive = true;
    provider.getProfiling().then(
      (r) => {
        if (!alive) return;
        setResult(r);
        setLoadError(false);
      },
      () => alive && setLoadError(true),
    );
    provider.getDqReview().then((r) => alive && setReview(r), () => undefined);
    return () => {
      alive = false;
    };
  }, [provider, tick]);

  // 시작은 눌렀지만 결과가 아직 읽히지 않는 동안에도 5초마다 다시 읽는다
  const waitingStart = result === null && summary?.profilingStarted === true;
  const waitingMore = provider.kind === 'api' && !!result && !result.processing && !!review?.waitingText;
  const polling = (!!result?.processing && !result.processing.failedText) || waitingStart || waitingMore;
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(() => setTick((x) => x + 1), waitingMore ? 10000 : 5000);
    return () => clearInterval(t);
  }, [polling]);

  const onRetry =
    session?.role !== 'viewer' && provider.retryProfiling
      ? async () => {
          try {
            await provider.retryProfiling?.();
            toast.show('프로파일링 · DQ 검사를 다시 시작했어요');
            setTick((x) => x + 1);
          } catch (e) {
            toast.show((e as Error).message);
          }
        }
      : undefined;

  const running = !!result?.processing;
  const viewer = session?.role === 'viewer';
  const reviewFiles = review?.files ?? [];
  const reviewFile = reviewFiles.find((f) => f.id === fileId) ?? reviewFiles[0];
  const reviewing = !!result && !running;
  const canStart = session?.role === 'admin' && !!provider.startProfiling && !!summary?.reviewedAt && summary.profilingStarted === false && !summary.finishedAt && !summary.rejectedAt;
  const start = async () => {
    if (starting) return;
    setStarting(true);
    try {
      await provider.startProfiling?.();
      toast.show('프로파일링을 시작했어요');
      setTick((x) => x + 1);
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      setStarting(false);
    }
  };
  const startButton = (
    <button type="button" disabled={starting} onClick={() => void start()} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 22px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: starting ? 'not-allowed' : 'pointer', opacity: starting ? 0.5 : 1, whiteSpace: 'nowrap' }}>
      {starting ? '시작하는 중…' : '프로파일링 시작하기'}
    </button>
  );

  return (
    // 2026-11-19(목) [목업처럼 다음 단계 버튼이 제목줄 오른쪽에 있어야 찾기 쉬워서] 표 아래에 있던 DQ 검사로 이동 버튼을 제목줄로 옮기도록 수정
    <StageFrame
      steps={stageSteps(reviewing ? 4 : 2)}
      current={2}
      // 2026-11-23(월) [단계 막대가 5단계로 합쳐져 3단계가 데이터 준비가 돼서] 단계 번호를 빼고 자동 · 수동만 표시하도록 수정
      kicker="자동"
      // 2026-11-23(월) [회원사를 고르지 않았는데 완료로 보여서] 결과가 없으면 대기 중으로 보이도록 수정
      // 2026-11-29(일) [검사 중인데 칩이 대기 중으로 남는다는 지적]으로 실행 중과 시작 직후(결과 대기)에는 진행 중으로 수정
      chip={running || waitingStart ? '진행 중' : result ? '완료' : canStart ? '지금 할 일' : '대기 중'}
      title="프로파일링"
      // 2026-11-23(월) [목업처럼 실행 중에도 제목줄 오른쪽에 상태를 보이려고] 프로파일링 실행 중 상태 버튼 추가
      actions={
        canStart && !result ? startButton : result && running && !result.processing?.failedText ? (
          <button type="button" disabled style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', opacity: 0.5, cursor: 'not-allowed', display: 'flex', alignItems: 'center', gap: 8 }}>
            <span aria-hidden="true" className="e-spin" style={{ width: 14, height: 14, borderRadius: '50%', boxSizing: 'border-box', border: '2px solid var(--fFFFFFF)', borderTopColor: 'transparent' }} />
            프로파일링 진행 중
          </button>
        ) : reviewing && reviewFile ? (
          <button type="button" onClick={() => navigate(ROUTES.silverLoad)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
            실버 테이블 적재로 이동하기
          </button>
        ) : null
      }
    >
      {result === undefined ? (
        loadError ? <LoadErrorNote onRetry={() => setTick((x) => x + 1)} /> : null
      ) : result === null ? (
        // 2026-11-18(수) [용어를 회원사로 통일하고 선택한 회원사 기준으로 안내]하려고 빈 화면 안내 문구 수정
        canStart ? (
          <EmptyStage icon={INBOX_ICON} title="프로파일링을 시작할 수 있어요" description="적재를 확인했어요. 시작하면 프로파일링과 DQ 검사를 자동으로 진행해요." actions={startButton} />
        ) : waitingStart ? (
          <EmptyStage icon={INBOX_ICON} title="프로파일링을 시작했어요" description="잠시 뒤 진행 상황이 표시돼요." />
        ) : (
          <EmptyStage icon={INBOX_ICON} title="아직 받은 데이터가 없어요" description="처리할 회원사를 선택하고 적재 확인을 마친 뒤 프로파일링을 시작하면, 이 화면에 결과가 표시돼요." />
        )
      ) : result.processing ? (
        <ProcessingView info={result.processing} onRetry={onRetry} />
      ) : (
        <>
          {viewer && <ViewerBanner />}
          {review?.waitingText && (
            <div role="note" style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--bF5F5F7)', borderRadius: 12, padding: '12px 16px', marginBottom: 16, fontSize: 14, color: 'var(--f3A3A3C)' }}>
              <span style={{ flex: 1 }}>{review.waitingText}</span>
            </div>
          )}
          <ProfileReviewBoard files={result.files} fileLabel={reviewFile?.label} onFile={(label) => setFileId(reviewFiles.find((f) => f.label === label)?.id ?? null)} />
          <div style={{ marginTop: 16 }}><PiiColumns result={result} /></div>
        </>
      )}
    </StageFrame>
  );
}
