// 2026-11-26(목) [실버 테이블 적재와 타겟 모델 설계가 끝나기 전에는 AI 매핑을 잠그려고] AI 매핑 화면 앞에서 열림 조건을 확인하는 가드 추가
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { EmptyStage } from '../../components/EmptyStage';
import { StageFrame } from '../../layout/StageFrame';
import { stageSteps } from '../../layout/stageSteps';
import { useMappingGate } from '../../layout/useMappingGate';
import { ROUTES } from '../../routes';
import { useDataProvider } from '../../data/DataProviderContext';
import { useSession } from '../../session/SessionContext';

const LOCK_ICON = 'M5 11h14v10H5z M8 11V7a4 4 0 0 1 8 0v4';
const btn = { font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, cursor: 'pointer', whiteSpace: 'nowrap' } as const;

function Row({ done, label }: { done: boolean; label: string }) {
  return (
    <li style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, color: done ? 'var(--f6E6E73)' : 'var(--f1D1D1F)' }}>
      <span aria-hidden="true" style={{ width: 18, textAlign: 'center', fontWeight: 700, color: done ? 'var(--success)' : 'var(--f6E6E73)' }}>{done ? '✓' : '·'}</span>
      {label}
      <span style={{ color: 'var(--f6E6E73)' }}>{done ? '완료' : '아직이에요'}</span>
    </li>
  );
}

/** 실버 테이블 적재와 타겟 모델 설계가 모두 끝난 건만 AI 매핑 화면을 연다 */
export function MappingGuard({ children }: { children: ReactNode }) {
  const gate = useMappingGate(true);
  const provider = useDataProvider();
  const { session } = useSession();
  const navigate = useNavigate();
  // 상태를 읽지 못해 계속 기다리게 되지 않도록 4초가 지나면 잠금 안내를 보인다
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!gate.checking) return;
    const t = setTimeout(() => setWaited(true), 4000);
    return () => clearTimeout(t);
  }, [gate.checking]);

  // Operational mapping owns its server readiness checks in the same workspace.
  // Keep the original route lock for the legacy/read-only provider paths.
  if (session?.role === 'admin' && provider.operationalMappingReview && provider.targetConfirm) return <>{children}</>;
  if (!gate.locked) return <>{children}</>;
  if (gate.checking && !waited) return null;
  return (
    <StageFrame steps={stageSteps(5)} current={5} kicker="수동" chip="잠김" title="AI 매핑">
      <EmptyStage
        icon={LOCK_ICON}
        title="AI 매핑은 아직 열 수 없어요"
        description="실버 테이블 적재와 타겟 모델 설계가 모두 끝나면 열려요."
        actions={
          <>
            {!gate.silverDone && <button type="button" onClick={() => navigate(ROUTES.silverLoad)} style={{ ...btn, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)' }}>실버 테이블 적재로 이동하기</button>}
            {!gate.targetDone && <button type="button" onClick={() => navigate(ROUTES.aiTargetPreview)} style={{ ...btn, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>타겟 모델 설계로 이동하기</button>}
          </>
        }
      />
      <ul aria-label="열림 조건" style={{ listStyle: 'none', margin: '16px auto 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 8, width: 'fit-content' }}>
        <Row done={gate.silverDone} label="실버 테이블 적재" />
        <Row done={gate.targetDone} label="타겟 모델 설계" />
      </ul>
    </StageFrame>
  );
}
