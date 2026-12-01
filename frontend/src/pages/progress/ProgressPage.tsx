// 2026-12-01(화) [회원사를 고르기 전에는 전체 회원사 진행 현황을 보여 달라는 요청]으로 선택한 회원사가 없을 때 전체 현황 표시 추가
// 2026-11-26(목) [실버 테이블 적재와 타겟 모델 설계 전에는 AI 매핑을 잠그려고] AI 매핑 잠금과 타겟 설계 완료 표시 연결 추가
// 2026-11-24(화) [시스템 연동 회원사는 업로드 대신 파이프라인으로 가져와서] 연동 회원사 선택 · 연동 데이터 가져오기 시작 · 진행 상태 확인 추가
// 2026-11-22(일) [진행 현황을 A안 레이아웃으로 바꾸면서] 타겟 설계 카드의 다음 단계 선택(onSetBronzeNext) 연결 제거
import { useDirectCsvSession } from '../ai/DirectCsvSession';
import { Link } from 'react-router-dom';
// 2026-11-04(수) [화면설계서 SCR-003 구현]로 진행 현황 화면의 데이터 연결부 추가
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDataProvider } from '../../data/DataProviderContext';
import { BatchInProgressError } from '../../data/batchErrors';
import type { BatchSummary, ImportRun, ProgressSnapshot } from '../../data/types';
import { ROUTES, STAGE_ROUTES } from '../../routes';
// 2026-11-18(수) [관리자가 처리할 회원사를 고르게] 회원사 선택 버튼 · 선택한 제출 종료 연결 추가
import { useBatchPicker } from '../../components/BatchPicker';
import { useBronzeStart } from '../../components/BronzeStart';
import { DataDeleteDialog } from '../../components/DataDeleteDialog';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { MAPPING_LOCK_HINT, useMappingGate } from '../../layout/useMappingGate';
import { setSelectedBatch, useSelectedBatch } from '../../session/selectedBatch';
import { setSelectedLinked, useSelectedLinked } from '../../session/selectedLinked';
import { useSession } from '../../session/SessionContext';
import { OverviewFlow } from './OverviewFlow';
import { ProgressView, type ImportStageInfo } from './ProgressView';

/** SCR-003 진행 현황 */
export function ProgressPage() {
  const provider = useDataProvider();
  const navigate = useNavigate();
  const toast = useToast();
  const { session } = useSession();
  const { preview } = useDirectCsvSession();
  const picker = useBatchPicker();
  const gate = useMappingGate();
  const selected = useSelectedBatch();
  const linked = useSelectedLinked();
  const [snapshot, setSnapshot] = useState<ProgressSnapshot | null>(null);
  const [summary, setSummary] = useState<BatchSummary | null>(null);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState('');
  // 2026-11-25(수) [적재 후 프로파일링 전 종료 때 Bronze 데이터까지 지우려고] 종료 후 데이터 삭제 창 열림 추가
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [importRun, setImportRun] = useState<ImportRun | null>(null);
  const [importKick, setImportKick] = useState(0);
  const [confirmImport, setConfirmImport] = useState(false);
  const [starting, setStarting] = useState(false);
  const [importError, setImportError] = useState('');
  const picking = !!session && session.role !== 'requester';
  const isAdmin = session?.role === 'admin';
  const selectedId = selected?.id;
  const showOverview = picking && !selected && !linked && !!provider.getBatchOverview;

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

  // 2026-11-26(목) [데이터는 남기고 종료만 하는 버튼도 필요해서] 종료하기를 적재를 시작한 건이면 프로파일링 전에도 보이도록 수정
  // 2026-11-27(금) [프로파일링 이후 나갔다가 다시 이어서 하려고] 건을 닫는 종료는 모든 단계를 마친 뒤에만 보이게 하고, 시작한 건에는 저장하고 나가기를 보이도록 수정
  const canSaveExit = isAdmin && !!selected && !!summary?.startedAt && !summary.finishedAt;
  // 2026-11-30(월) [allDone을 채우는 곳이 없어 종료하기가 한 번도 안 보이던 문제]로 골드 적재가 끝나면(자동 종료는 하지 않고) 종료하기 버튼을 보이도록 수정
  const canFinish = canSaveExit && !!provider.finishBatch && (!!snapshot?.allDone || snapshot?.stages?.[6]?.state === 'done');
  const canFinishDelete = isAdmin && !!selected && !!provider.finishAndDeleteBatch && !!summary?.startedAt && !summary.profilingStarted && !summary.finishedAt;

  // 2026-11-25(수) [삭제 창을 공용 컴포넌트로 옮기면서] 닫을 때 종료가 시작된 건만 선택을 풀고 알리도록 수정
  const closeDelete = (started: boolean) => {
    const name = selected?.company;
    setDeleteOpen(false);
    if (started) {
      setSelectedBatch(null);
      if (name) toast.show(`${name} 건을 종료했어요`);
    }
  };

  // 2026-11-27(금) [프로파일링 이후 나갔다가 다시 이어서 하려고] 진행 사항은 서버에 이미 남아 있어서 선택만 풀고 나가는 동작 추가
  const saveExit = () => {
    if (!selected) return;
    const name = selected.company;
    setSelectedBatch(null);
    toast.show(`${name} 건을 저장했어요. 회원사를 다시 고르면 이어서 할 수 있어요`);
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
        // 2026-11-25(수) [목업의 7칸에 타겟 모델 설계가 있어서] 타겟 모델 설계 칸을 항상 보이도록 수정
        branch={{
          columns: isAdmin && provider.directSourceCsv ? preview?.targetDraft?.columns.length ?? 0 : 0,
          confirmed: gate.targetDone,
          onOpen: () => navigate(ROUTES.aiTargetPreview),
        }}
        onOpenStage={(i) => navigate(STAGE_ROUTES[i])}
        onOpenHistory={() => navigate(ROUTES.history)}
        onPickMember={picking ? picker.open : undefined}
        selectedCompany={selected?.company ?? linked?.company ?? null}
        onFinish={canFinish ? () => setConfirmFinish(true) : undefined}
        onSaveExit={canSaveExit ? saveExit : undefined}
        onFinishDelete={canFinishDelete ? () => setDeleteOpen(true) : undefined}
        onStartBronze={bronze.canStart ? bronze.open : undefined}
        lockedStages={picking ? [0] : undefined}
        importStage={importStage}
        mappingLock={gate.applies ? { locked: gate.locked, hint: MAPPING_LOCK_HINT } : undefined}
        overview={showOverview ? <OverviewFlow /> : undefined}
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
      {deleteOpen && selected && <DataDeleteDialog target={{ id: selected.id, company: selected.company }} onClose={closeDelete} />}
      {confirmFinish && selected && (
        <Modal label="제출 종료 확인" width={440} onClose={() => !finishing && setConfirmFinish(false)}>
          <div style={{ fontSize: 17, fontWeight: 600 }}>{selected.company} 건을 종료할까요?</div>
          <p style={{ margin: '8px 0 0', fontSize: 14, lineHeight: 1.6, color: 'var(--f3A3A3C)' }}>
            종료하면 처리 중 목록에서 빠져요. 적재한 데이터는 지우지 않고 그대로 남아요. 되돌릴 수 없어요.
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
