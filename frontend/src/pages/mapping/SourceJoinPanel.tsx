// 2026-11-28(Sat) [reviewer chooses the relationship] edit JOIN keys from the selected metadata schemas.
import { useEffect, useRef, useState } from 'react';
import { useConfirm } from '../../components/Confirm';
import type { createTargetConfirmApi, SourceJoinDesign, SourceJoinEdge, SourceJoinPlan } from '../../data/targetConfirm';
import { SourceMappingPanel } from './SourceMappingPanel';

type Source = SourceJoinDesign['sources'][number];
type EdgeDraft = Pick<SourceJoinEdge, 'kind' | 'cardinality'> & { basePosition: number; referencePosition: number };
const emptyEdge: EdgeDraft = { kind: 'LEFT', cardinality: 'N:1', basePosition: 0, referencePosition: 0 };

function sameType(a: Source['columns'][number], b: Source['columns'][number]) {
  return a.sourceDataType.toLowerCase() === b.sourceDataType.toLowerCase();
}

function suggestKeyPair(base: Source, reference: Source) {
  const matches = base.columns.flatMap(left => reference.columns
    .filter(right => right.name === left.name && sameType(left, right))
    .map(right => ({ name: left.name, basePosition: left.position, referencePosition: right.position })));
  return matches.length === 1 ? matches[0] : undefined;
}

export function SourceJoinPanel({ api, batchId, revision, onSaved }: {
  api: ReturnType<typeof createTargetConfirmApi>;
  batchId: string;
  revision: string;
  onSaved: (revision: string) => void;
}) {
  const confirm = useConfirm();
  const [design, setDesign] = useState<SourceJoinDesign>();
  const [baseFileId, setBaseFileId] = useState('');
  const [edges, setEdges] = useState<Record<string, EdgeDraft>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController>();
  const receipt = useRef<{ key: string; id: string }>();

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    setDesign(undefined);
    setError('');
    setLoading(true);
    void api.getSourceJoin(batchId, revision, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (result.batchId !== batchId || result.revision !== revision || result.sources.length < 2)
        throw new Error('선택한 원본과 타겟 판본을 확인할 수 없어요.');
      setDesign(result);
      setBaseFileId(result.join?.baseFileId ?? '');
      setEdges(Object.fromEntries((result.join?.edges ?? []).map(edge => [edge.referenceFileId, {
        kind: edge.kind, cardinality: edge.cardinality,
        basePosition: edge.baseKey.position, referencePosition: edge.referenceKey.position,
      }])));
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'JOIN 설정을 읽지 못했어요.');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api, batchId, revision]);

  const base = design?.sources.find(source => source.fileId === baseFileId);
  const references = base ? design?.sources.filter(source => source !== base) ?? [] : [];
  const planEdges = references.map(reference => {
    const draft = edges[reference.fileId];
    if (!draft || !base) return null;
    const left = base.columns.find(column => column.position === draft.basePosition);
    const right = reference.columns.find(column => column.position === draft.referencePosition);
    if (!left || !right || !sameType(left, right)) return null;
    return { referenceFileId: reference.fileId, kind: draft.kind, cardinality: draft.cardinality,
      baseKey: { name: left.name, position: left.position }, referenceKey: { name: right.name, position: right.position } };
  }).filter((edge): edge is SourceJoinEdge => edge !== null);
  const plan: SourceJoinPlan | null = base && planEdges.length > 0 && planEdges.length === references.length
    ? { schemaVersion: 'maps.source-join.v1', baseFileId: base.fileId, comparison: 'exact', edges: planEdges }
    : null;
  const samePlan = plan && design?.join && plan.baseFileId === design.join.baseFileId &&
    plan.edges.every((edge, index) => {
      const saved = design.join!.edges[index];
      return saved && edge.referenceFileId === saved.referenceFileId && edge.kind === saved.kind &&
        edge.cardinality === saved.cardinality && edge.baseKey.position === saved.baseKey.position &&
        edge.referenceKey.position === saved.referenceKey.position;
    });

  function updateEdge(fileId: string, update: Partial<EdgeDraft>) {
    setEdges(current => ({ ...current, [fileId]: { ...(current[fileId] ?? emptyEdge), ...update } }));
  }

  async function save() {
    const controller = request.current;
    if (!plan || samePlan || saving || !controller || controller.signal.aborted) return;
    if (!(await confirm({ title: 'JOIN 관계를 저장할까요?', message: '선택한 관계를 새 타겟 판본에 저장해요.',
      confirmLabel: '저장' })) || controller.signal.aborted) return;
    setSaving(true);
    setError('');
    const key = JSON.stringify([revision, plan]);
    if (receipt.current?.key !== key) receipt.current = { key, id: crypto.randomUUID() };
    try {
      const result = await api.saveSourceJoin(batchId, revision, receipt.current.id, plan, controller.signal);
      if (!controller.signal.aborted) onSaved(result.revision);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'JOIN 설정을 저장하지 못했어요.');
    } finally {
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  function keyOptions(source: Source) {
    return <><option value={0}>컬럼 선택</option>{source.columns.map(column =>
      <option key={column.position} value={column.position}>{column.name} · {column.sourceDataType}</option>)}</>;
  }

  return <><section className="maps-local-card" aria-label="원본 JOIN 설정" aria-busy={loading || saving}>
    <h3>원본 JOIN 설정</h3>
    {loading && <p role="status">선택한 원본 스키마를 확인하고 있어요.</p>}
    {error && <p role="alert">{error}</p>}
    {design && <fieldset disabled={saving}>
      <legend>연결 관계</legend>
      <label>기준 원본 <select value={baseFileId} onChange={event => {
        setBaseFileId(event.target.value);
        setEdges({});
      }}><option value="">파일 선택</option>{design.sources.map(source =>
        <option key={source.fileId} value={source.fileId}>{source.displayName}</option>)}</select></label>
      {base && references.map(reference => {
        const draft = edges[reference.fileId] ?? emptyEdge;
        const suggestion = suggestKeyPair(base, reference);
        return <fieldset key={reference.fileId}>
          <legend>{reference.displayName}</legend>
          <div className="am-unified-scope-grid">
            <label>기준 키 <select value={draft.basePosition}
              onChange={event => updateEdge(reference.fileId, { basePosition: Number(event.target.value) })}>
              {keyOptions(base)}</select></label>
            <label>참조 키 <select value={draft.referencePosition}
              onChange={event => updateEdge(reference.fileId, { referencePosition: Number(event.target.value) })}>
              {keyOptions(reference)}</select></label>
            <label>JOIN 유형 <select value={draft.kind}
              onChange={event => updateEdge(reference.fileId, { kind: event.target.value as EdgeDraft['kind'] })}>
              <option value="LEFT">LEFT · 기준 행 유지</option><option value="INNER">INNER · 일치 행만 유지</option>
            </select></label>
            <label>카디널리티 <select value={draft.cardinality}
              onChange={event => updateEdge(reference.fileId, { cardinality: event.target.value as EdgeDraft['cardinality'] })}>
              <option value="N:1">N:1</option><option value="1:1">1:1</option>
            </select></label>
          </div>
          {suggestion && <button type="button" className="maps-local-button" onClick={() => updateEdge(reference.fileId,
            { basePosition: suggestion.basePosition, referencePosition: suggestion.referencePosition })}>
            스키마 추천 적용 · {suggestion.name}</button>}
        </fieldset>;
      })}
      <p>키는 같은 자료형의 값을 그대로 비교해요. LEFT에서 일치하지 않는 참조 값은 NULL이에요.</p>
      {design.join && <p role="status">저장된 JOIN 판본 {revision}</p>}
      <button type="button" className="maps-local-button" disabled={!plan || !!samePlan}
        onClick={() => void save()}>{saving ? '저장 중…' : 'JOIN 관계 저장'}</button>
    </fieldset>}
  </section>
  {samePlan && design && <SourceMappingPanel api={api} design={design} onSaved={onSaved}/>}
  </>;
}
