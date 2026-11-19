// 2026-11-04(수) [화면설계서 SCR-004 구현]로 데이터 등록 화면(파일 올리기 · 오류 위치) 추가
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { BatchCancelledError, BatchInProgressError, NoUploadedFilesError, type BusyBatch } from '../../data/batchErrors';
import { useDataProvider } from '../../data/DataProviderContext';
// 2026-11-18(수) [회원사 계정 연결]로 회원사 접근 오류 연결 추가
import { MemberAccessError, type MemberAccessCode } from '../../data/memberErrors';
import type { CancelledBatch, SelectableMember } from '../../data/types';
import type { UploadEvent } from '../../data/upload';
import { StageFrame, type StageStep } from '../../layout/StageFrame';
import { classifyFile, KIND_LABEL, type FileKind, type UploadFile } from './classify';
import { CsvIssueList } from './CsvIssueList';
import { BusyNotice, CancelledBanner, NoCompanyNotice } from './BatchNotices';
import { IngestProgress, type IngestPhase } from './IngestProgress';
import { MemberPicker } from './MemberPicker';
import { ROUTES } from '../../routes';

const ICON: Record<FileKind, string> = {
  table: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M3 9h18 M3 15h18 M12 3v18',
  json: 'M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1 M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1',
  text: 'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z M14 2v4a2 2 0 0 0 2 2h4 M16 13H8 M16 17H8 M10 9H8',
  archive: 'M3 3h18a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8 M10 12h4',
  error: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0 M12 8v4 M12 16h.01',
};

const CHECK_MIN_MS = 1500;

// 2026-11-16(월) [지금은 CSV만 받아서] 형식 칩을 CSV 하나로 수정
const FORMATS = ['CSV'];

// 2026-11-18(수) [회원사 화면은 업로드 · 제출 용어만 쓰려고] 2단계 이름을 업로드 / 제출로 수정 (화면설계서 SCR-004와 다름)
const STEPS: StageStep[] = [
  { title: '업로드', state: 'now' },
  { title: '제출', state: 'next' },
];

function Svg({ d, size, sw = 2, stroke }: { d: string; size: number; sw?: number; stroke?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke ?? 'currentColor'} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** SCR-004 데이터 등록 (요청사) */
export function RegistrationPage() {
  const provider = useDataProvider();
  const toast = useToast();
  const [members, setMembers] = useState<SelectableMember[]>([]);
  const [member, setMember] = useState<SelectableMember | null>(null);
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  // 2026-11-10(화) [업로드를 저장소로 연결]하려고 올리는 중 · 중복 팝업 · 배치 번호 상태 추가
  const [uploading, setUploading] = useState(false);
  const [dupOpen, setDupOpen] = useState(false);
  // 2026-11-12(목) [CSV를 올리기 전에 검사]하므로 검사 중 개수와 오류 팝업 상태 추가
  const [checking, setChecking] = useState(0);
  // 2026-11-12(목) [검사 중 안내가 아래쪽 한 줄이라 눈에 띄지 않아서] CSV를 검사하는 동안 팝업을 띄우도록 검사 중인 CSV 목록 상태 추가
  const [csvChecking, setCsvChecking] = useState<Array<{ batch: number; name: string }>>([]);
  const checkBatch = useRef(0);
  const [csvPopup, setCsvPopup] = useState<UploadFile[] | null>(null);
  const batchRef = useRef<string | null>(null);
  const nextId = useRef(1);
  // 2026-11-16(월) [적재 대기 중 게임에서 바로 넘어갈 수 있도록] 적재 진행 카드에 [결과 확인하기] 이동 동작을 넘기도록 수정
  // 2026-11-16(월) [적재 시작을 Fabric 파이프라인 실행으로 연결]하려고 적재 진행 상태와 시작 · 상태 조회 추가
  const navigate = useNavigate();
  const [ingest, setIngest] = useState<{ phase: IngestPhase; stale?: boolean } | null>(null);
  // 2026-11-18(수) [회원사당 처리 중인 제출은 1건, 관리자가 취소한 제출 안내]를 위해 처리 중 제출과 취소 안내 상태 추가
  const [busy, setBusy] = useState<BusyBatch | null>(null);
  const [cancelled, setCancelled] = useState<CancelledBatch | null>(null);
  // 2026-11-18(수) [회원사 계정으로 로그인하면 회원사를 자동으로 정하려고] 계정에 연결된 회원사로 고정됐는지와 연결이 없을 때의 막힘 상태 추가
  const [fixedMember, setFixedMember] = useState(false);
  const [blocked, setBlocked] = useState<MemberAccessCode | null>(null);

  // 2026-11-18(수) [업로드나 제출 시작 뒤 관리자가 취소해도 화면에 "업로드했어요"가 남고 지울 수도 없어서] 취소를 알아차리면 올린 파일 · 제출 상태를 비우고 취소 안내를 보여주도록 추가
  const resetAfterCancel = (c: CancelledBatch | null) => {
    batchRef.current = null;
    setFiles([]);
    setPreviewId(null);
    setReviewing(false);
    setIngest(null);
    setBusy(null);
    setDupOpen(false);
    setCancelled(c);
    toast.show('관리자가 제출을 취소했어요. 새로 업로드할 수 있어요');
  };
  const checkCancelled = async (force = false) => {
    const id = batchRef.current;
    if (!id) return;
    let c: CancelledBatch | null = null;
    try {
      c = (await provider.getCancelledBatch?.()) ?? null;
    } catch {
      /* 조회에 실패하면 다음 확인 때 다시 본다 */
    }
    if (batchRef.current !== id) return;
    if (c && c.id === id) resetAfterCancel(c);
    else if (force) resetAfterCancel(null);
  };
  const checkRef = useRef(checkCancelled);
  checkRef.current = checkCancelled;
  const tracking = reviewing || !!ingest || files.some((f) => f.upload?.state === 'done');
  useEffect(() => {
    if (!tracking) return;
    const run = () => void checkRef.current();
    const onVisible = () => {
      if (document.visibilityState === 'visible') run();
    };
    const timer = setInterval(run, 10000);
    window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', run);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [tracking]);

  const startIngest = async () => {
    const id = batchRef.current;
    if (!id || !provider.startIngest || ingest) return;
    setIngest({ phase: 'starting' });
    try {
      const res = await provider.startIngest(id);
      setIngest({ phase: res.fabricRunId ? 'running' : 'unknown' });
    } catch (err) {
      setIngest(null);
      if (err instanceof BatchInProgressError) {
        setReviewing(false);
        setBusy(err.batch);
        return;
      }
      if (err instanceof BatchCancelledError) {
        await checkCancelled(true);
        return;
      }
      // 2026-11-19(목) [파일이 올라가지 않은 채 제출한 경우] 서버가 준 안내 문구를 보여주도록 추가
      if (err instanceof NoUploadedFilesError) {
        toast.show(err.message);
        return;
      }
      toast.show('제출을 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요');
    }
  };

  const ingestPhase = ingest?.phase;
  useEffect(() => {
    const id = batchRef.current;
    if (ingestPhase !== 'running' || !id || !provider.getIngestRun) return;
    const getRun = provider.getIngestRun;
    let alive = true;
    let fails = 0;
    const tick = async () => {
      try {
        const run = await getRun(id);
        if (!alive) return;
        fails = 0;
        setIngest({ phase: run.status === 'succeeded' ? 'succeeded' : run.status === 'failed' ? 'failed' : run.status === 'running' ? 'running' : 'unknown' });
      } catch {
        fails += 1;
        if (alive && fails >= 3) setIngest((p) => (p ? { ...p, stale: true } : p));
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [ingestPhase, provider]);

  useEffect(() => {
    let alive = true;
    // 2026-11-18(수) [회원사 계정으로 로그인하면 회원사를 자동으로 정하려고] 계정에 연결된 회원사가 있으면 그 회원사로 고정하고, 연결이 없으면 업로드를 막도록 수정 (연결 개념이 없는 개발용 로그인은 기존처럼 고른다)
    const loadSelectable = () =>
      provider
        .getSelectableMembers()
        .then((m) => alive && setMembers(m))
        .catch(() => undefined);
    if (provider.getMyCompany) {
      provider
        .getMyCompany()
        .then((me) => {
          if (!alive) return;
          if (me.mode === 'fixed') {
            setFixedMember(true);
            setMembers([me.company]);
            setMember(me.company);
          } else void loadSelectable();
        })
        .catch((err) => {
          if (!alive) return;
          if (err instanceof MemberAccessError) setBlocked(err.code);
          else void loadSelectable();
        });
    } else void loadSelectable();
    // 2026-11-18(수) [관리자가 취소한 제출을 알려주려고] 가장 최근 제출이 취소됐는지 조회하고, 닫은 안내는 다시 보이지 않게 추가
    provider
      .getCancelledBatch?.()
      .then((c) => {
        if (!alive || !c) return;
        try {
          if (sessionStorage.getItem(`maps.cancelDismissed.${c.id}`)) return;
        } catch {
          /* 저장소를 못 써도 안내는 보여준다 */
        }
        setCancelled(c);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [provider]);

  const dismissCancelled = () => {
    if (cancelled) {
      try {
        sessionStorage.setItem(`maps.cancelDismissed.${cancelled.id}`, '1');
      } catch {
        /* 저장소를 못 써도 이번 화면에서는 닫힌다 */
      }
    }
    setCancelled(null);
  };

  const errCount = files.filter((f) => f.kind === 'error').length;
  // 2026-11-12(목) [원본 파일명 그대로 저장]해서 데이터 종류 선택 대신 같은 이름의 파일이 없어야 시작하도록 수정
  const names = files.filter((f) => f.kind !== 'error').map((f) => f.name.toLowerCase());
  const sameName = new Set(names).size !== names.length;
  const canStart = !!member && files.length > 0 && errCount === 0 && !sameName && !uploading && checking === 0;
  const preview = files.find((f) => f.id === previewId) ?? null;

  const addFiles = useCallback(
    async (list: File[]) => {
      if (!member || list.length === 0) return;
      setChecking((c) => c + list.length);
      const batch = ++checkBatch.current;
      const csvNames = list.filter((f) => f.name.toLowerCase().endsWith('.csv')).map((f) => f.name);
      if (csvNames.length > 0) setCsvChecking((p) => [...p, ...csvNames.map((name) => ({ batch, name }))]);
      let added: UploadFile[];
      try {
        // 2026-11-12(목) [작은 파일은 검사가 너무 빨리 끝나 안내가 보이지 않아서] 검사 중 안내를 최소 1.5초 유지하도록 수정 (CSV가 있을 때만)
        [added] = await Promise.all([
          Promise.all(list.map((f) => classifyFile(f, nextId.current++))),
          new Promise<void>((r) => setTimeout(r, csvNames.length > 0 ? CHECK_MIN_MS : 0)),
        ]);
      } finally {
        setChecking((c) => c - list.length);
        setCsvChecking((p) => p.filter((x) => x.batch !== batch));
      }
      setFiles((prev) => [...prev, ...added]);
      const bad = added.filter((f) => f.kind === 'error').length;
      // 2026-11-18(수) [목록에 추가했을 뿐 아직 업로드 전이라] 안내 문구를 추가했어요로 수정
      toast.show(`${added.length - bad}개 파일을 추가했어요${bad ? ` · 오류 ${bad}개` : ''}`);
      const badCsv = added.filter((f) => f.issues && f.issues.length > 0);
      if (badCsv.length > 0) setCsvPopup(badCsv);
    },
    [member, toast],
  );

  const selectMember = (m: SelectableMember) => {
    if (member && m.id === member.id) return;
    const prevFiles = files;
    const prevMember = member;
    setMember(m);
    batchRef.current = null;
    setFiles([]);
    setPreviewId(null);
    toast.show(
      `${m.company} 선택${prevFiles.length ? ` · 추가한 파일 ${prevFiles.length}개를 비웠어요` : ''}`,
      () => {
        setMember(prevMember);
        setFiles(prevFiles);
      },
    );
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    void addFiles(Array.from(e.dataTransfer.files));
  };

  const startMsg = !member
    ? '회원사를 먼저 선택해 주세요'
    : checking > 0
      ? '파일을 검사하고 있어요'
      : files.length === 0
        ? '파일을 1개 이상 추가하면 업로드할 수 있어요'
        : errCount
          ? `오류 파일 ${errCount}개를 빼야 업로드할 수 있어요`
          : sameName
            ? '같은 이름의 파일이 있어요. 하나만 남겨 주세요'
            : uploading
              ? '업로드하는 중이에요. 잠시만 기다려 주세요'
              : '준비됐어요. 오른쪽 위의 데이터 업로드하기를 누르세요';

  // 2026-11-10(화) [업로드를 저장소로 연결]하려고 데이터 업로드하기를 누르면 실제로 올리도록 수정
  const startUpload = async () => {
    if (!member) return;
    if (!provider.uploadFiles) {
      setReviewing(true);
      return;
    }
    const todo = files.filter((f) => f.kind !== 'error' && f.upload?.state !== 'done');
    const ids = new Set(todo.map((f) => f.id));
    const last = new Map<number, UploadEvent>();
    const apply = (e: UploadEvent) => {
      last.set(e.key, e);
      setFiles((p) =>
        p.map((f) =>
          f.id !== e.key
            ? f
            : { ...f, upload: e.state === 'uploading' ? { state: 'uploading', ratio: e.ratio } : e.state === 'failed' ? { state: 'failed', message: e.message } : { state: e.state } },
        ),
      );
    };
    setUploading(true);
    setFiles((p) => p.map((f) => (ids.has(f.id) ? { ...f, upload: { state: 'uploading', ratio: 0 } } : f)));
    try {
      const res = await provider.uploadFiles(member.id, todo.map((f) => ({ key: f.id, file: f.file })), apply, batchRef.current);
      batchRef.current = res.batchId;
    } catch (err) {
      // 2026-11-18(수) [회원사당 처리 중인 제출은 1건]이라 처리 중인 제출이 있으면 실패 표시 대신 처리 중 안내 화면을 보여주도록 수정
      if (err instanceof BatchInProgressError) {
        todo.forEach((f) => setFiles((p) => p.map((x) => (x.id === f.id ? { ...x, upload: undefined } : x))));
        setUploading(false);
        setBusy(err.batch);
        return;
      }
      // 2026-11-18(수) [관리자가 취소한 제출에 이어서 올리려던 경우]라 실패 표시 대신 취소 안내로 바꾸도록 수정
      if (err instanceof BatchCancelledError) {
        await checkCancelled(true);
        return;
      }
      todo.forEach((f) => apply({ key: f.id, state: 'failed', message: '서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요' }));
    } finally {
      setUploading(false);
    }
    const states = [...last.values()].map((e) => e.state);
    if (states.includes('exists')) setDupOpen(true);
    else if (states.includes('failed')) toast.show(`${states.filter((s) => s === 'failed').length}개 파일을 업로드하지 못했어요. 파일 옆 안내를 확인해 주세요`);
    else {
      toast.show('파일 업로드를 완료했어요');
      setReviewing(true);
    }
  };

  // 2026-11-16(월) [적재 시작을 Fabric 파이프라인 실행으로 연결]하려고 적재 시작 버튼을 활성화하고 진행 중 · 완료 · 실패 버튼으로 바꾸도록 수정
  const ghost = { font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: '1px solid var(--fC7C7CC)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: 'pointer' } as const;
  const solid = { font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer', whiteSpace: 'nowrap' } as const;
  const canIngest = !!provider.startIngest && !!batchRef.current;
  // 2026-11-18(수) [실패해도 회원사가 스스로 되돌릴 수 없어서] 제출 실패 · 확인 필요 화면에서 새로 올리기 버튼을 제거 (직접 취소는 다음 작업)
  const actions = busy || blocked ? null : ingest ? (
    ingest.phase === 'succeeded' ? (
      <button type="button" onClick={() => navigate(ROUTES.bronze)} style={solid}>
        결과 확인하기
      </button>
    ) : null
  ) : reviewing ? (
    <>
      <button type="button" onClick={() => setReviewing(false)} style={ghost}>
        이전
      </button>
      <button
        type="button"
        disabled={!canIngest}
        onClick={() => void startIngest()}
        title={canIngest ? undefined : '백엔드 연동 후 사용할 수 있어요'}
        style={canIngest ? solid : { ...solid, background: 'var(--bAEAEB2)', cursor: 'not-allowed' }}
      >
        제출 시작
      </button>
    </>
  ) : (
    <button
      type="button"
      disabled={!canStart}
      onClick={() => void startUpload()}
      style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: canStart ? 'var(--b1D1D1F)' : 'var(--bAEAEB2)', color: 'var(--fFFFFFF)', cursor: canStart ? 'pointer' : 'not-allowed', whiteSpace: 'nowrap' }}
    >
      {uploading ? '업로드하는 중…' : '데이터 업로드하기'}
    </button>
  );

  return (
    <StageFrame
      steps={
        ingest
          ? [{ title: '업로드', state: 'done' }, { title: '제출', state: ingest.phase === 'succeeded' ? 'done' : ingest.phase === 'failed' ? 'err' : 'run' }]
          : reviewing
            ? [{ title: '업로드', state: 'done' }, { title: '제출', state: 'now' }]
            : STEPS
      }
      current={ingest || reviewing ? 1 : 0}
      narrow
      kicker={ingest || reviewing ? '2단계 · 제출' : '1단계 · 파일 업로드'}
      chip={ingest ? (ingest.phase === 'succeeded' ? '완료' : ingest.phase === 'failed' || ingest.phase === 'unknown' ? '확인 필요' : '진행 중') : '지금 할 일'}
      title={ingest ? '제출' : reviewing ? '제출 전 확인' : '데이터 업로드'}
      actions={actions}
    >
      {blocked ? (
        <NoCompanyNotice code={blocked} />
      ) : busy ? (
        <BusyNotice company={member?.company ?? '해당 회원사'} batch={busy} onView={() => navigate(busy.submittedAt ? ROUTES.submitted : ROUTES.bronze)} onBack={() => setBusy(null)} />
      ) : reviewing && member ? (
        ingest ? <IngestProgress phase={ingest.phase} stale={ingest.stale} onNext={() => navigate(ROUTES.bronze)} /> : <ReviewSection member={member} files={files.filter((f) => f.kind !== 'error')} />
      ) : (
        <>
          {cancelled && files.length === 0 && <CancelledBanner runId={cancelled.runId} noticeSent={cancelled.noticeSent} onClose={dismissCancelled} />}
          <MemberPicker members={members} selected={member} fileCount={files.length} fixed={fixedMember} onSelect={selectMember} />
          <section
            aria-disabled={!member}
            aria-label="파일 업로드"
            onDragOver={(e) => {
              e.preventDefault();
              if (member && !drag) setDrag(true);
            }}
            onDragLeave={() => drag && setDrag(false)}
            onDrop={onDrop}
            style={{
              background: drag ? 'var(--bF2F2F4)' : 'var(--bFFFFFF)',
              border: `1.5px dashed ${drag ? 'var(--f1D1D1F)' : 'var(--fC7C7CC)'}`,
              borderRadius: 20,
              padding: '40px 24px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              marginBottom: 16,
              transition: 'background .15s, opacity .2s',
              opacity: member ? 1 : 0.4,
              pointerEvents: member ? 'auto' : 'none',
            }}
          >
            <span style={{ width: 56, height: 56, borderRadius: 16, background: 'var(--bF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Svg d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M17 8l-5-5-5 5 M12 3v12" size={26} sw={1.75} stroke="var(--f1D1D1F)" />
            </span>
            <div style={{ fontSize: 17, fontWeight: 600, marginTop: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ width: 24, height: 24, borderRadius: 12, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', fontSize: 13, fontWeight: 600, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>2</span>
              {/* 2026-11-09(월) [문구가 더 자연스럽도록] 안내 문구를 "~ 회원사의 파일을 업로드해 주세요"로 수정 */}
              {member ? `${member.company} 회원사의 파일을 업로드해 주세요` : '회원사를 먼저 선택해 주세요'}
            </div>
            {/* 2026-11-16(월) [지금은 CSV만 받아서] 안내 문구를 CSV 기준으로 수정 */}
            <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 4 }}>CSV 파일을 여러 개 한 번에 업로드할 수 있어요. 끌어다 놓아도 돼요</div>
            <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginTop: 2 }}>음성 파일은 텍스트로 변환한 CSV만 업로드할 수 있어요</div>
            {/* 2026-11-12(목) [CSV를 올리기 전에 검사하므로 사용자가 기준을 알 수 있게] CSV 올리기 기준 안내 추가 */}
            {/* 2026-11-18(수) [올리기 용어를 업로드로 통일]하려고 화면 문구 수정 */}
            <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginTop: 2 }}>CSV는 UTF-8, 콤마(,) 구분, 첫 줄 헤더 형식이어야 해요</div>
            <details style={{ marginTop: 8, fontSize: 13, color: 'var(--f3A3A3C)', maxWidth: 520, textAlign: 'left' }}>
              <summary style={{ cursor: 'pointer', textAlign: 'center', fontWeight: 500, minHeight: 28 }}>CSV 업로드 기준 자세히 보기</summary>
              <ul style={{ margin: '8px 0 0', padding: '12px 16px 12px 32px', borderRadius: 12, background: 'var(--bF5F5F7)', lineHeight: 1.6 }}>
                <li>UTF-8로 저장하고 콤마(,)로 구분해요. 엑셀에서는 "CSV UTF-8(쉼표로 분리)"로 저장해요</li>
                <li>첫 줄은 헤더예요. 첫 줄이 비어 있거나 숫자뿐인 칸이 있으면 헤더가 없는 것으로 봐요</li>
                <li>헤더 칸이 비어 있거나 이름이 겹치면 안 돼요. 대소문자만 달라도 겹친 것으로 봐요</li>
                <li>모든 줄의 칸 수가 헤더와 같아야 해요. 값 안에 콤마가 있으면 "값, 값"처럼 따옴표로 감싸 주세요</li>
                <li>따옴표(")는 열었으면 닫아야 해요</li>
              </ul>
            </details>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center', marginTop: 14 }}>
              {FORMATS.map((f) => (
                <span key={f} style={{ fontSize: 12, fontWeight: 500, padding: '4px 9px', borderRadius: 6, background: 'var(--bF2F2F4)', color: 'var(--f3A3A3C)' }}>{f}</span>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
              <label style={{ fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
                파일 선택
                <input
                  type="file"
                  multiple
                  onChange={(e) => {
                    void addFiles(Array.from(e.target.files ?? []));
                    e.target.value = '';
                  }}
                  style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
                />
              </label>
            </div>
          </section>

          <section style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '6px 24px 0' }}>
            <div style={{ display: 'flex', alignItems: 'center', minHeight: 52, borderBottom: '1px solid var(--fF0F0F2)' }}>
              <span style={{ fontSize: 17, fontWeight: 600 }}>등록한 파일</span>
              {files.length > 0 && <span style={{ marginLeft: 10, fontSize: 14, color: 'var(--f6E6E73)' }}>{files.length}개</span>}
              <span style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--f6E6E73)' }}>{errCount ? '오류 파일을 누르면 문제 위치를 볼 수 있어요' : ''}</span>
              {member && (
                <span style={{ marginLeft: 14, fontSize: 13, fontWeight: 500, padding: '5px 10px', borderRadius: 8, background: 'var(--bF5F5F7)', whiteSpace: 'nowrap' }}>
                  {member.company}
                </span>
              )}
            </div>
            {files.length === 0 && checking === 0 && (
              <div style={{ padding: '36px 0 40px', textAlign: 'center' }}>
                <div style={{ fontSize: 15, fontWeight: 500 }}>아직 추가한 파일이 없어요</div>
                <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 4 }}>파일을 선택하거나 끌어다 놓아 주세요.</div>
              </div>
            )}
            {files.map((f) => {
              const err = f.kind === 'error';
              return (
                <div
                  key={f.id}
                  className="e-it"
                  style={{ display: 'grid', gridTemplateColumns: '40px minmax(0, 1fr) 110px 44px', gap: 14, alignItems: 'center', minHeight: 68, borderBottom: '1px solid var(--fF0F0F2)', background: f.id === previewId ? 'var(--bF5F5F7)' : 'transparent', margin: '0 -24px', padding: '0 24px' }}
                >
                  <span style={{ width: 40, height: 40, borderRadius: 10, background: err ? 'var(--b1D1D1F)' : 'var(--bF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Svg d={ICON[f.kind]} size={20} sw={1.75} stroke={err ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)'} />
                  </span>
                  <button
                    type="button"
                    onClick={() => err && setPreviewId(f.id === previewId ? null : f.id)}
                    aria-pressed={f.id === previewId}
                    style={{ font: 'inherit', minWidth: 0, border: 0, background: 'none', padding: 0, textAlign: 'left', cursor: err ? 'pointer' : 'default', color: 'var(--f1D1D1F)' }}
                  >
                    <span style={{ display: 'block', fontSize: 15, fontWeight: err ? 600 : 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textDecoration: err ? 'underline' : 'none', textUnderlineOffset: 3 }}>{f.name}</span>
                    <span style={{ display: 'block', fontSize: 13, color: err ? 'var(--f3A3A3C)' : 'var(--f6E6E73)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {err
                        ? `${f.size} · ${f.note}`
                        : f.upload?.state === 'failed'
                          ? f.upload.message
                          : [KIND_LABEL[f.kind], f.fmt, f.size, f.note].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                  <span style={{ justifySelf: 'end', fontSize: 12, fontWeight: 500, padding: '3px 8px', borderRadius: 6, background: err || f.upload?.state === 'failed' || f.upload?.state === 'exists' ? 'var(--b1D1D1F)' : 'var(--bF2F2F4)', color: err || f.upload?.state === 'failed' || f.upload?.state === 'exists' ? 'var(--fFFFFFF)' : 'var(--f3A3A3C)', whiteSpace: 'nowrap' }}>
                    {err
                      ? '오류'
                      : f.upload?.state === 'uploading'
                        ? `업로드 중 ${Math.round((f.upload.ratio ?? 0) * 100)}%`
                        : f.upload?.state === 'done'
                          ? '업로드했어요'
                          : f.upload?.state === 'exists'
                            ? '이미 있어요'
                            : f.upload?.state === 'failed'
                              ? '실패'
                              : '확인 완료'}
                  </span>
                  <button
                    type="button"
                    aria-label={`${f.name} 빼기`}
                    disabled={uploading || f.upload?.state === 'done'}
                    onClick={() => {
                      setFiles((p) => p.filter((x) => x.id !== f.id));
                      if (previewId === f.id) setPreviewId(null);
                    }}
                    style={{ width: 44, height: 44, border: 0, background: 'none', borderRadius: 10, cursor: 'pointer', color: 'var(--f6E6E73)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Svg d="M18 6 6 18 M6 6l12 12" size={18} />
                  </button>
                </div>
              );
            })}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 64 }}>
              <Svg d={canStart ? 'M5 12h14 M12 5l7 7-7 7' : 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0 M12 8v4 M12 16h.01'} size={16} stroke="var(--f1D1D1F)" />
              <span style={{ fontSize: 14, color: canStart ? 'var(--f1D1D1F)' : 'var(--f6E6E73)' }}>{startMsg}</span>
            </div>
          </section>

          {preview && <ErrorPreview file={preview} onClose={() => setPreviewId(null)} />}
        </>
      )}
      {/* 2026-11-12(목) [검사 중 안내가 눈에 띄지 않아서] CSV 검사 중 팝업 추가 */}
      {csvChecking.length > 0 && (
        <Modal label="파일 검사 중" width={400} onClose={() => {}}>
          <div role="status" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', padding: '12px 0 8px' }}>
            <svg className="e-spin" width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="var(--f1D1D1F)" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M21 12a9 9 0 1 1-6.2-8.56" />
            </svg>
            <h2 style={{ margin: '18px 0 0', fontSize: 20, fontWeight: 700 }}>파일을 검사하고 있어요</h2>
            <p style={{ margin: '8px 0 0', fontSize: 14, color: 'var(--f6E6E73)', lineHeight: 1.5 }}>CSV 형식을 확인하는 중이에요. 잠시만 기다려 주세요</p>
            <div style={{ marginTop: 14, maxWidth: '100%', padding: '8px 14px', borderRadius: 10, background: 'var(--bF5F5F7)', fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {csvChecking[0].name}{csvChecking.length > 1 ? ` 외 ${csvChecking.length - 1}개` : ''}
            </div>
          </div>
        </Modal>
      )}
      {/* 2026-11-12(목) [CSV 검사에서 문제가 있으면 올릴 수 없다고 알려야 해서] 오류 팝업 추가 */}
      {csvPopup && (
        <Modal label="CSV 파일 오류" width={760} onClose={() => setCsvPopup(null)}>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>CSV 파일에 문제가 있어 업로드할 수 없어요</h2>
          <p style={{ margin: '10px 0 16px', fontSize: 14, color: 'var(--f6E6E73)', lineHeight: 1.5 }}>아래 줄을 고친 뒤 다시 업로드해 주세요. 문제가 있는 파일은 목록에 오류로 표시돼요.</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxHeight: '60vh', overflowY: 'auto' }}>
            {csvPopup.map((f) => (
              <div key={f.id}>
                <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</div>
                <CsvIssueList file={f} />
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 20 }}>
            <button type="button" onClick={() => setCsvPopup(null)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
              확인
            </button>
          </div>
        </Modal>
      )}
      {dupOpen && (
        <Modal label="이미 업로드된 데이터" width={440} onClose={() => setDupOpen(false)}>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>이미 같은 데이터가 업로드돼 있어요</h2>
          <p style={{ margin: '10px 0 14px', fontSize: 14, color: 'var(--f6E6E73)', lineHeight: 1.5 }}>같은 제출에 같은 이름의 파일이 이미 업로드돼 있어요. 아래 파일을 빼거나 이름을 바꿔서 다시 업로드해 주세요.</p>
          <ul style={{ margin: 0, padding: '10px 14px 10px 30px', borderRadius: 12, background: 'var(--bF5F5F7)', fontSize: 14 }}>
            {files.filter((f) => f.upload?.state === 'exists').map((f) => (
              <li key={f.id}>{f.name}</li>
            ))}
          </ul>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
            <button type="button" onClick={() => setDupOpen(false)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: '1px solid var(--fC7C7CC)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>
              닫기
            </button>
            <button
              type="button"
              onClick={() => {
                setFiles((p) => p.filter((f) => f.upload?.state !== 'exists'));
                setDupOpen(false);
              }}
              style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}
            >
              해당 파일 빼기
            </button>
          </div>
        </Modal>
      )}
    </StageFrame>
  );
}

function ErrorPreview({ file, onClose }: { file: UploadFile; onClose: () => void }) {
  const ctx = file.errorContext;
  return (
    <section className="e-in" aria-label="파일 미리보기" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '20px 24px', marginTop: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <span style={{ fontSize: 17, fontWeight: 600 }}>미리보기</span>
        <span style={{ fontSize: 14, color: 'var(--f6E6E73)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.name}</span>
        <span style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--f6E6E73)', whiteSpace: 'nowrap' }}>{ctx && ctx.lines.length ? '오류 위치 주변' : file.issues ? '문제 목록' : '오류 안내'}</span>
        <button type="button" onClick={onClose} aria-label="미리보기 닫기" style={{ width: 36, height: 36, border: 0, borderRadius: 9, background: 'var(--bF2F2F4)', cursor: 'pointer', color: 'var(--f1D1D1F)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Svg d="M18 6 6 18 M6 6l12 12" size={16} />
        </button>
      </div>
      {file.issues && file.issues.length > 0 && <CsvIssueList file={file} />}
      {ctx && ctx.lines.length > 0 && (
        <pre style={{ margin: 0, padding: 14, borderRadius: 12, background: 'var(--bF5F5F7)', fontFamily: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace", fontSize: 13, overflowX: 'auto' }}>
          {ctx.lines.map((l) => (
            <div key={l.no} style={{ display: 'flex', gap: 14, background: l.bad ? 'var(--b1D1D1F)' : 'transparent', color: l.bad ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', padding: '1px 8px', borderRadius: 4 }}>
              <span style={{ width: 40, textAlign: 'right', opacity: 0.55 }}>{l.no}</span>
              <span>{l.text}</span>
            </div>
          ))}
        </pre>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, fontSize: 14 }}>
        <Svg d="M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0 M12 8v4 M12 16h.01" size={16} />
        {file.issues && file.issues.length > 0 ? '고친 파일을 다시 업로드해 주세요.' : `${file.note}. 고친 파일을 다시 업로드해 주세요.`}
      </div>
    </section>
  );
}

// 2026-11-18(수) [회원사 화면은 업로드 · 제출 용어만 쓰려고] 적재 전 확인 카드를 업로드 완료 안내와 업로드한 파일 목록으로 다시 구성 (화면설계서 SCR-004와 다름)
/** 제출 전 확인 (SCR-004). 업로드를 마친 파일을 보여주고 제출 시작을 안내한다. */
function ReviewSection({ member, files }: { member: SelectableMember; files: UploadFile[] }) {
  return (
    <section aria-label="제출 전 확인" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '24px 28px', marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
        <span style={{ width: 52, height: 52, borderRadius: 16, background: 'var(--bF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
          <Svg d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z M14 2v4a2 2 0 0 0 2 2h4 M9 15l2 2 4-4" size={24} sw={1.8} stroke="var(--f1D1D1F)" />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>
            {member.company} · 파일 {files.length}개
          </div>
          <div style={{ fontSize: 25, fontWeight: 700, letterSpacing: -0.4, marginTop: 2 }}>업로드를 완료했어요</div>
        </div>
      </div>
      <ul style={{ listStyle: 'none', margin: '20px 0 0', padding: 0, display: 'grid', gap: 8 }}>
        {files.map((f) => (
          <li key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--bF5F5F7)', borderRadius: 14, padding: '12px 16px', fontSize: 15 }}>
            <Svg d={ICON[f.kind]} size={18} sw={1.75} />
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
            <span style={{ fontSize: 13, color: 'var(--f6E6E73)', whiteSpace: 'nowrap' }}>{f.size}</span>
          </li>
        ))}
      </ul>
      <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 18, padding: '12px 16px', borderRadius: 12, background: 'var(--bF5F5F7)', fontSize: 14 }}>
        <Svg d="M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0 M12 8v4 M12 16h.01" size={16} sw={2.2} />
        <span>업로드를 완료했어요. 제출 시작 버튼을 눌러 제출을 진행해 주세요.</span>
      </div>
    </section>
  );
}
