// 2026-11-04(수) [화면설계서 SCR-010 · POP-002 · POP-003 · POP-007 구현]으로 Gold 화면(검증 보고서 · 반영 · 내보내기 · 내려받기) 추가
// 2026-11-25(수) [Gold 파이프라인 연동 전에 화면 구성을 확인하려고] 워크플로 미리보기 버튼과 내보낼 범위(조건 지정) · 파일 정보 · 격리 토글 추가
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EmptyStage, INBOX_ICON } from '../../components/EmptyStage';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { ViewerBanner } from '../../components/ViewerBanner';
import { DataProviderRoot, useDataProvider } from '../../data/DataProviderContext';
import { GoldLoadPanel } from './GoldLoadPanel';
import { createGoldPreview, type GoldPreviewControl } from '../../data/goldPreview';
import type { ExportTarget, GoldResult } from '../../data/types';
import { StageFrame } from '../../layout/StageFrame';
import { stageSteps } from '../../layout/stageSteps';
import { ROUTES } from '../../routes';
import { useSession } from '../../session/SessionContext';
import { useDirectCsvSession } from '../ai/DirectCsvSession';
import { FinishedPage } from '../finished/FinishedPage';
import { targetOutputNames } from '../aiLocal/targetOutputNames';

const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
const card = { background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '18px 24px' } as const;
const n = (v: number) => v.toLocaleString('ko-KR');

const btn = (primary: boolean, enabled: boolean) => ({ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: primary ? (enabled ? 'var(--b1D1D1F)' : 'var(--bAEAEB2)') : 'var(--bE8E8ED)', color: primary ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', cursor: enabled ? 'pointer' : 'not-allowed', opacity: enabled ? 1 : 0.5, whiteSpace: 'nowrap' }) as const;

/** SCR-010 Gold (관리자 결정 · 조회자 보기) */
export function GoldPage() {
  const base = useDataProvider();
  const [preview, setPreview] = useState(false);
  const sandbox = useMemo(() => (preview ? createGoldPreview(base) : null), [base, preview]);
  return sandbox
    ? <DataProviderRoot provider={sandbox.provider}><GoldView preview={sandbox.control} onExit={() => setPreview(false)} /></DataProviderRoot>
    : <GoldView onPreview={() => setPreview(true)} />;
}

interface ViewProps { preview?: GoldPreviewControl; onPreview?: () => void; onExit?: () => void }

function GoldView({ preview, onPreview, onExit }: ViewProps) {
  const provider = useDataProvider();
  const { session } = useSession();
  const { drafts } = useDirectCsvSession();
  const previewNames = [...new Set(drafts.map(({ workspace }) =>
    targetOutputNames(workspace.physicalName)?.goldBaseName).filter(Boolean))];
  const toast = useToast();
  const navigate = useNavigate();
  const [gold, setGold] = useState<GoldResult | null | undefined>(undefined);
  const [ack, setAck] = useState(false);
  const [ruleIdx, setRuleIdx] = useState(0);
  const [confirm, setConfirm] = useState<'reflect' | null>(null);
  const [exportTarget, setExportTarget] = useState<ExportTarget | null>(null);
  const [pickedTarget, setPickedTarget] = useState<string | null>(null);
  const [fmt, setFmt] = useState<'csv' | 'xlsx'>('csv');
  const [includeQ, setIncludeQ] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [scopeMode, setScopeMode] = useState<'all' | 'custom'>('all');
  const [scopeSel, setScopeSel] = useState<Record<string, string>>({});
  const [scopeCount, setScopeCount] = useState<number | null>(null);
  const [finished, setFinished] = useState(false);
  const [previewPw, setPreviewPw] = useState(true);

  const load = () => provider.getGold().then(setGold);
  useEffect(() => {
    let alive = true;
    provider.getGold().then((g) => alive && setGold(g));
    return () => {
      alive = false;
    };
  }, [provider]);

  useEffect(() => {
    let alive = true;
    if (scopeMode === 'custom' && provider.countGoldScope) void provider.countGoldScope(scopeSel).then((c) => alive && setScopeCount(c));
    else setScopeCount(null);
    return () => {
      alive = false;
    };
  }, [provider, scopeMode, scopeSel]);

  const viewer = session?.role === 'viewer';
  const warnings = gold?.validation.filter((v) => v.status === '경고').length ?? 0;
  const failures = gold?.validation.filter((v) => v.status === '실패').length ?? 0;
  const canReflect = !viewer && !!provider.reflectGold && failures === 0 && (warnings === 0 || ack);
  const canExport = !viewer && !!provider.exportGold;
  const rule = gold?.rules[ruleIdx];
  const scope = gold?.exportScope;
  const total = gold?.reflectedCount ?? 0;
  const shown = scopeMode === 'custom' ? scopeCount : total;
  const scopeArg = scopeMode === 'custom' ? scopeSel : undefined;
  const pick = (groupId: string, optionId: string) => setScopeSel((p) => ({ ...p, [groupId]: optionId }));
  const scopeLabel = scopeMode === 'custom' && scope
    ? scope.groups.map((g) => g.options.find((o) => o.id === scopeSel[g.id]) ?? g.options[0]).filter((o, i) => o !== scope.groups[i].options[0]).map((o) => o.label).join(' · ') || '전체'
    : '전체';
  const fileLabel = (gold?.fileName ?? '').replace(/\.[^.]+$/, '') + (fmt === 'csv' ? '.csv' : '.xlsx');
  const target = gold?.exportTargets.find((t) => t.id === pickedTarget) ?? gold?.exportTargets.find((t) => t.supported);

  const actions = gold && !gold.reflected ? (
    <button type="button" disabled={!canReflect} title={viewer ? '조회 권한으로는 할 수 없어요' : warnings && !ack ? '검증 보고서의 경고를 확인해 주세요' : !provider.reflectGold ? '백엔드 연동 후 사용할 수 있어요' : undefined} onClick={() => setConfirm('reflect')} style={btn(true, canReflect)}>
      Gold에 반영
    </button>
  ) : null;

  const previewBar = preview && onExit && (
    <aside role="status" style={{ ...card, marginBottom: 16, display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', padding: '14px 20px' }}>
      <span style={{ fontSize: 12, fontWeight: 600, padding: '3px 8px', borderRadius: 6, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>워크플로 미리보기</span>
      <span style={{ flex: 1, minWidth: 220, fontSize: 13, color: 'var(--f6E6E73)' }}>데이터 없이 화면 구성만 보여줘요. 서버로는 아무것도 보내지 않아요.</span>
      <span role="group" aria-label="내려받기 비밀번호" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
        비밀번호
        <span style={{ display: 'inline-flex', background: 'var(--bE8E8ED)', borderRadius: 9, padding: 2 }}>
          {[true, false].map((v) => <button key={String(v)} type="button" aria-pressed={previewPw === v} onClick={() => { preview.hasPassword = v; setPreviewPw(v); }} style={{ font: 'inherit', fontSize: 13, border: 0, borderRadius: 7, minHeight: 28, padding: '0 12px', cursor: 'pointer', background: previewPw === v ? 'var(--bFFFFFF)' : 'transparent', boxShadow: previewPw === v ? '0 1px 2px rgba(0,0,0,.12)' : 'none', color: 'var(--f1D1D1F)', fontWeight: previewPw === v ? 600 : 400 }}>{v ? '있음' : '없음'}</button>)}
        </span>
      </span>
      <button type="button" onClick={onExit} style={{ ...btn(false, true), minHeight: 36, fontSize: 13, padding: '0 14px' }}>미리보기 끝내기</button>
    </aside>
  );

  // 2026-11-25(수) [종료 화면에서 미리보기 바가 상단에 가려져서] 바를 여백 있는 영역에 담도록 수정
  if (preview && finished) return <><div style={{ padding: '24px 40px 0' }}>{previewBar}</div><FinishedPage /></>;

  return (
    // 2026-11-23(월) [단계 막대가 5단계로 합쳐져서] 단계 번호를 데이터 준비 기준으로 수정
    <StageFrame steps={stageSteps(gold?.reflected ? 7 : 6)} current={6} kicker="5단계 · 수동" chip={gold?.reflected ? '완료' : '지금 할 일'} title="골드 테이블 적재" actions={actions}>
      {previewBar}
      {/* 2026-11-26(목) [AI 매핑 다음 단계에서 골드 테이블로 적재하려고] 골드 적재 패널을 결과 영역 위에 추가 */}
      <GoldLoadPanel />
      {!!previewNames.length && <aside style={{ ...card, marginBottom: 16 }} aria-label="예상 Gold 이름">
        <strong>예상 Gold 이름</strong>
        <p>Target 검토 세션의 출력 예시입니다. Gold 반영 상태는 아래 서버 결과를 따릅니다.</p>
        <ul>{previewNames.map(name => <li key={name}><code>{name}</code></li>)}</ul>
      </aside>}
      {gold !== undefined && !provider.reflectGold && !gold?.reflected && (
        <aside style={{ ...card, marginBottom: 16 }} role="status">
          <strong>실제 Gold 적재 연동 대기</strong>
          <p>이 환경에는 Gold 반영 API가 연결되지 않았어요. 운영 매핑 계약과 서버 적재 결과가 필요합니다. 화면 이동만으로 데이터가 적재되지는 않습니다.</p>
          <button type="button" style={btn(false, true)} onClick={() => navigate(ROUTES.aiMapping)}>AI 매핑으로 돌아가기</button>
        </aside>
      )}
      {gold === undefined ? null : gold === null ? (
        // 2026-11-18(수) [용어를 회원사로 통일하고 선택한 회원사 기준으로 안내]하려고 빈 화면 안내 문구 수정
        <EmptyStage icon={INBOX_ICON} title="아직 받은 데이터가 없어요" description="처리할 회원사를 선택하고 적재 확인을 마치면, 이 화면에 결과가 표시돼요." actions={onPreview && <button type="button" onClick={onPreview} style={btn(false, true)}>워크플로 미리보기</button>} />
      ) : (
        <>
          {viewer && <ViewerBanner />}
          {gold.reflected && (
            <section className="e-pop" style={{ background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', borderRadius: 16, padding: '24px 28px', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 20 }}>
              <svg style={{ stroke: 'var(--fFFFFFF)' }} width="40" height="40" viewBox="0 0 24 24" fill="none" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" /></svg>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 22, fontWeight: 600 }}>Gold 반영 완료</div>
                <div style={{ fontSize: 15, color: 'var(--fA1A1A6)', marginTop: 2 }}>{n(gold.reflectedCount ?? 0)}건이 Gold에 반영되고 {n(gold.quarantinedCount ?? 0)}건은 위반 규칙과 함께 격리됐어요.</div>
              </div>
              <button type="button" onClick={() => navigate(ROUTES.progress)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>진행 현황 보기</button>
            </section>
          )}

          {!gold.reflected && (
            <section style={{ ...card, padding: '18px 24px 20px', marginBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 10 }}>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>검증 보고서</h2>
                <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>통과 {gold.validation.filter((v) => v.status === '통과').length} · 경고 {warnings} · 실패 {failures}</span>
                <span style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--f6E6E73)' }}>Gold 반영 전에 자동으로 만들어져요</span>
              </div>
              {gold.validation.map((v) => (
                <div key={v.title} style={{ display: 'grid', gridTemplateColumns: '90px minmax(0, 1fr) auto', gap: 16, alignItems: 'center', minHeight: 40, borderTop: '1px solid var(--fF0F0F2)', fontSize: 13.5 }}>
                  <span style={{ fontWeight: 600 }}>{v.title}</span>
                  <span style={{ color: 'var(--f3A3A3C)' }}>{v.detail}</span>
                  <span style={{ fontSize: 12, fontWeight: 600, padding: '2px 8px', borderRadius: 6, background: v.status === '통과' ? 'var(--bF2F2F4)' : 'var(--b1D1D1F)', color: v.status === '통과' ? 'var(--f3A3A3C)' : 'var(--fFFFFFF)' }}>{v.status}</span>
                </div>
              ))}
              {warnings > 0 && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12, padding: '12px 14px', borderRadius: 12, background: 'var(--bF5F5F7)', fontSize: 14, cursor: viewer ? 'not-allowed' : 'pointer' }}>
                  <input type="checkbox" checked={ack} disabled={viewer} onChange={(e) => setAck(e.target.checked)} />
                  <b style={{ fontWeight: 600 }}>경고 {warnings}건을 확인했어요</b>
                  <span style={{ color: 'var(--f6E6E73)' }}>경고를 확인해야 Gold에 반영할 수 있어요</span>
                </label>
              )}
            </section>
          )}

          {!gold.reflected && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12, marginBottom: 16 }}>
                {[['승인 가능한 규칙', n(gold.approvedRules)], ['검증 통과 예상', n(gold.expectedPass)], ['검증 실패 시 격리', n(gold.expectedQuarantine)]].map(([k, v]) => (
                  <div key={k} style={card}>
                    <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>{k}</div>
                    <div style={{ fontSize: 24, fontWeight: 600 }}>{v}</div>
                  </div>
                ))}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
                <section style={{ ...card, padding: '8px 8px' }}>
                  {gold.rules.map((r, i) => (
                    <button key={`${r.source}-${r.target}`} type="button" onClick={() => setRuleIdx(i)} aria-pressed={i === ruleIdx} style={{ font: 'inherit', width: '100%', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 20px minmax(0, 1fr) 90px', gap: 8, alignItems: 'center', minHeight: 42, padding: '0 12px', border: 0, borderRadius: 10, background: i === ruleIdx ? 'var(--b1D1D1F)' : 'transparent', color: i === ruleIdx ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', cursor: 'pointer', textAlign: 'left', fontFamily: mono, fontSize: 12.5 }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.source}</span><span>→</span><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.target}</span><span style={{ textAlign: 'right', fontSize: 11 }}>{r.kind}</span>
                    </button>
                  ))}
                </section>
                {rule && (
                  <section style={card}>
                    <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>데이터 계보</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '8px 0 14px' }}>
                      {rule.lineage.map((x, i) => <span key={i} style={{ fontSize: 12, padding: '4px 8px', borderRadius: 6, background: i === rule.lineage.length - 1 ? 'var(--b1D1D1F)' : 'var(--bF2F2F4)', color: i === rule.lineage.length - 1 ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)' }}>{x}</span>)}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>변환 전 → 후</div>
                    {rule.examples.map((e) => (
                      <div key={e.before} style={{ display: 'grid', gridTemplateColumns: '1fr 20px 1fr', gap: 8, marginTop: 8, fontFamily: mono, fontSize: 12.5 }}>
                        <span style={{ padding: '6px 10px', borderRadius: 8, background: 'var(--bF2F2F4)' }}>{e.before}</span><span>→</span><span style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid var(--f1D1D1F)' }}>{e.after}</span>
                      </div>
                    ))}
                  </section>
                )}
              </div>
            </>
          )}

          {gold.reflected && (
            <section style={{ ...card, marginBottom: 16 }} aria-label="내보낼 범위">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>내보낼 범위</h2>
                <div role="tablist" style={{ display: 'inline-flex', background: 'var(--bE8E8ED)', borderRadius: 9, padding: 2 }}>
                  {([['all', '전체'], ['custom', '조건 지정']] as const).map(([k, label]) => {
                    const off = k === 'custom' && !scope;
                    return <button key={k} type="button" role="tab" aria-selected={scopeMode === k} disabled={off} title={off ? '조건 지정은 연동 후 사용할 수 있어요' : undefined} onClick={() => setScopeMode(k)} style={{ font: 'inherit', fontSize: 13, border: 0, borderRadius: 7, minHeight: 30, padding: '0 14px', cursor: off ? 'not-allowed' : 'pointer', opacity: off ? 0.5 : 1, background: scopeMode === k ? 'var(--bFFFFFF)' : 'transparent', boxShadow: scopeMode === k ? '0 1px 2px rgba(0,0,0,.12)' : 'none', color: 'var(--f1D1D1F)', fontWeight: scopeMode === k ? 600 : 400 }}>{label}</button>;
                  })}
                </div>
                <span style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--f6E6E73)' }}>
                  <b style={{ color: 'var(--f1D1D1F)', fontWeight: 600 }}>{shown === null ? '—' : n(shown)}건</b> / {n(total)}건 · 컬럼 {n(scope?.columnCount ?? gold.totalColumns)}개
                </span>
              </div>
              {scopeMode === 'custom' && scope && (
                <>
                  {scope.groups.map((g) => (
                    <div key={g.id} style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12 }}>
                      <span style={{ width: 64, fontSize: 13, color: 'var(--f6E6E73)' }}>{g.label}</span>
                      <div role="radiogroup" aria-label={g.label} style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {g.options.map((o) => {
                          const on = (scopeSel[g.id] ?? g.options[0].id) === o.id;
                          return <button key={o.id} type="button" role="radio" aria-checked={on} onClick={() => pick(g.id, o.id)} style={{ font: 'inherit', fontSize: 13, minHeight: 32, padding: '0 14px', borderRadius: 16, border: on ? '1.5px solid var(--f1D1D1F)' : '1px solid var(--fE5E5EA)', background: on ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)', color: on ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', cursor: 'pointer' }}>{o.label}</button>;
                        })}
                      </div>
                    </div>
                  ))}
                  <p style={{ margin: '14px 0 0', fontSize: 12.5, color: 'var(--f6E6E73)', lineHeight: 1.5 }}>고른 범위는 스냅샷으로 따로 만들어 옮겨요. 대상 DB에는 임시 테이블에 먼저 넣고 한 번에 반영해서, 중간에 실패해도 일부만 들어가지 않아요.</p>
                </>
              )}
            </section>
          )}

          {gold.reflected && (
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1fr)', gap: 16 }}>
              <section style={card} aria-label="대상 DB로 내보내기">
                <h2 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 600 }}>대상 DB로 내보내기</h2>
                <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginBottom: 12 }}>고른 범위의 Gold 데이터를 새 시스템의 데이터베이스로 옮겨요. 격리된 데이터는 옮기지 않아요.</div>
                {gold.exportTargets.map((t) => {
                  const on = t.id === (target?.id ?? '');
                  return (
                    <label key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', marginBottom: 8, borderRadius: 12, border: on ? '1.5px solid var(--f1D1D1F)' : '1px solid var(--fE5E5EA)', opacity: t.supported ? 1 : 0.5, cursor: t.supported ? 'pointer' : 'not-allowed' }}>
                      <input type="radio" name="target" checked={on} disabled={!t.supported} onChange={() => setPickedTarget(t.id)} />
                      <span style={{ flex: 1 }}>
                        <b style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>{t.name}</b>
                        <span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)' }}>{t.supported ? t.service : '내보내기를 지원하지 않아요'}</span>
                      </span>
                      <span style={{ fontSize: 12, padding: '3px 8px', borderRadius: 6, background: 'var(--bF2F2F4)' }}>{t.engine}</span>
                    </label>
                  );
                })}
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6 }}>
                  <span style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>테이블</span>
                  <code style={{ fontFamily: mono, fontSize: 12, padding: '3px 8px', borderRadius: 6, background: 'var(--bF2F2F4)' }}>{gold.tableName}</code>
                  <button type="button" disabled={!canExport || !target} onClick={() => target && setExportTarget(target)} style={{ ...btn(true, canExport && !!target), marginLeft: 'auto' }}>
                    {target ? `${target.engine}로 내보내기` : '내보내기'}
                  </button>
                </div>
              </section>
              <section style={card} aria-label="파일로 내려받기">
                <h2 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 600 }}>파일로 내려받기</h2>
                <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginBottom: 12 }}>검수하거나 다른 팀에 넘길 때 써요. 개인정보 컬럼도 원본 값 그대로 담기고, 내려받은 기록은 결정 이력에 남아요.</div>
                <div role="tablist" style={{ display: 'inline-flex', background: 'var(--bE8E8ED)', borderRadius: 9, padding: 2 }}>
                  {(['csv', 'xlsx'] as const).map((f) => <button key={f} type="button" role="tab" aria-selected={fmt === f} onClick={() => setFmt(f)} style={{ font: 'inherit', fontSize: 13, border: 0, borderRadius: 7, minHeight: 30, padding: '0 14px', cursor: 'pointer', background: fmt === f ? 'var(--bFFFFFF)' : 'transparent', boxShadow: fmt === f ? '0 1px 2px rgba(0,0,0,.12)' : 'none', color: 'var(--f1D1D1F)', fontWeight: fmt === f ? 600 : 400 }}>{f === 'csv' ? 'CSV' : 'Excel'}</button>)}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '14px 0', fontSize: 14 }}>
                  <span id="include-q">격리 {n(gold.quarantinedCount ?? 0)}건 함께 받기</span>
                  <button type="button" role="switch" aria-checked={includeQ} aria-labelledby="include-q" onClick={() => setIncludeQ((v) => !v)} style={{ marginLeft: 'auto', width: 44, height: 26, borderRadius: 13, border: 0, padding: 2, background: includeQ ? 'var(--b1D1D1F)' : 'var(--bE8E8ED)', cursor: 'pointer', display: 'flex', justifyContent: includeQ ? 'flex-end' : 'flex-start' }}>
                    <span style={{ width: 22, height: 22, borderRadius: 11, background: 'var(--bFFFFFF)', boxShadow: '0 1px 2px rgba(0,0,0,.25)' }} />
                  </button>
                </div>
                <dl style={{ margin: '0 0 14px', fontSize: 13 }}>
                  {[['파일 이름', fileLabel], ['건수', `${shown === null ? '—' : n(shown)}건`], ['범위', scopeLabel], ...(fmt === 'csv' ? [['인코딩', 'UTF-8 · Excel에서 한글 그대로']] : [])].map(([k, v]) => (
                    <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, minHeight: 30, alignItems: 'center' }}>
                      <dt style={{ color: 'var(--f6E6E73)' }}>{k}</dt><dd style={{ margin: 0, textAlign: 'right', overflowWrap: 'anywhere' }}>{v}</dd>
                    </div>
                  ))}
                </dl>
                <button type="button" disabled={!provider.downloadGold} onClick={() => setPwOpen(true)} style={{ ...btn(false, !!provider.downloadGold), width: '100%' }}>{fmt === 'csv' ? 'CSV 내려받기' : 'Excel 내려받기'}</button>
              </section>
            </div>
          )}

          {confirm === 'reflect' && (
            <Modal label="Gold 반영 확인" width={420} onClose={() => setConfirm(null)}>
              <div style={{ fontSize: 16, fontWeight: 600 }}>Gold에 반영할까요?</div>
              <p style={{ fontSize: 13, color: 'var(--f3A3A3C)', lineHeight: 1.5 }}>승인한 규칙 {n(gold.approvedRules)}건으로 Target Model 기준에 걸러 반영해요. 실패한 레코드는 지우지 않고 격리해요. 반영 후에는 되돌릴 수 없어요.</p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" onClick={() => setConfirm(null)} style={btn(false, true)}>취소</button>
                <button type="button" onClick={async () => { await provider.reflectGold?.(); setConfirm(null); await load(); toast.show(`Gold 반영 완료 (${n(gold.expectedPass)}건 반영, ${n(gold.expectedQuarantine)}건 격리)`); }} style={btn(true, true)}>반영</button>
              </div>
            </Modal>
          )}
          {exportTarget && (
            <Modal label="내보내기 확인" width={420} onClose={() => setExportTarget(null)}>
              <div style={{ fontSize: 16, fontWeight: 600 }}>{exportTarget.engine}로 내보낼까요?</div>
              <p style={{ fontSize: 13, color: 'var(--f3A3A3C)', lineHeight: 1.5 }}>Gold {shown === null ? '—' : n(shown)}건을 {exportTarget.name}의 <code style={{ fontFamily: mono }}>{gold.tableName}</code> 테이블에 적재합니다. 격리된 {n(gold.quarantinedCount ?? 0)}건은 내보내지 않아요.</p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" onClick={() => setExportTarget(null)} style={btn(false, true)}>취소</button>
                <button type="button" onClick={async () => { await provider.exportGold?.(exportTarget.id, scopeArg); setExportTarget(null); // 2026-11-04(수) [CMN-007 연결]로 긴 작업이면 처리 중 화면으로 이동 수정
                // 2026-11-25(수) [미리보기에서는 종료 화면까지 화면 안에서 보여 주려고] 미리보기면 이동하지 않고 종료 화면 표시 수정
                if (preview) { setFinished(true); window.scrollTo(0, 0); } else navigate(provider.getTaskProgress ? ROUTES.processing : ROUTES.finished); }} style={btn(true, true)}>내보내기</button>
              </div>
            </Modal>
          )}
          {pwOpen && <PasswordModal fmt={fmt} includeQ={includeQ} scope={scopeArg} fileName={fileLabel} count={shown} onClose={() => setPwOpen(false)} />}
        </>
      )}
    </StageFrame>
  );
}

function PasswordModal({ fmt, includeQ, scope, fileName, count, onClose }: { fmt: 'csv' | 'xlsx'; includeQ: boolean; scope?: Record<string, string>; fileName: string; count: number | null; onClose: () => void }) {
  const provider = useDataProvider();
  const toast = useToast();
  const navigate = useNavigate();
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<DownloadAttemptView | null>(null);
  const submit = async () => {
    const r = await provider.downloadGold?.(fmt, includeQ, pw, scope);
    if (!r) return;
    if (r.ok) {
      toast.show(`${fileName} 내려받기를 시작했어요 · 회원사 비밀번호로 열려요`);
      onClose();
    } else {
      setErr(r);
      setPw('');
    }
  };
  if (err?.noPassword) {
    return (
      <Modal label="내려받기 비밀번호" width={420} onClose={onClose}>
        <div style={{ fontSize: 16, fontWeight: 600 }}>회원사 비밀번호가 없어요</div>
        <p style={{ fontSize: 13, color: 'var(--f3A3A3C)' }}>회원사 관리에서 먼저 등록해 주세요.</p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={btn(false, true)}>닫기</button>
          <button type="button" onClick={() => navigate(ROUTES.members)} style={btn(true, true)}>회원사 관리로</button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal label="내려받기 비밀번호" width={420} onClose={onClose}>
      <div style={{ fontSize: 16, fontWeight: 600 }}>비밀번호를 입력하세요</div>
      <p style={{ fontSize: 13, color: 'var(--f3A3A3C)' }}>{fileName} · {count === null ? '—' : count.toLocaleString('ko-KR')}건 파일은 회원사 비밀번호로 열려요.</p>
      <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} className="e-field" aria-label="회원사 비밀번호" style={{ font: 'inherit', width: '100%', boxSizing: 'border-box', minHeight: 44, border: '1px solid var(--fC7C7CC)', borderRadius: 10, padding: '0 12px', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)' }} />
      {err?.locked ? <div style={{ fontSize: 12, marginTop: 8 }}>5번 틀려서 잠겼어요 · 회원사 관리에서 확인해 주세요</div> : err && <div style={{ fontSize: 12, marginTop: 8 }}>비밀번호가 맞지 않아요 · {err.remaining}번 남았어요</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
        <button type="button" onClick={onClose} style={btn(false, true)}>취소</button>
        <button type="button" disabled={!pw || !!err?.locked} onClick={() => void submit()} style={btn(true, !!pw && !err?.locked)}>내려받기</button>
      </div>
    </Modal>
  );
}
type DownloadAttemptView = { ok: boolean; noPassword?: boolean; remaining?: number; locked?: boolean };
