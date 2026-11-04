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
