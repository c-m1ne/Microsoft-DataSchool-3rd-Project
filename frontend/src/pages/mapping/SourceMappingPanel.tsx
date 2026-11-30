// 2026-11-28(Sat) [mapping approval pins the selected Silver files] review each target column with its file and ordinal.
import { useEffect, useRef, useState } from 'react';
import { useConfirm } from '../../components/Confirm';
import { useDevAiFlow } from '../aiLocal/DevAiFlow';
import type { createTargetConfirmApi, JoinAiSuggestion, MultiSourceMappingRule, SourceJoinDesign } from '../../data/targetConfirm';
import { MappingExecutionPanel } from './MappingExecutionPanel';

type Column = SourceJoinDesign['targetColumns'][number];
type Draft = { fileId: string; position: number; operation: string; argument: string };
const blank: Draft = { fileId: '', position: 0, operation: '', argument: '' };
const operationLabels: Record<string, string> = { identity: '문자열 그대로 복사', cast: '숫자 변환',
  parse_date: '날짜 파싱', parse_timestamp: '날짜·시간 파싱', parse_boolean: '불리언 값 매핑' };

function defaultOperation(type: string | null) {
  const physical = type ?? '';
  if (/^(TEXT|STRING|(?:NVARCHAR|VARCHAR2?)\(\d+\))$/.test(physical)) return 'identity';
  if (/^(BIGINT|LONG|INTEGER|INT|DOUBLE)$/.test(physical)) return 'cast';
  if (physical === 'DATE') return 'parse_date';
  if (physical === 'DATETIME' || physical === 'TIMESTAMP') return 'parse_timestamp';
  if (physical === 'BOOL' || physical === 'BIT' || physical === 'BOOLEAN') return 'parse_boolean';
  return '';
}

function argumentText(rule: MultiSourceMappingRule) {
  if (typeof rule.args.sourceFormat === 'string') return rule.args.sourceFormat;
  return rule.args.valueMap ? JSON.stringify(rule.args.valueMap) : '';
}

export function SourceMappingPanel({ api, design, onSaved }: {
  api: ReturnType<typeof createTargetConfirmApi>;
  design: SourceJoinDesign;
  onSaved: (revision: string) => void;
}) {
  const { batchId, revision, join } = design;
  const { getMappingContexts } = useDevAiFlow();
  const confirm = useConfirm();
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => Object.fromEntries((design.mappings ?? []).map(rule =>
    [rule.targetColumnId, { fileId: rule.fileId ?? '', position: rule.source?.position ?? 0,
      operation: rule.operation, argument: argumentText(rule) }])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiSuggestions, setAiSuggestions] = useState<JoinAiSuggestion[] | null>(null);
  const [aiRetry, setAiRetry] = useState(0);
  const [deliveryRefresh, setDeliveryRefresh] = useState(0);
  const [executing, setExecuting] = useState(false);
  const request = useRef<AbortController>();
  const receipt = useRef<{ key: string; id: string }>();
  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    setAiSuggestions(null);
    setAiError('');
    if (!join || !design.silverReady || !design.isActive || design.mappings !== null) {
      setAiBusy(false);
      return;
    }
    const controller = new AbortController();
    setAiBusy(true);
    void api.recommendSourceJoin(batchId, revision, controller.signal,
      getMappingContexts(batchId, design.sources.map(source => source.fileId))).then(result => {
      if (controller.signal.aborted) return;
      if (result.batchId !== batchId || result.revision !== revision || result.modelUsed !== true ||
          result.executionAllowed !== false || !Array.isArray(result.suggestions) ||
          result.suggestions.length !== design.targetColumns.length ||
          new Set(result.suggestions.map(s => s.targetColumnId)).size !== result.suggestions.length ||
          !result.suggestions.every(s => design.targetColumns.some(t => t.id === s.targetColumnId) &&
            typeof s.reason === 'string' && s.reason.length <= 160 &&
            (s.fileId === null ? s.position === null : design.sources.some(f => f.fileId === s.fileId &&
              f.columns.some(c => c.position === s.position)))))
        throw new Error('AI 추천의 원본과 타겟 판본을 검증하지 못했어요.');
      setAiSuggestions(result.suggestions);
    }).catch(reason => {
      if (!controller.signal.aborted) setAiError(reason instanceof Error ? reason.message : 'AI 추천에 실패했어요.');
    }).finally(() => {
      if (!controller.signal.aborted) setAiBusy(false);
    });
    return () => controller.abort();
  }, [api, batchId, revision, join, design, aiRetry]);

  function update(id: string, value: Partial<Draft>) {
    setDrafts(current => ({ ...current, [id]: { ...(current[id] ?? blank), ...value } }));
  }

  const rules = design.targetColumns.map((target): MultiSourceMappingRule | null => {
    const draft = drafts[target.id] ?? blank;
    if (draft.operation === 'exclude' && !target.primaryKey)
      return { targetColumnId: target.id, fileId: null, source: null, operation: 'exclude', args: {} };
    const source = design.sources.find(item => item.fileId === draft.fileId)?.columns.find(item => item.position === draft.position);
    if (!source || !draft.operation || draft.operation !== defaultOperation(target.dataType)) return null;
    const args: Record<string, unknown> = {};
    if (draft.operation === 'parse_date' || draft.operation === 'parse_timestamp') {
      if (!draft.argument.trim()) return null;
      args.sourceFormat = draft.argument.trim();
    }
    if (draft.operation === 'parse_boolean') {
      try {
        const map = JSON.parse(draft.argument);
        if (!map || typeof map !== 'object' || Array.isArray(map) || !Object.keys(map).length ||
            Object.entries(map).some(([key, value]) => !key || key !== key.trim() || typeof value !== 'boolean')) return null;
        args.valueMap = map;
      } catch { return null; }
    }
    return { targetColumnId: target.id, fileId: draft.fileId, source: { position: source.position, name: source.name },
      operation: draft.operation, args };
  });
  const completeRules = rules.filter((rule): rule is MultiSourceMappingRule => rule !== null);
  const sameMappings = design.mappingCurrent && completeRules.length === design.targetColumns.length && completeRules.every(rule => {
    const saved = design.mappings?.find(mapping => mapping.targetColumnId === rule.targetColumnId);
    return saved && saved.operation === rule.operation && saved.fileId === rule.fileId &&
      saved.source?.position === rule.source?.position && saved.source?.name === rule.source?.name &&
      JSON.stringify(saved.args) === JSON.stringify(rule.args);
  });

  function applyProvenance(target: Column) {
    const binding = design.provenance.find(row => row.targetColumnId === target.id);
    if (binding) update(target.id, { fileId: binding.fileId, position: binding.sourceColumnPosition,
      operation: defaultOperation(target.dataType), argument: '' });
  }

  async function save() {
    if (!join || busy || !design.silverReady || sameMappings || completeRules.length !== design.targetColumns.length) return;
    if (!(await confirm({ title: '통합 매핑을 승인할까요?', message: '컬럼 연결과 변환 규칙, 선택 원본의 Silver 판본을 새 타겟 판본에 저장해요.',
      confirmLabel: '매핑 승인' }))) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    const key = JSON.stringify([revision, completeRules]);
    if (receipt.current?.key !== key) receipt.current = { key, id: crypto.randomUUID() };
    try {
      const result = await api.saveSourceJoin(batchId, revision, receipt.current.id, join, controller.signal, completeRules);
      if (!controller.signal.aborted) onSaved(result.revision);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '매핑을 저장하지 못했어요.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function activate() {
    setBusy(true);
    setError('');
    const controller = new AbortController();
    request.current = controller;
    try {
      await api.selectRevision(batchId, revision, controller.signal);
      if (!controller.signal.aborted) onSaved(revision);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '실행 타겟을 선택하지 못했어요.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function publish() {
    setBusy(true);
    setError('');
    const controller = new AbortController();
    request.current = controller;
    try {
      await api.publishSourceMapping(batchId, revision, controller.signal);
      if (!controller.signal.aborted) setDeliveryRefresh(value => value + 1);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'OneLake 전달을 확인하지 못했어요.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section className="maps-local-card" aria-label="통합 컬럼 매핑">
    <h3>통합 컬럼 매핑</h3>
    <p>{!design.silverReady ? '선택한 모든 원본의 최신 DQ와 Silver 적재가 확인돼야 매핑을 승인할 수 있어요.'
      : design.mappingCurrent ? '현재 Silver 판본으로 승인한 매핑이 있어요.' : '추천 또는 직접 선택한 컬럼과 변환을 검토해 주세요.'}</p>
    {aiBusy && <p role="status">AI가 매핑을 추천 중입니다...</p>}
    {aiError && <p role="alert">{aiError}</p>}
    {aiSuggestions && <p role="status">Azure OpenAI 추천 · 검토 전 후보</p>}
    {join && design.silverReady && design.isActive && design.mappings === null &&
      <button type="button" className="maps-local-button" disabled={aiBusy || busy || executing}
        onClick={() => setAiRetry(value => value + 1)}>AI 추천 다시 시도</button>}
    <fieldset disabled={busy || executing || aiBusy}>
      <legend>타겟 컬럼별 원본과 변환</legend>
      <div className="mt-tablewrap"><table className="mt-table">
        <thead><tr><th>타겟 컬럼</th><th>원본 파일</th><th>원본 컬럼</th><th>변환</th><th>검토</th></tr></thead>
        <tbody>{design.targetColumns.map((target, index) => {
          const draft = drafts[target.id] ?? blank;
          const ai = aiSuggestions?.find(item => item.targetColumnId === target.id);
          const aiFile = design.sources.find(item => item.fileId === ai?.fileId);
          const aiColumn = aiFile?.columns.find(item => item.position === ai?.position);
          const operation = defaultOperation(target.dataType);
          const source = design.sources.find(item => item.fileId === draft.fileId);
          const suggested = design.provenance.find(row => row.targetColumnId === target.id);
          const basis = design.sources.find(item => item.fileId === suggested?.fileId);
          const field = basis?.columns.find(item => item.position === suggested?.sourceColumnPosition);
          return <tr key={target.id}>
            <th scope="row">{target.name}{target.primaryKey && ' · PK'}<br/>{target.dataType}</th>
            <td><select aria-label={`${target.name} 원본 파일`} value={draft.fileId} disabled={draft.operation === 'exclude'}
              onChange={event => update(target.id, { fileId: event.target.value, position: 0 })}>
              <option value="">파일 선택</option>
              {design.sources.map(item => <option key={item.fileId} value={item.fileId}>{item.displayName}</option>)}
            </select></td>
            <td><select aria-label={`${target.name} 원본 컬럼`} value={draft.position} disabled={!source || draft.operation === 'exclude'}
              onChange={event => update(target.id, { position: Number(event.target.value) })}>
              <option value={0}>컬럼 선택</option>
              {source?.columns.map(column => <option key={column.position} value={column.position}>{column.name}</option>)}
            </select></td>
            <td><select aria-label={`${target.name} 변환`} value={draft.operation}
              onChange={event => update(target.id, { operation: event.target.value, argument: '' })}>
              <option value="">{operation ? '변환 선택' : '지원하는 변환 없음'}</option>
              {operation && <option value={operation}>{operationLabels[operation]}</option>}
              {!target.primaryKey && <option value="exclude">이행 제외</option>}
            </select>
            {(draft.operation === 'parse_date' || draft.operation === 'parse_timestamp' || draft.operation === 'parse_boolean') &&
              <input className="mt-cell-input" aria-label={`${target.name} 변환 인수`} value={draft.argument}
                onChange={event => update(target.id, { argument: event.target.value })}
                placeholder={draft.operation === 'parse_boolean' ? '{"Y":true,"N":false}' : 'yyyy-MM-dd'}/>}</td>
            <td>{rules[index] ? '검토 가능' : '설정 필요'}
              {ai && <p>{aiColumn ? `AI 후보 · ${aiFile?.displayName} · ${aiColumn.name}` : 'AI 판단 보류'} · {ai.reason}</p>}
              {aiFile && aiColumn && operation && <button type="button" className="maps-local-button"
                onClick={() => update(target.id, { fileId: aiFile.fileId, position: aiColumn.position,
                  operation, argument: '' })}>AI 후보 적용</button>}
              {field && <button type="button" className="maps-local-button" onClick={() => applyProvenance(target)}
                title={`설계 출처 · ${basis!.displayName} · ${field.name}`}>설계 출처 적용</button>}</td>
          </tr>;
        })}</tbody>
      </table></div>
      <button type="button" className="maps-local-button dark"
        disabled={!design.silverReady || sameMappings || completeRules.length !== design.targetColumns.length}
        onClick={() => void save()}>통합 매핑 승인</button>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {design.mappingCurrent && !design.isActive && <button type="button" className="maps-local-button" disabled={busy}
      onClick={() => void activate()}>이 판본을 실행 대상으로 선택</button>}
    {design.mappingCurrent && !design.executionEnabled && <p role="status">이 환경에서 다중 원본 실행이 아직 활성화되지 않았어요.</p>}
    {design.mappingCurrent && design.isActive && design.executionEnabled && <>
      <button type="button" className="maps-local-button" disabled={busy || executing || !sameMappings}
        onClick={() => void publish()}>타겟모델·매핑 저장</button>
      {deliveryRefresh > 0 && <p role="status">OneLake에 저장한 타겟모델과 매핑을 확인했어요.</p>}
      <MappingExecutionPanel batchId={batchId} targetVersion={revision} reviewKey={revision} deliveryRefresh={deliveryRefresh}
        onWorkingChange={setExecuting}
        disabled={busy || !sameMappings} verifyReview={async () => {
          const current = await api.getSourceJoin(batchId, revision, new AbortController().signal);
          return current.batchId === batchId && current.revision === revision && current.isActive &&
            current.executionEnabled && current.mappingCurrent;
        }}/></>}
  </section>;
}
