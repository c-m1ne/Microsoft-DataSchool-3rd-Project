// 2026-11-22(일) [용어를 한글 "타겟"으로 통일하려고] 화면 문구의 "Target 테이블"을 "타겟 테이블"로 수정
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AgentSplitLayout } from '../../components/AgentSplitLayout';
import { ROUTES } from '../../routes';
import { useDataProvider } from '../../data/DataProviderContext';
import { buildTargetConfirmBody, type TargetState } from '../../data/targetConfirm';
import { useSelectedBatch } from '../../session/selectedBatch';
import { canMarkDevE2eTarget } from './devE2eTargetGate';
import { DirectCsvAssistantPanel } from './DirectCsvAssistantPanel';
import { useDirectCsvSession } from './DirectCsvSession';
import '../aiLocal/aiLocal.css';
import { PageHeading, TargetBranchNav, StatusChip } from '../aiLocal/DevTargetLayout';
import './targetDesign.css';

const outputTypes = {
  string: 'NVARCHAR(MAX)', integer: 'BIGINT', decimal: 'DECIMAL(38, 10)',
  boolean: 'BIT', date: 'DATE', datetime: 'DATETIME2',
} as const;
const sqlName = /^[A-Za-z][A-Za-z0-9_]{0,127}$/;
const tabs = [['table', '전체 테이블'], ['json', 'JSON'], ['sql', 'SQL DDL']] as const;

export function TargetFinalReviewPage() {
  const { preview, workspace, drafts, rememberDraft, openDraft } = useDirectCsvSession();
  const [tab, setTab] = useState<(typeof tabs)[number][0]>('table');
  const [notice, setNotice] = useState('');
  // 2026-11-23(월) [전체 Target 설계 완료 버튼을 서버 확정에 연결하려고] 확정 상태 조회와 확정 요청 추가
  const provider = useDataProvider();
  const batchId = useSelectedBatch()?.id;
  const [target, setTarget] = useState<TargetState>();
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  useEffect(() => {
    setTarget(undefined);
    if (!batchId || !provider.getTargetState) return;
    const controller = new AbortController();
    provider.getTargetState(batchId, controller.signal).then(setTarget, () => {});
    return () => controller.abort();
  }, [batchId, provider]);
  const confirmed = target?.state === 'confirmed';
  const canConfirm = !!provider.confirmTarget && !!batchId && !confirmed && !confirming &&
    drafts.length > 0 && drafts.every(row => canMarkDevE2eTarget(row, batchId));
  async function confirmAll() {
    if (!provider.confirmTarget || !batchId || !canConfirm) return;
    setConfirming(true); setConfirmError('');
    try {
      const done = await provider.confirmTarget(batchId, await buildTargetConfirmBody(drafts));
      setTarget({ state: 'confirmed', revision: done.revision, structureFingerprint: done.structureFingerprint, confirmedAt: new Date().toISOString(), confirmedBy: '' });
    } catch (e) { setConfirmError(e instanceof Error ? e.message : '타겟을 확정하지 못했어요.'); }
    finally { setConfirming(false); }
  }
  const draft = preview?.targetDraft;
  const title = workspace?.logicalName.trim() || '미확정 Target';
  const physical = workspace?.physicalName.trim() || '';
  const columns = draft?.columns.map(column => {
    const source = preview?.standardization.find(item => item.id === column.sourceId);
    // 2026-11-23(월) [Source 없는 컬럼은 sourceId가 null이라 타입 검사가 실패해서] null이면 후보 찾기를 건너뛰도록 수정
    const chosen = source?.candidates.find(item => item.id === (column.sourceId ? workspace?.fields[column.sourceId]?.candidateId : undefined));
    const target = preview?.mapping?.targets.find(item => item.id === column.id);
    return { ...column, sourceName: source?.sourceName ?? '', standard: chosen?.logicalName ?? null,
      version: chosen?.version ?? null, mappingStatus: target?.status ?? null };
  }) ?? [];
  const json = JSON.stringify({ confirmed: false, revision: preview?.revision, logicalName: title,
    physicalName: physical || null, columns }, null, 2);
  const ddl = sqlName.test(physical) && columns.length && columns.every(row => sqlName.test(row.name) && Object.prototype.hasOwnProperty.call(outputTypes, row.type))
    ? `-- 검토용 예시: 실제 DB에서 실행하지 않은 DDL입니다.\nCREATE TABLE [${physical}] (\n${columns
      .map(row => `  [${row.name}] ${outputTypes[row.type as keyof typeof outputTypes]}`).join(',\n')}\n);`
    : '';
  const output = tab === 'json' ? json : ddl;
  function download() {
    if (!output) return;
    const url = URL.createObjectURL(new Blob([output], { type: tab === 'json' ? 'application/json' : 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${sqlName.test(physical) ? physical : 'target-preview'}.${tab}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  return <main className="maps-local-page maps-dev-target">
    <TargetBranchNav />
    <PageHeading number="최종 검토 · 타겟 설계 분기" title="최종 타겟 테이블 검토"
      subtitle="서버가 생성한 초안의 컬럼·원본·판본을 확인합니다."
      right={<Link to={ROUTES.aiTargetPreview} className="maps-local-button link">← Target 설계로</Link>} />
    {draft && <section className="maps-local-card maps-local-finish" aria-label="Target 설계 상태">
      <div><strong>타겟 테이블을 검토하세요</strong><span>{title} · 컬럼 {columns.length}개</span></div>
      {confirmed ? <StatusChip tone="green">서버에 확정됨</StatusChip> : <StatusChip tone="orange">미확정 · 미저장</StatusChip>}
    </section>}
    <section className="maps-local-card maps-local-design-completion" aria-label="누적 Target 목록">
      <strong>세션 Target 검토 목록 {drafts.length}개</strong>
      <div className="maps-local-saved-designs">{drafts.map(item => <button key={item.preview.previewId}
        type="button" className="maps-local-button" onClick={() => { openDraft(item); setTab('table'); }}>
        {item.workspace.logicalName || item.workspace.physicalName || '미확정 Target'} · 미저장</button>)}</div>
      <div className="maps-local-actions wrap">
        <button type="button" className="maps-local-button" disabled={!draft || !workspace || drafts.some(row => row.preview.previewId === preview?.previewId)}
          onClick={() => rememberDraft()}>현재 초안을 검토 목록에 추가</button>
        <Link to={ROUTES.aiTargetPreview} className="maps-local-button">타겟테이블 추가하기</Link>
        <button type="button" className="maps-local-button dark" disabled={!canConfirm} onClick={confirmAll}>
          {confirmed ? '전체 Target 설계 확정됨' : confirming ? '확정하는 중…' : provider.confirmTarget ? '전체 Target 설계 완료' : '전체 Target 설계 완료 · 미연동'}</button>
        <Link to={ROUTES.aiMappingErd} className="maps-local-button">누적 ERD 보기</Link>
      </div>
      {confirmError && <p role="alert" className="maps-local-alert">{confirmError}</p>}
      {confirmed && <p role="status">타겟을 확정했어요. 판본 {target.revision}</p>}
      {!confirmed && provider.confirmTarget && !canConfirm && !confirming &&
        <p className="maps-local-secondary">모든 초안의 컬럼을 검토하고 검토 목록에 추가하면 확정할 수 있어요.</p>}
    </section>
    {!preview || !draft ? <p role="status">검토할 Target 초안이 없어요. Target 설계에서 CSV를 분석하고 초안을 생성해 주세요.</p> :
      <AgentSplitLayout storageKey="target" defaultAgentWidth={400}
        agent={<DirectCsvAssistantPanel key={preview.previewId} result={preview} />}>
        <section className="maps-local-card" aria-label="Target 전체 결과">
          <div className="maps-target-summary">
            <div><strong>{title}</strong><p>{physical || '물리명 미지정'} · 전체 {columns.length}개 컬럼</p></div>
            <span className="maps-target-pill">미확정 · 미저장</span>
          </div>
          <div className="maps-local-tabs" role="group" aria-label="최종 Target 출력 형식">
            {tabs.map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key} className={tab === key ? 'active' : ''}
              onClick={() => { setTab(key); setNotice(''); }}>{label}</button>)}
          </div>
          {tab === 'table' ? <div className="maps-local-report-table"><table className="maps-target-table">
            <thead><tr><th>업무 용어 / 물리명</th><th>자료형</th><th>원본 및 판본</th><th>상태</th></tr></thead>
            <tbody>{columns.map(row => <tr key={row.id}>
              <td><strong>{row.standard ?? '표준 용어 없음'}</strong><br /><code>{row.name}</code></td>
              <td>{row.type}</td><td>{row.sourceName || '원본 없음'}{row.version && <><br />{row.version}</>}</td>
              <td>미확정</td>
            </tr>)}</tbody>
          </table></div> : <>
            {output ? <pre aria-label={tab === 'sql' ? '전체 Target SQL DDL' : '전체 Target JSON'}>{output}</pre>
              : <p role="status">DDL 미리보기를 보려면 Target 설계에서 유효한 테이블 물리명을 입력하세요.</p>}
            <div className="maps-target-operation">
              <button type="button" className="maps-local-button" disabled={!output} onClick={async () => {
                try { await navigator.clipboard.writeText(output); setNotice('복사했습니다.'); }
                catch { setNotice('복사 권한을 확인해 주세요.'); }
              }}>복사</button>
              <button type="button" className="maps-local-button" disabled={!output} onClick={download}>다운로드</button>
              {notice && <span role="status">{notice}</span>}
            </div>
          </>}
          <footer className="maps-target-next">
            <span>{confirmed ? '전체 확정 완료' : provider.confirmTarget ? '전체 확정 전' : '설계 저장 및 전체 확정 · 미연동'}</span>
            <Link to={ROUTES.aiMapping} className="maps-local-button maps-target-primary">읽기 전용 AI 매핑</Link>
          </footer>
        </section>
      </AgentSplitLayout>}
  </main>;
}
