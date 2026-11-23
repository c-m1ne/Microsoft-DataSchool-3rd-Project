// 2026-11-22(일) [진행 현황을 A안 레이아웃으로 바꾸면서] 타겟 설계 카드의 다음 단계 선택(onSetBronzeNext) 연결 제거
import { useDirectCsvSession } from '../ai/DirectCsvSession';
import { Link } from 'react-router-dom';
// 2026-11-04(수) [화면설계서 SCR-003 구현]로 진행 현황 화면의 데이터 연결부 추가
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDataProvider } from '../../data/DataProviderContext';
import type { BatchSummary, ProgressSnapshot } from '../../data/types';
import { BatchCancelledError, BatchInProgressError, NoUploadedFilesError } from '../../data/batchErrors';
import { ROUTES, STAGE_ROUTES } from '../../routes';
// 2026-11-18(수) [관리자가 처리할 회원사를 고르게] 회원사 선택 버튼 · 선택한 제출 종료 연결 추가
import { useBatchPicker } from '../../components/BatchPicker';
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
  // 2026-11-23(월) [브론즈 적재를 관리자가 시작하게 바뀌어서] 회원사를 고른 것만으로는 시작하지 않고 버튼 · 확인 창을 거쳐 시작하도록 추가
  const [confirmStart, setConfirmStart] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState('');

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

  const canStart = isAdmin && !!selected && !!provider.startIngest && !!summary && !summary.startedAt && !summary.submittedAt && !summary.finishedAt && !summary.rejectedAt;

  const startBronze = async () => {
    if (!selected || !provider.startIngest) return;
    setStarting(true);
    setStartError('');
    try {
      await provider.startIngest(selected.id);
      setConfirmStart(false);
      toast.show(`${selected.company} 건의 브론즈 적재를 시작했어요`);
      const next = await provider.getBatchSummary?.(selected.id);
      if (next) setSummary(next);
      setTick((x) => x + 1);
    } catch (err) {
      if (err instanceof BatchInProgressError || err instanceof BatchCancelledError || err instanceof NoUploadedFilesError) {
        setStartError(err.message);
      } else {
        let message = '브론즈 적재를 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요.';
        try {
          message = (JSON.parse((err as Error).message) as { message?: string }).message ?? message;
        } catch {
          /* 서버가 JSON이 아닌 본문을 준 경우 기본 문구를 쓴다 */
        }
        setStartError(message);
      }
    } finally {
      setStarting(false);
    }
  };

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
        onStartBronze={canStart ? () => { setStartError(''); setConfirmStart(true); } : undefined}
        lockedStages={picking ? [0] : undefined}
      />
      {/* 2026-11-22(일) [진행 현황의 타겟 설계 카드와 위쪽 메뉴로 갈 수 있어서] 왼쪽 아래 "AI Target 설계" 버튼 삭제 */}
      {isAdmin && provider.directSourceCsv && preview?.targetDraft && <nav className="maps-target-progress-link maps-target-operation" aria-label="최종 Target 검토 이동">
        <Link to={ROUTES.aiTargetFinal} className="maps-local-button">최종 Target 검토</Link>
      </nav>}
      {confirmStart && selected && (
        <Modal label="브론즈 적재 시작 확인" width={440} onClose={() => !starting && setConfirmStart(false)}>
          <div style={{ fontSize: 17, fontWeight: 600 }}>{selected.company} 건의 브론즈 적재를 시작할까요?</div>
          <p style={{ margin: '8px 0 0', fontSize: 14, lineHeight: 1.6, color: 'var(--f3A3A3C)' }}>
            업로드된 파일을 브론즈 테이블에 적재해요. 시작하면 멈출 수 없어요.
          </p>
          {startError && (
            <div role="alert" style={{ marginTop: 10, fontSize: 13, color: 'var(--danger)' }}>
              {startError}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
            <button type="button" disabled={starting} onClick={() => setConfirmStart(false)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>
              돌아가기
            </button>
            <button type="button" disabled={starting} onClick={() => void startBronze()} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: starting ? 'wait' : 'pointer' }}>
              {starting ? '시작하는 중이에요' : '적재 시작'}
            </button>
          </div>
        </Modal>
      )}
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
