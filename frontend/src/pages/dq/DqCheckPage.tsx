// 2026-11-29(일) [프로파일링과 프로파일링 리뷰를 한 화면으로 합쳐서] 이동 문구를 프로파일링으로 수정
// 2026-11-28(토) [실버 테이블 적재 DQ 목업 반영]으로 결과 본문을 DqResultBoard로 교체하고 쓰지 않는 도넛 · 계산 함수 제거
// 2026-11-23(월) [프로파일링 리뷰에서 DQ 검사 결과 화면을 그대로 보여주려고] 결과 화면만 따로 쓸 수 있게 DqCheckView 추가
// 2026-11-22(일) [DQ 검사를 프로파일링 단계에 합쳐서] 프로파일링 단계의 자세히 보기 화면으로 단계 표시 · 제목 · 다음 버튼 수정
// 2026-11-04(수) [화면설계서 SCR-007 구현]으로 DQ 검사 화면(정상 비율 · 파일별 결과 · 격리 사유 · 분포) 추가
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EmptyStage, INBOX_ICON } from '../../components/EmptyStage';
import { LoadErrorNote } from '../../components/LoadErrorNote';
import { useDataProvider } from '../../data/DataProviderContext';
import type { DqCheckResult } from '../../data/types';
import { StageFrame } from '../../layout/StageFrame';
import { stageSteps } from '../../layout/stageSteps';
import { ROUTES } from '../../routes';
import { DqResultBoard } from './DqResultBoard';
import { QuarantineModal } from './QuarantineModal';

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
        <DqResultBoard result={result} fileId={fileId} onFile={setFileId} onQuarantine={() => setQOpen(true)} />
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
    <button type="button" onClick={() => navigate(ROUTES.profiling)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
      프로파일링으로 이동
    </button>
  ) : null;

  return (
    <StageFrame steps={stageSteps(result ? 3 : 2)} current={2} kicker="3단계 · 자동" chip={result ? '완료' : '진행 중'} title="DQ 검사 결과" actions={actions}>
      {result === undefined ? (
        loadError ? <LoadErrorNote onRetry={() => setTick((x) => x + 1)} /> : null
      ) : result === null ? (
        // 2026-11-18(수) [용어를 회원사로 통일하고 선택한 회원사 기준으로 안내]하려고 빈 화면 안내 문구 수정
        <EmptyStage icon={INBOX_ICON} title="아직 받은 데이터가 없어요" description="처리할 회원사를 선택하고 적재 확인을 마치면, 이 화면에 결과가 표시돼요." />
      ) : (
        <DqResultBoard result={result} fileId={fileId} onFile={setFileId} onQuarantine={() => setQOpen(true)} />
      )}
      {qOpen && <QuarantineModal onClose={() => setQOpen(false)} />}
    </StageFrame>
  );
}
