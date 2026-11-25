// 2026-11-24(화) [시스템 연동 회원사는 업로드 대신 파이프라인으로 가져와서] 연동 회원사 선택 · 연동 데이터 가져오기 시작 · 진행 상태 확인 추가
// 2026-11-22(일) [진행 현황을 A안 레이아웃으로 바꾸면서] 타겟 설계 카드의 다음 단계 선택(onSetBronzeNext) 연결 제거
import { useDirectCsvSession } from '../ai/DirectCsvSession';
import { Link } from 'react-router-dom';
// 2026-11-04(수) [화면설계서 SCR-003 구현]로 진행 현황 화면의 데이터 연결부 추가
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDataProvider } from '../../data/DataProviderContext';
import { BatchInProgressError } from '../../data/batchErrors';
import type { BatchSummary, DataDeleteState, ImportRun, ProgressSnapshot } from '../../data/types';
import { ROUTES, STAGE_ROUTES } from '../../routes';
// 2026-11-18(수) [관리자가 처리할 회원사를 고르게] 회원사 선택 버튼 · 선택한 제출 종료 연결 추가
import { useBatchPicker } from '../../components/BatchPicker';
import { useBronzeStart } from '../../components/BronzeStart';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { setSelectedBatch, useSelectedBatch } from '../../session/selectedBatch';
import { setSelectedLinked, useSelectedLinked } from '../../session/selectedLinked';
import { useSession } from '../../session/SessionContext';
import { ProgressView, type ImportStageInfo } from './ProgressView';

/** SCR-003 진행 현황 */
export function ProgressPage() {
  const provider = useDataProvider();
  const navigate = useNavigate();
  const toast = useToast();
  const { session } = useSession();
  const { preview } = useDirectCsvSession();
  const picker = useBatchPicker();
  const selected = useSelectedBatch();
  const linked = useSelectedLinked();
  const [snapshot, setSnapshot] = useState<ProgressSnapshot | null>(null);
  const [summary, setSummary] = useState<BatchSummary | null>(null);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState('');
  // 2026-11-25(수) [적재 후 프로파일링 전 종료 때 Bronze 데이터까지 지우려고] 종료 후 데이터 삭제 확인 · 진행 상태 추가
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleteState, setDeleteState] = useState<DataDeleteState | null>(null);
  const [importRun, setImportRun] = useState<ImportRun | null>(null);
  const [importKick, setImportKick] = useState(0);
  const [confirmImport, setConfirmImport] = useState(false);
  const [starting, setStarting] = useState(false);
  const [importError, setImportError] = useState('');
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

  useEffect(() => {
    setImportRun(null);
    if (!isAdmin || !selectedId || !provider.getImportRun) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const r = await provider.getImportRun!(selectedId);
        if (!alive) return;
        setImportRun(r);
        if (r.status === 'running' || r.status === 'unknown') timer = setTimeout(() => void poll(), 10000);
        else if (r.status === 'succeeded') setTick((x) => x + 1);
      } catch {
        if (alive) timer = setTimeout(() => void poll(), 15000);
      }
    };
    void poll();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [provider, isAdmin, selectedId, importKick]);

  const importTarget = isAdmin && provider.startLinkedImport ? (selected ? { companyId: selected.companyId, company: selected.company } : linked) : null;
  const importStatus = importRun?.status;
  const importStage: ImportStageInfo | undefined =
    !importTarget || !(linked || importStatus === 'running' || importStatus === 'unknown' || importStatus === 'failed')
      ? undefined
      : importStatus === 'running' || importStatus === 'unknown'
        ? { state: 'run', caption: '연동 데이터를 가져오고 있어요', todo: { title: `${importTarget.company} 연동 데이터를 가져오고 있어요`, description: '끝나면 파일이 등록되고 다음 단계로 이어갈 수 있어요' }, onStart: () => undefined }
        : importStatus === 'failed'
          ? { state: 'err', caption: importRun?.message ?? '연동 데이터를 가져오지 못했어요', todo: { title: '연동 데이터를 가져오지 못했어요', description: '데이터 등록 카드에서 다시 가져와요' }, onStart: () => { setImportError(''); setConfirmImport(true); } }
          : { state: 'now', caption: '연동 파이프라인으로 데이터를 가져와요', todo: { title: `${importTarget.company}은(는) 시스템 연동 회원사예요`, description: '데이터 등록 카드에서 연동 데이터를 가져와요' }, onStart: () => { setImportError(''); setConfirmImport(true); } };

  const startImport = async () => {
    if (!importTarget || !provider.startLinkedImport) return;
    setStarting(true);
    setImportError('');
    try {
      const r = await provider.startLinkedImport(importTarget.companyId);
      setSelectedLinked(null);
      setSelectedBatch({ id: r.id, runId: r.runId, companyId: importTarget.companyId, company: r.company || importTarget.company });
      setConfirmImport(false);
      setImportKick((x) => x + 1);
      setTick((x) => x + 1);
      toast.show(`${importTarget.company} 연동 데이터를 가져와요`);
    } catch (err) {
      if (err instanceof BatchInProgressError) {
        setSelectedLinked(null);
        setSelectedBatch({ id: err.batch.id, runId: err.batch.runId, companyId: importTarget.companyId, company: importTarget.company });
        setConfirmImport(false);
        toast.show('이미 처리 중인 건이 있어서 그 건을 열었어요');
      } else setImportError((err as Error).message);
    } finally {
      setStarting(false);
    }
  };

  // 2026-11-25(수) [프로파일링 전에는 종료 후 데이터 삭제를 쓰게 바뀌어서] 일반 종료는 프로파일링을 시작한 건에만 보이도록 수정
  const canFinish = isAdmin && !!selected && !!provider.finishBatch && !!summary?.reviewedAt && !summary.finishedAt && !!summary.profilingStarted;
  const canFinishDelete = isAdmin && !!selected && !!provider.finishAndDeleteBatch && !!summary?.startedAt && !summary.profilingStarted && !summary.finishedAt;

  const finishDelete = async () => {
    if (!selected || !provider.finishAndDeleteBatch) return;
    setDeleteBusy(true);
    setDeleteError('');
    try {
      setDeleteState(await provider.finishAndDeleteBatch(selected.id));
    } catch (err) {
      setDeleteError((err as Error).message);
    } finally {
      setDeleteBusy(false);
    }
  };

  useEffect(() => {
    if (deleteState?.state !== 'running' || !selectedId || !provider.getDataDeleteState) return;
    const timer = window.setTimeout(() => {
      provider.getDataDeleteState?.(selectedId).then(setDeleteState, () => undefined);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [deleteState, selectedId, provider]);

  const closeDelete = () => {
    if (deleteBusy) return;
    const done = !!deleteState;
    const name = selected?.company;
    setDeleteOpen(false);
    setDeleteState(null);
    setDeleteError('');
    if (done) {
      setSelectedBatch(null);
      if (name) toast.show(`${name} 건을 종료했어요`);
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
        selectedCompany={selected?.company ?? linked?.company ?? null}
        onFinish={canFinish ? () => setConfirmFinish(true) : undefined}
        onFinishDelete={canFinishDelete ? () => setDeleteOpen(true) : undefined}
        onStartBronze={bronze.canStart ? bronze.open : undefined}
        lockedStages={picking ? [0] : undefined}
        importStage={importStage}
      />
      {/* 2026-11-22(일) [진행 현황의 타겟 설계 카드와 위쪽 메뉴로 갈 수 있어서] 왼쪽 아래 "AI Target 설계" 버튼 삭제 */}
      {isAdmin && provider.directSourceCsv && preview?.targetDraft && <nav className="maps-target-progress-link maps-target-operation" aria-label="최종 Target 검토 이동">
        <Link to={ROUTES.aiTargetFinal} className="maps-local-button">최종 Target 검토</Link>
      </nav>}
      {bronze.modal}
      {confirmImport && importTarget && (
        <Modal label="연동 데이터 가져오기 확인" width={440} onClose={() => !starting && setConfirmImport(false)}>
          <div style={{ fontSize: 17, fontWeight: 600 }}>{importTarget.company} 연동 데이터를 가져올까요?</div>
          <p style={{ margin: '8px 0 0', fontSize: 14, lineHeight: 1.6, color: 'var(--f3A3A3C)' }}>
            연동 파이프라인을 실행해서 데이터를 저장소에 가져와요. 시작하면 멈출 수 없어요.
          </p>
          {importError && (
            <div role="alert" style={{ marginTop: 10, fontSize: 13, color: 'var(--danger)' }}>
              {importError}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
            <button type="button" disabled={starting} onClick={() => setConfirmImport(false)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>
              돌아가기
            </button>
            <button type="button" disabled={starting} onClick={() => void startImport()} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: starting ? 'wait' : 'pointer' }}>
              {starting ? '시작하는 중이에요' : '가져오기 시작'}
            </button>
          </div>
        </Modal>
      )}
      {deleteOpen && selected && (
        <Modal label="종료 후 데이터 삭제" width={460} onClose={closeDelete}>
          <div style={{ fontSize: 17, fontWeight: 600 }}>{deleteState ? deleteTitle(deleteState) : `${selected.company} 건을 종료하고 데이터를 지울까요?`}</div>
          <p style={{ margin: '8px 0 0', fontSize: 14, lineHeight: 1.6, color: 'var(--f3A3A3C)' }}>
            {deleteState ? deleteBody(deleteState) : '업로드한 파일과 적재된 Bronze 데이터를 지워요. 프로파일링을 시작하기 전까지만 할 수 있고, 되돌릴 수 없어요.'}
          </p>
          {deleteState?.mode === 'bronze' && deleteState.bronze.total > 0 && (
            <div style={{ marginTop: 10, fontSize: 13, color: 'var(--f6E6E73)' }}>
              Bronze {deleteState.bronze.succeeded} / {deleteState.bronze.total}개 삭제
            </div>
          )}
          {deleteState?.state === 'failed' && (
            <div style={{ marginTop: 10, fontSize: 13, color: 'var(--f6E6E73)' }}>창을 닫으면 이 화면에서는 다시 시도할 수 없어요.</div>
          )}
          {deleteError && (
            <div role="alert" style={{ marginTop: 10, fontSize: 13, color: 'var(--danger)' }}>
              {deleteError}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
            {!deleteState || deleteState.state === 'failed' ? (
              <>
                <button type="button" disabled={deleteBusy} onClick={closeDelete} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>
                  {deleteState ? '닫기' : '돌아가기'}
                </button>
                <button type="button" disabled={deleteBusy} onClick={() => void finishDelete()} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: 'var(--danger-solid)', color: '#FFFFFF', cursor: deleteBusy ? 'wait' : 'pointer' }}>
                  {deleteBusy ? '지우는 중이에요' : deleteState ? '다시 시도' : '종료 후 데이터 삭제'}
                </button>
              </>
            ) : (
              <button type="button" onClick={closeDelete} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
                {deleteState.state === 'running' ? '닫기' : '확인'}
              </button>
            )}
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

// 2026-11-25(수) [종료 후 데이터 삭제 결과를 사실대로 알리려고] 삭제 방식과 상태에 맞는 제목 · 안내 문구 추가
function deleteTitle(d: DataDeleteState) {
  if (d.landing === 'failed') return '업로드한 파일을 지우지 못했어요';
  if (d.state === 'running') return '데이터를 지우는 중이에요';
  if (d.state === 'failed') return '일부 데이터를 지우지 못했어요';
  return d.mode === 'bronze' ? '데이터를 모두 지웠어요' : '업로드한 파일만 지웠어요';
}

function deleteBody(d: DataDeleteState) {
  if (d.landing === 'failed') return '잠시 뒤 다시 시도해 주세요. 업로드한 파일을 지운 뒤에 Bronze 데이터를 지워요.';
  if (d.mode === 'landing_only_load_failed') return '적재가 실패한 건이라 Bronze 데이터는 지우지 않았어요. 남은 Bronze 데이터는 데이터 팀에 정리를 요청해 주세요.';
  if (d.mode === 'landing_only_not_configured') return 'Bronze 삭제 설정이 없어 Bronze 데이터는 지우지 않았어요. 데이터 팀에 설정을 확인해 주세요.';
  if (d.state === 'running') return '창을 닫아도 삭제는 계속돼요. 다만 끝난 결과는 이 화면에서 다시 볼 수 없어요.';
  if (d.state === 'failed') return '실패한 파일만 다시 지울 수 있어요.';
  return '업로드한 파일과 Bronze 데이터를 모두 지웠어요.';
}
