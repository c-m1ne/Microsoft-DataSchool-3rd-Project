// 2026-11-22(일) [진행 현황을 A안 레이아웃으로 바꾸면서] 타겟 설계 카드의 다음 단계 선택(onSetBronzeNext) 연결 제거
import { useDirectCsvSession } from '../ai/DirectCsvSession';
import { Link } from 'react-router-dom';
// 2026-11-04(수) [화면설계서 SCR-003 구현]로 진행 현황 화면의 데이터 연결부 추가
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDataProvider } from '../../data/DataProviderContext';
import type { BatchSummary, ProgressSnapshot } from '../../data/types';
import { ROUTES, STAGE_ROUTES } from '../../routes';
// 2026-11-18(수) [관리자가 처리할 회원사를 고르게] 회원사 선택 버튼 · 선택한 제출 종료 연결 추가
import { useBatchPicker } from '../../components/BatchPicker';
import { useBronzeStart } from '../../components/BronzeStart';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { setSelectedBatch, useSelectedBatch } from '../../session/selectedBatch';
import { useSession } from '../../session/SessionContext';
import { ProgressView } from './ProgressView';

/** SCR-003 진행 현황 */
export function ProgressPage() {
  const provider = useDataProvider();
  const navigate = useNavigate();
  const toast = useToast();
  const { session } = useSession();
  const { preview } = useDirectCsvSession();
  const picker = useBatchPicker();
  const selected = useSelectedBatch();
  const [snapshot, setSnapshot] = useState<ProgressSnapshot | null>(null);
  const [summary, setSummary] = useState<BatchSummary | null>(null);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState('');
  const picking = !!session && session.role !== 'requester';
  const isAdmin = session?.role === 'admin';
  const selectedId = selected?.id;

  // 2026-11-19(목) [자동 단계가 도는 동안 단계 상태가 저절로 바뀌도록] 실행 중인 단계가 있으면 10초마다 다시 읽도록 수정
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    provider.getProgress().then(
      (s) => alive && setSnapshot(s),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [provider, tick]);

  // 2026-11-23(월) [브론즈 적재를 관리자가 시작하게 바뀌어서] 회원사를 고른 것만으로는 시작하지 않고 버튼 · 확인 창을 거쳐 시작하도록 추가
  const bronze = useBronzeStart({ onStarted: () => setTick((x) => x + 1) });

  const live = !!snapshot?.stages.some((st) => st.state === 'run');
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setTick((x) => x + 1), 10000);
    return () => clearInterval(t);
  }, [live]);

  useEffect(() => {
    setSummary(null);
    if (!isAdmin || !selectedId || !provider.getBatchSummary) return;
    let alive = true;
    provider
      .getBatchSummary(selectedId)
      .then((s) => alive && setSummary(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [provider, isAdmin, selectedId]);

  const canFinish = isAdmin && !!selected && !!provider.finishBatch && !!summary?.reviewedAt && !summary.finishedAt;

  const finish = async () => {
    if (!selected || !provider.finishBatch) return;
    setFinishing(true);
    setFinishError('');
    try {
      await provider.finishBatch(selected.id);
      setConfirmFinish(false);
      setSelectedBatch(null);
      toast.show(`${selected.company} 건을 종료했어요`);
    } catch (err) {
      setFinishError((err as Error).message);
    } finally {
      setFinishing(false);
    }
  };

  return (
    <>
      <ProgressView
        snapshot={snapshot}
        branch={isAdmin && provider.directSourceCsv ? {
          columns: preview?.targetDraft?.columns.length ?? 0,
          confirmed: false,
          onOpen: () => navigate(ROUTES.aiTargetPreview),
        } : undefined}
        onOpenStage={(i) => navigate(STAGE_ROUTES[i])}
        onOpenHistory={() => navigate(ROUTES.history)}
        onPickMember={picking ? picker.open : undefined}
        selectedCompany={selected?.company ?? null}
        onFinish={canFinish ? () => setConfirmFinish(true) : undefined}
        onStartBronze={bronze.canStart ? bronze.open : undefined}
        lockedStages={picking ? [0] : undefined}
      />
      {/* 2026-11-22(일) [진행 현황의 타겟 설계 카드와 위쪽 메뉴로 갈 수 있어서] 왼쪽 아래 "AI Target 설계" 버튼 삭제 */}
      {isAdmin && provider.directSourceCsv && preview?.targetDraft && <nav className="maps-target-progress-link maps-target-operation" aria-label="최종 Target 검토 이동">
        <Link to={ROUTES.aiTargetFinal} className="maps-local-button">최종 Target 검토</Link>
      </nav>}
      {bronze.modal}
      {confirmFinish && selected && (
        <Modal label="제출 종료 확인" width={440} onClose={() => !finishing && setConfirmFinish(false)}>
          <div style={{ fontSize: 17, fontWeight: 600 }}>{selected.company} 건을 종료할까요?</div>
          <p style={{ margin: '8px 0 0', fontSize: 14, lineHeight: 1.6, color: 'var(--f3A3A3C)' }}>
            종료하면 처리 중 목록에서 빠지고, 해당 회원사가 새로 업로드할 수 있어요. 되돌릴 수 없어요.
          </p>
          {finishError && (
            <div role="alert" style={{ marginTop: 10, fontSize: 13, color: 'var(--danger)' }}>
              {finishError}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
            <button type="button" disabled={finishing} onClick={() => setConfirmFinish(false)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>
              돌아가기
            </button>
            <button type="button" disabled={finishing} onClick={() => void finish()} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: finishing ? 'wait' : 'pointer' }}>
              {finishing ? '종료하는 중이에요' : '종료'}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
