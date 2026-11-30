// 2026-11-18(수) [관리자가 처리할 회원사를 직접 고르게] 회원사 선택 팝업과 어느 화면에서든 여는 통로 추가
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useDataProvider } from '../data/DataProviderContext';
import type { BatchQueue, DeletingQueueItem, LinkedCompany, PreSubmitQueueItem, QueueStage, SubmittedQueueItem } from '../data/types';
import { CheckIcon, ChevronDownIcon, ClockIcon, CloseIcon, SearchIcon } from '../layout/icons';
import { getSelectedBatch, setSelectedBatch, useSelectedBatch } from '../session/selectedBatch';
import { setSelectedLinked, useSelectedLinked } from '../session/selectedLinked';
import { useSession } from '../session/SessionContext';
import { CopyButton } from './CopyButton';
import { DataDeleteDialog, type DataDeleteTarget } from './DataDeleteDialog';
import { Modal } from './Modal';
import { RejectDialog, type RejectTarget } from './RejectDialog';
import { useToast } from './Toast';

interface PickerApi {
  open: () => void;
}

const Ctx = createContext<PickerApi | null>(null);

export function BatchPickerProvider({ children }: { children: ReactNode }) {
  const [opened, setOpened] = useState(false);
  const api = useMemo<PickerApi>(() => ({ open: () => setOpened(true) }), []);
  return (
    <Ctx.Provider value={api}>
      {children}
      {opened && <BatchPickerModal onClose={() => setOpened(false)} />}
    </Ctx.Provider>
  );
}

export function useBatchPicker(): PickerApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('BatchPickerProvider 안에서만 사용할 수 있어요');
  return v;
}

type Item = SubmittedQueueItem | PreSubmitQueueItem | DeletingQueueItem;

// 2026-11-23(월) [회원사는 업로드까지만 하고 적재는 관리자가 시작하게 바뀌어서] 단계 이름을 업로드 · 적재 기준으로 하나로 합치도록 수정
const STAGE_CHIP: Record<QueueStage, string> = { uploading: '업로드 중', uploaded: '적재 대기', loading: '적재 중', failed: '적재 실패', importing: '가져오는 중', importFailed: '가져오기 실패', review: '확인 대기', working: '진행 중', unknown: '확인 필요' };

const stageLabel = (x: Item) => ('stage' in x ? STAGE_CHIP[x.stage] : x.deleteState === 'failed' ? '삭제 실패' : '삭제 중');

const chip: CSSProperties = { flex: 'none', padding: '3px 10px', borderRadius: 999, background: 'var(--bF2F2F4)', fontSize: 12, fontWeight: 500, whiteSpace: 'nowrap' };
const failChip: CSSProperties = { ...chip, background: 'var(--danger-bg)', color: 'var(--danger)', fontWeight: 600 };
const ghost: CSSProperties = { font: 'inherit', fontSize: 15, minHeight: 48, padding: '0 24px', borderRadius: 24, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', fontWeight: 500, cursor: 'pointer' };
const mono: CSSProperties = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' };
const rowBox: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, boxSizing: 'border-box', minHeight: 72, padding: '8px 12px 8px 20px', borderRadius: 16 };

// 2026-11-18(수) [같은 이름의 테스트 파일을 저장소와 대조하도록] 파일 이름 요약(2개까지, 나머지는 "외 N개")과 배치 ID 앞 8자리 줄 추가
function fileLabel(files: string[]): string {
  if (files.length <= 2) return files.join(', ');
  return `${files.slice(0, 2).join(', ')} 외 ${files.length - 2}개`;
}

function IdLine({ x }: { x: Item }) {
  const files = fileLabel(x.files);
  return (
    <span style={{ fontSize: 12, color: 'var(--f6E6E73)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
      배치 ID <span style={mono}>{x.id.slice(0, 8)}</span>
      {files && ` · ${files}`}
    </span>
  );
}

function rejectTarget(x: SubmittedQueueItem | PreSubmitQueueItem): RejectTarget {
  return { id: x.id, runId: x.runId, company: x.company, fileCount: x.fileCount, files: x.files, folder: x.folder, statusText: stageLabel(x) };
}

// 2026-11-25(수) [적재를 시작한 건은 반려 대신 종료 후 데이터 삭제를 쓰게 바뀌어서] 반려할 수 없는 이유를 단계에 맞게 안내하는 문구 추가
function rejectHint(stage: QueueStage) {
  return stage === 'importing' ? '가져오기가 끝난 뒤에 반려할 수 있어요' : "적재를 시작한 건은 선택한 뒤 '종료 후 데이터 삭제'를 사용해 주세요";
}

function RejectButton({ onClick, disabled, hint }: { onClick: () => void; disabled?: boolean; hint?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={disabled ? hint : undefined}
      style={{ font: 'inherit', flex: 'none', minHeight: 36, padding: '0 14px', borderRadius: 18, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', fontSize: 13, fontWeight: 500, opacity: disabled ? 0.4 : 1, cursor: disabled ? 'not-allowed' : 'pointer' }}
    >
      반려
    </button>
  );
}

interface RowProps {
  /** 회원사별 보기 안의 행이면 회원사 이름은 묶음 제목에 있으므로 실행 번호를 제목으로 쓴다 */
  grouped: boolean;
  isAdmin: boolean;
  onReject: (t: RejectTarget) => void;
}

function DoneRow({ x, on, onPick, grouped, isAdmin, onReject }: RowProps & { x: SubmittedQueueItem; on: boolean; onPick: () => void }) {
  return (
    <div style={{ ...rowBox, border: on ? '1.5px solid var(--f1D1D1F)' : '1px solid var(--fE5E5EA)', background: on ? 'var(--bFAFAFA)' : 'var(--bFFFFFF)' }}>
      <button type="button" role="radio" aria-checked={on} onClick={onPick} style={{ font: 'inherit', flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 14, border: 0, background: 'transparent', padding: 0, minHeight: 70, color: 'var(--f1D1D1F)', textAlign: 'left', cursor: 'pointer' }}>
        {/* 2026-11-26(목) [체크 배경을 동그라미로 해 달라는 요청]으로 모서리 수정 */}
        <span aria-hidden="true" style={{ flex: 'none', width: 22, height: 22, boxSizing: 'border-box', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: on ? 'var(--b1D1D1F)' : 'transparent', border: on ? 0 : '1.5px solid var(--fC7C7CC)', color: 'var(--fFFFFFF)' }}>
          {on && <CheckIcon size={14} strokeWidth={3} />}
        </span>
        <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontSize: 16, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{grouped ? x.runId : x.company}</span>
          <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>
            {!grouped && `${x.runId} · `}파일 {x.fileCount}개 · 업로드 {x.submittedAt}
          </span>
          <IdLine x={x} />
        </span>
        {/* 2026-11-30(월) [목록에는 있는데 gen2에는 없는 건이 있어서] 저장소에 파일이 없으면 표시(자동 정리 없음, 반려는 그대로 가능) */}
        {x.storageMissing === true && <span title="저장소(gen2)에서 이 건의 업로드 파일을 찾지 못했어요. 적재를 시작할 수 없으니 반려하거나 회원사에 다시 올려 달라고 요청해 주세요" style={failChip}>저장소에 파일 없음</span>}
        <span style={x.stage === 'failed' || x.stage === 'importFailed' ? failChip : chip}>{STAGE_CHIP[x.stage]}</span>
      </button>
      <CopyButton value={x.id} label="배치 ID 복사" done="배치 ID를 복사했어요" />
      {isAdmin && <RejectButton disabled={!x.canReject} hint={rejectHint(x.stage)} onClick={() => onReject(rejectTarget(x))} />}
    </div>
  );
}

function PreRow({ x, grouped, isAdmin, onReject }: RowProps & { x: PreSubmitQueueItem }) {
  return (
    <div style={{ ...rowBox, gap: 8, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)' }}>
      <span aria-hidden="true" style={{ flex: 'none', width: 22, marginRight: 6, display: 'flex', justifyContent: 'center', color: 'var(--f6E6E73)' }}>
        <ClockIcon size={20} strokeWidth={1.75} />
      </span>
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={{ fontSize: 16, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{grouped ? x.runId : x.company}</span>
        <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>
          {!grouped && `${x.runId} · `}파일 {x.fileCount}개 · 업로드 {x.uploadedAt}
        </span>
        <IdLine x={x} />
      </span>
      <span style={x.stage === 'failed' || x.stage === 'importFailed' ? failChip : chip}>{STAGE_CHIP[x.stage]}</span>
      <CopyButton value={x.id} label="배치 ID 복사" done="배치 ID를 복사했어요" />
      {isAdmin && <RejectButton disabled={!x.canReject} hint={rejectHint(x.stage)} onClick={() => onReject(rejectTarget(x))} />}
    </div>
  );
}

// 2026-11-25(수) [종료 후 데이터 삭제가 끝나기 전에 창을 닫아도 다시 볼 수 있게] 삭제 중인 건 행 추가
function DeletingRow({ x, onOpen, canRetry }: { x: DeletingQueueItem; onOpen: () => void; canRetry: boolean }) {
  const failed = x.deleteState === 'failed';
  return (
    <div style={{ ...rowBox, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)' }}>
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={{ fontSize: 16, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.company}</span>
        <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>
          {x.runId} · 파일 {x.fileCount}개 · 종료 {x.deletedAt}
        </span>
        <IdLine x={x} />
      </span>
      <span style={failed ? failChip : chip}>{failed ? '삭제 실패' : '삭제 중'}</span>
      <CopyButton value={x.id} label="배치 ID 복사" done="배치 ID를 복사했어요" />
      <button type="button" onClick={onOpen} style={{ font: 'inherit', flex: 'none', minHeight: 36, padding: '0 14px', borderRadius: 18, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', fontSize: 13, fontWeight: 500, cursor: 'pointer' }}>
        {failed && canRetry ? '다시 시도' : '상태 보기'}
      </button>
    </div>
  );
}

// 2026-11-24(화) [시스템 연동 회원사는 제출 없이 파이프라인으로 가져와서] 연동 회원사 선택 행 추가
function LinkedRow({ x, on, onPick }: { x: LinkedCompany; on: boolean; onPick: () => void }) {
  return (
    <div style={{ ...rowBox, border: on ? '1.5px solid var(--f1D1D1F)' : '1px solid var(--fE5E5EA)', background: on ? 'var(--bFAFAFA)' : 'var(--bFFFFFF)' }}>
      <button type="button" role="radio" aria-checked={on} onClick={onPick} style={{ font: 'inherit', flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 14, border: 0, background: 'transparent', padding: 0, minHeight: 70, color: 'var(--f1D1D1F)', textAlign: 'left', cursor: 'pointer' }}>
        {/* 2026-11-26(목) [체크 배경을 동그라미로 해 달라는 요청]으로 모서리 수정 */}
        <span aria-hidden="true" style={{ flex: 'none', width: 22, height: 22, boxSizing: 'border-box', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: on ? 'var(--b1D1D1F)' : 'transparent', border: on ? 0 : '1.5px solid var(--fC7C7CC)', color: 'var(--fFFFFFF)' }}>
          {on && <CheckIcon size={14} strokeWidth={3} />}
        </span>
        <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontSize: 16, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.company}</span>
          <span style={{ fontSize: 13, color: 'var(--f6E6E73)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            파이프라인 <span style={mono}>{x.pipelineName}</span>
          </span>
        </span>
        <span style={chip}>시스템 연동</span>
      </button>
    </div>
  );
}

// 2026-11-18(수) [같은 회원사의 건이 여러 개라 한눈에 보기 어려워서] 회원사별로 묶어 펼쳐 보는 아코디언 추가
interface Group<T extends Item> {
  key: string;
  company: string;
  items: T[];
}

function groupByCompany<T extends Item>(items: T[]): Group<T>[] {
  const map = new Map<string, Group<T>>();
  for (const x of items) {
    const g = map.get(x.companyId);
    if (g) g.items.push(x);
    else map.set(x.companyId, { key: x.companyId, company: x.company, items: [x] });
  }
  return [...map.values()];
}

function stageSummary(items: Item[]): string {
  const counts = new Map<string, number>();
  for (const x of items) counts.set(stageLabel(x), (counts.get(stageLabel(x)) ?? 0) + 1);
  return [...counts].map(([label, n]) => `${label} ${n}`).join(' · ');
}

function Accordion({ id, title, count, summary, open, onToggle, children }: { id: string; title: string; count: number; summary: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  const panel = `picker-group-${id}`;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={onToggle}
        style={{ font: 'inherit', width: '100%', boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 12, minHeight: 60, padding: '0 16px 0 20px', border: '1px solid var(--fE5E5EA)', borderRadius: 16, background: open ? 'var(--bFAFAFA)' : 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', textAlign: 'left', cursor: 'pointer' }}
      >
        <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontSize: 16, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
          <span style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>{summary}</span>
        </span>
        <span style={chip}>{count}건</span>
        <ChevronDownIcon size={18} style={{ flex: 'none', color: 'var(--f6E6E73)', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .18s ease' }} />
      </button>
      {open && (
        <div id={panel} role="region" aria-label={`${title} 건 목록`} style={{ display: 'flex', flexDirection: 'column', gap: 8, margin: '8px 0 4px 14px' }}>
          {children}
        </div>
      )}
    </div>
  );
}

function BatchPickerModal({ onClose }: { onClose: () => void }) {
  const provider = useDataProvider();
  const { session } = useSession();
  const toast = useToast();
  const current = useSelectedBatch();
  const currentLinked = useSelectedLinked();
  const isAdmin = session?.role === 'admin';

  const [queue, setQueue] = useState<BatchQueue | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'done' | 'pre' | 'linked' | 'deleting'>('done');
  const [view, setView] = useState<'list' | 'group'>('list');
  const [openKeys, setOpenKeys] = useState<Set<string>>(() => new Set());
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<string | null>(current?.id ?? null);
  const [pickLinked, setPickLinked] = useState<string | null>(currentLinked?.companyId ?? null);
  const [rejecting, setRejecting] = useState<RejectTarget | null>(null);
  const [deleting, setDeleting] = useState<DataDeleteTarget | null>(null);

  const load = useCallback(async () => {
    if (!provider.getBatchQueue) {
      setQueue({ submitted: [], notSubmitted: [], deleting: [] });
      return;
    }
    setError('');
    try {
      setQueue(await provider.getBatchQueue());
    } catch {
      setError('목록을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.');
    }
  }, [provider]);

  useEffect(() => {
    void load();
  }, [load]);

  // 2026-11-18(수) [같은 이름의 테스트 파일을 저장소와 대조하도록] 검색이 회원사 이름 · 실행 번호에 더해 배치 ID · 파일 이름도 찾고, 업로드 중 탭에서도 되도록 수정
  const needle = q.trim().toLowerCase();
  const matches = (x: Item) => !needle || [x.company, x.runId, x.id, ...x.files].some((v) => v.toLowerCase().includes(needle));
  const submitted = (queue?.submitted ?? []).filter(matches);
  const pre = (queue?.notSubmitted ?? []).filter(matches);
  const deletingAll = queue?.deleting ?? [];
  const deletingRows = deletingAll.filter(matches);
  const chosen = queue?.submitted.find((x) => x.id === pick);
  const linkedAll = queue?.linked ?? [];
  const linked = linkedAll.filter((x) => !needle || [x.company, x.pipelineName].some((v) => v.toLowerCase().includes(needle)));
  const chosenLinked = linkedAll.find((x) => x.companyId === pickLinked);

  const select = () => {
    if (tab === 'linked') {
      if (!chosenLinked) return;
      setSelectedBatch(null);
      setSelectedLinked({ companyId: chosenLinked.companyId, company: chosenLinked.company, pipelineName: chosenLinked.pipelineName });
      toast.show(`${chosenLinked.company}을(를) 선택했어요`);
      onClose();
      return;
    }
    if (!chosen) return;
    setSelectedLinked(null);
    setSelectedBatch({ id: chosen.id, runId: chosen.runId, companyId: chosen.companyId, company: chosen.company });
    toast.show(`${chosen.company} 건을 처리해요`);
    onClose();
  };

  const afterReject = async (rejected: boolean) => {
    setRejecting(null);
    if (!rejected) return;
    if (rejecting && getSelectedBatch()?.id === rejecting.id) setSelectedBatch(null);
    if (rejecting && pick === rejecting.id) setPick(null);
    await load();
  };

  const changeView = (next: 'list' | 'group') => {
    setView(next);
    // 회원사별 보기로 바꾸면 지금 고른 건이 있는 회원사를 먼저 펼쳐 둔다
    if (next === 'group' && chosen) setOpenKeys((prev) => new Set(prev).add(chosen.companyId));
  };

  const toggleKey = (key: string) =>
    setOpenKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const tabBtn = (key: 'done' | 'pre' | 'linked' | 'deleting'): CSSProperties => ({
    font: 'inherit',
    height: 36,
    padding: '0 18px',
    border: 0,
    borderRadius: 9,
    fontSize: 14,
    cursor: 'pointer',
    background: tab === key ? 'var(--bFFFFFF)' : 'transparent',
    color: tab === key ? 'var(--f1D1D1F)' : 'var(--f6E6E73)',
    fontWeight: tab === key ? 600 : 500,
    boxShadow: tab === key ? '0 1px 3px rgba(0,0,0,.12)' : 'none',
  });

  const viewBtn = (key: 'list' | 'group'): CSSProperties => ({
    font: 'inherit',
    height: 28,
    padding: '0 12px',
    border: 0,
    borderRadius: 7,
    fontSize: 13,
    cursor: 'pointer',
    background: view === key ? 'var(--bFFFFFF)' : 'transparent',
    color: view === key ? 'var(--f1D1D1F)' : 'var(--f6E6E73)',
    fontWeight: view === key ? 600 : 500,
    boxShadow: view === key ? '0 1px 3px rgba(0,0,0,.12)' : 'none',
  });

  const rowProps = { isAdmin, onReject: setRejecting };
  const empty = (text: string) => <div style={{ fontSize: 14, color: 'var(--f6E6E73)', padding: '12px 2px' }}>{text}</div>;

  const doneGroups = groupByCompany(submitted);
  const preGroups = groupByCompany(pre);

  return (
    <>
      <Modal label="회원사 선택" width={720} radius={24} padding="28px" onClose={() => !rejecting && !deleting && onClose()}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <div style={{ fontSize: 22, fontWeight: 600, letterSpacing: -0.3 }}>처리할 회원사 선택</div>
            <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 4 }}>
              {tab === 'done' ? '업로드를 마친 회원사만 골라서 진행해요' : tab === 'deleting' ? '종료 후 데이터 삭제가 끝나지 않은 건이에요. 창을 닫아도 여기서 다시 볼 수 있어요' : tab === 'linked' ? '시스템 연동 회원사예요. 고르면 진행 현황에서 연동 데이터를 가져올 수 있어요' : (isAdmin ? '아직 업로드를 마치지 않은 건이에요. 진행할 수는 없고, 반려만 할 수 있어요' : '아직 업로드를 마치지 않은 건이에요. 진행할 수 없어요')}
            </div>
          </div>
          <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 10 }}>
            <div role="group" aria-label="보기 방식" style={{ display: 'inline-flex', gap: 2, padding: 3, borderRadius: 10, background: 'var(--bF2F2F4)' }}>
              <button type="button" aria-pressed={view === 'list'} onClick={() => changeView('list')} style={viewBtn('list')}>
                목록
              </button>
              <button type="button" aria-pressed={view === 'group'} onClick={() => changeView('group')} style={viewBtn('group')}>
                회원사별
              </button>
            </div>
            <button type="button" aria-label="닫기" onClick={onClose} style={{ flex: 'none', width: 36, height: 36, border: 0, borderRadius: 18, background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, cursor: 'pointer' }}>
              <CloseIcon size={16} />
            </button>
          </div>
        </div>

        <div role="tablist" aria-label="업로드 구분" style={{ display: 'inline-flex', gap: 4, padding: 4, borderRadius: 12, background: 'var(--bF2F2F4)', marginTop: 20 }}>
          <button type="button" role="tab" aria-selected={tab === 'done'} onClick={() => setTab('done')} style={tabBtn('done')}>
            업로드 완료{queue ? ` ${queue.submitted.length}` : ''}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'pre'} onClick={() => setTab('pre')} style={tabBtn('pre')}>
            업로드 중{queue ? ` ${queue.notSubmitted.length}` : ''}
          </button>
          {deletingAll.length > 0 && (
            <button type="button" role="tab" aria-selected={tab === 'deleting'} onClick={() => setTab('deleting')} style={tabBtn('deleting')}>
              삭제 중 {deletingAll.length}
            </button>
          )}
          {isAdmin && linkedAll.length > 0 && (
            <button type="button" role="tab" aria-selected={tab === 'linked'} onClick={() => setTab('linked')} style={tabBtn('linked')}>
              시스템 연동 {linkedAll.length}
            </button>
          )}
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 10, height: 44, boxSizing: 'border-box', marginTop: 16, padding: '0 14px', borderRadius: 12, background: 'var(--bF2F2F4)', color: 'var(--f6E6E73)' }}>
          <SearchIcon size={16} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="회원사 이름, 실행 번호, 배치 ID, 파일 이름으로 찾기"
            aria-label="건 찾기"
            style={{ flex: 1, minWidth: 0, border: 0, outline: 0, background: 'transparent', font: 'inherit', fontSize: 14, color: 'var(--f1D1D1F)' }}
          />
        </label>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 16, maxHeight: 'calc(100vh - 460px)', minHeight: 120, overflowY: 'auto' }}>
          {error && (
            <div role="alert" style={{ fontSize: 14, color: 'var(--danger)', padding: '12px 2px' }}>
              {error}{' '}
              <button type="button" onClick={() => void load()} style={{ font: 'inherit', fontSize: 14, fontWeight: 600, border: 0, background: 'none', color: 'var(--f1D1D1F)', textDecoration: 'underline', cursor: 'pointer' }}>
                다시 불러오기
              </button>
            </div>
          )}
          {!error && !queue && empty('목록을 불러오는 중이에요')}

          {queue && tab === 'done' && submitted.length === 0 && empty(needle ? '찾는 건이 없어요' : '업로드를 마친 회원사가 아직 없어요')}
          {queue && tab === 'done' && view === 'list' &&
            submitted.map((x) => <DoneRow key={x.id} x={x} on={pick === x.id} onPick={() => setPick(x.id)} grouped={false} {...rowProps} />)}
          {queue && tab === 'done' && view === 'group' &&
            doneGroups.map((g) => (
              <Accordion key={g.key} id={`done-${g.key}`} title={g.company} count={g.items.length} summary={stageSummary(g.items)} open={!!needle || openKeys.has(g.key)} onToggle={() => toggleKey(g.key)}>
                {g.items.map((x) => (
                  <DoneRow key={x.id} x={x} on={pick === x.id} onPick={() => setPick(x.id)} grouped {...rowProps} />
                ))}
              </Accordion>
            ))}

          {queue && tab === 'deleting' && deletingRows.length === 0 && empty(needle ? '찾는 건이 없어요' : '삭제 중인 건이 없어요')}
          {queue && tab === 'deleting' && deletingRows.map((x) => <DeletingRow key={x.id} x={x} canRetry={isAdmin} onOpen={() => setDeleting({ id: x.id, company: x.company })} />)}

          {queue && tab === 'linked' && linked.length === 0 && empty('찾는 회원사가 없어요')}
          {queue && tab === 'linked' && linked.map((x) => <LinkedRow key={x.companyId} x={x} on={pickLinked === x.companyId} onPick={() => setPickLinked(x.companyId)} />)}

          {queue && tab === 'pre' && pre.length === 0 && empty(needle ? '찾는 건이 없어요' : '업로드 중인 건이 없어요')}
          {queue && tab === 'pre' && view === 'list' && pre.map((x) => <PreRow key={x.id} x={x} grouped={false} {...rowProps} />)}
          {queue && tab === 'pre' && view === 'group' &&
            preGroups.map((g) => (
              <Accordion key={g.key} id={`pre-${g.key}`} title={g.company} count={g.items.length} summary={stageSummary(g.items)} open={!!needle || openKeys.has(g.key)} onToggle={() => toggleKey(g.key)}>
                {g.items.map((x) => (
                  <PreRow key={x.id} x={x} grouped {...rowProps} />
                ))}
              </Accordion>
            ))}
        </div>

        {tab === 'pre' || tab === 'deleting' ? (
          <>
            {isAdmin && tab === 'pre' && <p style={{ margin: '14px 2px 0', fontSize: 13, color: 'var(--f6E6E73)', lineHeight: 1.6 }}>적재 중인 건은 적재가 끝난 뒤에 반려할 수 있어요.</p>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 20 }}>
              <button type="button" onClick={onClose} style={ghost}>
                닫기
              </button>
            </div>
          </>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 24 }}>
            <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{tab === 'linked' ? '선택한 뒤 진행 현황에서 연동 데이터 가져오기를 눌러요' : '선택하면 그 회원사의 데이터만 보여요'}</span>
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" onClick={onClose} style={ghost}>
                닫기
              </button>
              <button type="button" onClick={select} disabled={tab === 'linked' ? !chosenLinked : !chosen} style={{ font: 'inherit', fontSize: 15, minHeight: 48, padding: '0 28px', borderRadius: 24, border: 0, background: (tab === 'linked' ? chosenLinked : chosen) ? 'var(--b1D1D1F)' : 'var(--bAEAEB2)', color: 'var(--fFFFFFF)', fontWeight: 600, cursor: (tab === 'linked' ? chosenLinked : chosen) ? 'pointer' : 'not-allowed' }}>
                선택하기
              </button>
            </div>
          </div>
        )}
      </Modal>
      {rejecting && <RejectDialog target={rejecting} onClose={(rejected) => void afterReject(rejected)} />}
      {deleting && (
        <DataDeleteDialog
          target={deleting}
          resume
          readOnly={!isAdmin}
          onClose={() => {
            setDeleting(null);
            void load();
          }}
        />
      )}
    </>
  );
}
