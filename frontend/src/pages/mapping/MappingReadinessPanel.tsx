// 2026-11-22(일) [단계 이름을 프로파일링 리뷰로 바꿔서] 이동 버튼 문구 수정
// 2026-11-22(일) [용어를 한글 "타겟"으로 통일하려고] 화면 문구의 "Target 테이블"을 "타겟 테이블"로 수정
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDataProvider } from '../../data/DataProviderContext';
import { ROUTES } from '../../routes';
import { useSelectedBatch } from '../../session/selectedBatch';
import { AgentIcon } from '../aiLocal/AgentIcons';
import './mappingReadiness.css';

type State = 'complete' | 'incomplete' | 'unknown';
export type MappingReadiness = { batchId: string; standardization: { state: State; reason: string };
  dq: { state: State; reason: string }; canEnter: boolean };
const labels: Record<State, string> = { complete: '완료', incomplete: '미완료', unknown: '확인 불가' };
const descriptions: Record<string, string> = {
  // 2026-11-23(월) [타겟 확정 기록으로 표준화를 판단해서] 확정 여부 문구 추가
  target_confirmed: 'Target 설계를 확정했어요.',
  target_not_confirmed: 'Target 설계를 아직 확정하지 않았어요.',
  target_document_unverified: '서버에 저장된 Target 확정 문서와 현재 판본을 확인하지 못했어요.',
  silver_evidence_verified: '현재 DQ 결과의 Silver 적재 이력을 확인했어요.',
  silver_history_unavailable: 'Silver 적재 이력을 확인하지 못했어요.',
  silver_history_batch_mismatch: 'Silver 적재 이력이 현재 배치와 일치하지 않아요.',
  silver_not_completed: 'Silver 적재가 아직 완료되지 않았어요.',
  silver_snapshot_unavailable: 'Silver 스냅샷, Delta 판본 또는 적재 행 수를 확인하지 못했어요.',
  silver_copy_not_completed: 'Silver 복사가 완료되지 않았어요.',
  silver_dq_run_mismatch: 'Silver 적재와 현재 DQ 실행 판본이 일치하지 않아요.',
  dq_run_unavailable: '현재 DQ 실행 상태를 확인하지 못했어요.',
  dq_evidence_unavailable: '현재 DQ 결과 또는 Source 메타데이터를 확인하지 못했어요.',
  dq_lookup_failed: 'DQ·Silver 상태 조회에 실패했어요. 다시 확인해 주세요.',
  dq_run_lookup_failed: 'Fabric DQ 실행 상태를 조회하지 못했어요.',
  dq_source_lookup_failed: '현재 배치의 원본 테이블을 조회하지 못했어요.',
  dq_history_lookup_failed: 'DQ 실행 이력을 조회하지 못했어요.',
  silver_history_lookup_failed: 'Silver 적재 이력을 조회하지 못했어요.',
  dq_review_lookup_failed: '현재 배치의 DQ 검토 기록을 조회하지 못했어요.',
  unavailable: '서버 상태 조회에 실패했어요. 다시 확인하고 있어요.',
  standardization_evidence_unavailable: '현재 Source 판본에 연결된 서버 표준화 확정 증거가 없어요.',
  dq_not_started: '현재 배치의 DQ를 시작하지 않았어요.',
  dq_not_completed: '현재 배치의 DQ가 아직 끝나지 않았어요.',
  dq_review_not_completed: '현재 결과의 파일별 DQ 리뷰가 끝나지 않았어요.',
  dq_source_revision_unverified: 'DQ 결과와 현재 Source 판본이 같은지 입증할 수 없어요.',
  dq_run_revision_unverified: '현재 실행에 대응하는 DQ 결과 판본을 확인할 수 없어요.',
  batch_revision_changed: '조회 중 배치 실행 판본이 바뀌었어요.',
  loading: '서버 상태를 확인하고 있어요.',
  no_batch: '처리할 회원사와 배치를 먼저 선택하세요.',
};
const unknown = (reason: string) => ({ state: 'unknown' as const, reason });
const isComplete = (value: MappingReadiness | null) =>
  value?.canEnter === true && value.standardization.state === 'complete' && value.dq.state === 'complete';

export function MappingReadinessPanel({ targetLabel, onEnter, onPreviewEnter }: {
  targetLabel?: string;
  onEnter: (batchId: string) => void;
  onPreviewEnter?: () => void;
}) {
  const batch = useSelectedBatch();
  const batchId = batch?.id;
  const read = useDataProvider().getMappingReadiness;
  const [entry, setEntry] = useState<MappingReadiness | null>(null);
  const [pending, setPending] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [assumeDqForPreview, setAssumeDqForPreview] = useState(false);
  const canDemoPreview = import.meta.env.MODE === 'development' && !!onPreviewEnter;
  const [requestedBatch, setRequestedBatch] = useState<string>();
  const active = useRef<AbortController>();
  const result = entry?.batchId === batchId ? entry : null;
  const busy = !!batchId && (pending || requestedBatch !== batchId) && !!read;
  useEffect(() => {
    setAssumeDqForPreview(false);
    setEntry(null);
    setRequestedBatch(batchId);
    if (!batchId || !read) {
      setPending(false);
      return;
    }
    const selectedId = batchId;
    const readStatus = read;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;

    async function refresh() {
      if (disposed) return;
      const controller = new AbortController();
      active.current = controller;
      setPending(true);
      let complete = false;
      try {
        const value = await readStatus(selectedId, controller.signal);
        if (disposed || controller.signal.aborted) return;
        setEntry(value.batchId === selectedId ? value : null);
        complete = value.batchId === selectedId && isComplete(value);
      } catch {
        if (!disposed && !controller.signal.aborted) setEntry(null);
      } finally {
        if (!disposed && !controller.signal.aborted) {
          setPending(false);
          // Bound background reads and avoid overlapping requests.
          if (!complete && ++attempts < 8) {
            timer = setTimeout(() => { void refresh(); }, 15000);
          }
        }
      }
    }
    void refresh();
    return () => {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      active.current?.abort();
    };
  }, [batchId, read, refreshKey]);

  async function enter() {
    if (!batchId || !read || busy || !isComplete(result)) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    try {
      const next = await read(batchId, controller.signal);
      if (controller.signal.aborted) return;
      setEntry(next);
      if (next.batchId === batchId && isComplete(next)) onEnter(batchId);
      else setRefreshKey(value => value + 1);
    } catch {
      if (!controller.signal.aborted) {
        setEntry(null);
        setRefreshKey(value => value + 1);
      }
    }
    finally { if (!controller.signal.aborted) setPending(false); }
  }

  const fallback = unknown(!batchId ? 'no_batch' : busy ? 'loading' : 'unavailable');
  const items = [
    { key: 'standardization', title: '타겟 설계 완료', check: result?.standardization ?? fallback, path: ROUTES.aiTargetPreview, button: 'Target 설계로' },
    { key: 'dq', title: 'DQ·Silver 완료', check: result?.dq ?? fallback, path: ROUTES.dqReview, button: '프로파일링 리뷰로' },
  ] as const;
  return <>
    <section className="maps-local-card" aria-label="매핑할 타겟 테이블">
      <div className="am-target-picker-label">매핑할 타겟 테이블</div>
      <div className="am-target-picker"><div className="am-target-picker-current">
        <span className="am-target-picker-caption">현재 검토 대상</span>
        <strong>{targetLabel ?? (result?.standardization.state === 'complete' ? '서버 Target 확정 완료' : '서버 Target 확인 전')}</strong>
      </div></div>
      <p>서버에서 타겟 설계 확정과 DQ·Silver 완료를 확인하면 AI 매핑을 시작할 수 있습니다. 시작하면 확정 타겟을 기준으로 AI 추천을 준비합니다. Azure 모델 호출 비용이 발생할 수 있으며 원본 데이터 행은 전송하지 않습니다.</p>
    </section>
    <section className="am-gate" aria-label="매핑 시작 조건" aria-busy={busy}>
      {items.map(item => <div key={item.key} className={`am-gate-card${item.check.state === 'complete' ? ' done' : ''}`}>
        <span className="am-gate-icon"><AgentIcon name={item.check.state === 'complete' ? 'check' : 'lock'} size={20} /></span>
        <div className="am-gate-text">
          <span className="am-gate-state">{labels[item.check.state]}</span><strong>{item.title}</strong>
          <span>{descriptions[item.check.reason] ?? '현재 배치의 서버 증거를 확인할 수 없어요.'}</span>
        </div>
        <div className="am-gate-actions"><Link to={item.path}>{item.button}</Link></div>
      </div>)}
      <div className={`am-gate-result${isComplete(result) && !busy ? ' done' : ''}`}>
        <strong>{isComplete(result) && !busy ? '진입 가능' : '진입 제한'}</strong>
        <button type="button" disabled={busy || !batchId || !read} onClick={() => setRefreshKey(value => value + 1)}>상태 새로고침</button>
        <button type="button" disabled={busy || !isComplete(result)} onClick={() => void enter()}>AI 매핑 시작</button>
      </div>
    </section>
    {canDemoPreview && <section className="maps-local-card" aria-label="DEV 시연용 DQ 가정" style={{ marginTop: 16 }}>
      <h3>DEV 시연 · DQ 완료 가정 <span className="am-demo-badge">읽기 전용</span></h3>
      <p>실제 DQ 상태와 표준화 확정 상태는 위에 표시된 서버 조회 결과를 유지합니다. 아래 선택은 운영 완료 판정을 변경하지 않습니다.</p>
      <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBlock: 12 }}>
        <input type="checkbox" checked={assumeDqForPreview}
          onChange={event => setAssumeDqForPreview(event.target.checked)} />
        <span>시연을 위해 DQ 완료를 가정합니다. 승인·저장·Gold 반영은 수행하지 않습니다.</span>
      </label>
      <button type="button" className="maps-local-button dark"
        disabled={!assumeDqForPreview || busy} onClick={() => onPreviewEnter?.()}>
        읽기 전용 AI 매핑 미리보기 시작
      </button>
      <p role="status">이 기능은 DEV 개발 빌드의 관리자 CSV 분석 결과에서만 사용할 수 있습니다.</p>
    </section>}
  </>;
}
