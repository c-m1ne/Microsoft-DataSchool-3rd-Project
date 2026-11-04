// 2026-11-04(수) [화면설계서 SCR-003 구현]로 진행 현황 화면의 데이터 연결부 추가
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDataProvider } from '../../data/DataProviderContext';
import type { ProgressSnapshot } from '../../data/types';
import { ROUTES, STAGE_ROUTES } from '../../routes';
import { ProgressView } from './ProgressView';

/** SCR-003 진행 현황 */
export function ProgressPage() {
  const provider = useDataProvider();
  const navigate = useNavigate();
  const [snapshot, setSnapshot] = useState<ProgressSnapshot | null>(null);

  useEffect(() => {
    let alive = true;
    provider.getProgress().then((s) => alive && setSnapshot(s));
    return () => {
      alive = false;
    };
  }, [provider]);

  return (
    <ProgressView
      snapshot={snapshot}
      onOpenStage={(i) => navigate(STAGE_ROUTES[i])}
      onOpenHistory={() => navigate(ROUTES.history)}
    />
  );
}
