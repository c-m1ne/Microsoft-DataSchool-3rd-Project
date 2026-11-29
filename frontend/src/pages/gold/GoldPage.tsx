// 2026-11-04(수) [화면설계서 SCR-010 · POP-002 · POP-003 · POP-007 구현]으로 Gold 화면(검증 보고서 · 반영 · 내보내기 · 내려받기) 추가
// 2026-11-25(수) [Gold 파이프라인 연동 전에 화면 구성을 확인하려고] 워크플로 미리보기 버튼과 내보낼 범위(조건 지정) · 파일 정보 · 격리 토글 추가
// 2026-11-29(일) [골드 적재 결과 화면으로 합치려고] 검증 보고서 · 승인 규칙 · 데이터 계보 · Gold 반영 버튼과 확인 창을 없애고, 내보내기는 골드 적재 완료 뒤에 열도록 수정
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EmptyStage, INBOX_ICON } from '../../components/EmptyStage';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { ViewerBanner } from '../../components/ViewerBanner';
import { DataProviderRoot, useDataProvider } from '../../data/DataProviderContext';
import { GoldLoadPanel } from './GoldLoadPanel';
import { GoldResultPanel } from './GoldResultPanel';
// 2026-11-29(일) [Gold 테이블을 대상 DB로 내보내려고] 내보내기 패널 연결 추가
import { GoldExportPanel } from './GoldExportPanel';
import { createGoldPreview, type GoldPreviewControl, type PreviewScenario } from '../../data/goldPreview';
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
  const navigate = useNavigate();
  const [gold, setGold] = useState<GoldResult | null | undefined>(undefined);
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
  const [previewScenario, setPreviewScenario] = useState<PreviewScenario>('partial');

  useEffect(() => {
    let alive = true;
    provider.getGold().then((g) => alive && setGold(g));
    return () => {
      alive = false;
    };
  }, [provider, previewScenario]);

  useEffect(() => {
    let alive = true;
    if (scopeMode === 'custom' && provider.countGoldScope) void provider.countGoldScope(scopeSel).then((c) => alive && setScopeCount(c));
    else setScopeCount(null);
    return () => {
      alive = false;
    };
  }, [provider, scopeMode, scopeSel]);

  const viewer = session?.role === 'viewer';
  const canExport = !viewer && !!provider.exportGold;
  const scope = gold?.exportScope;
  const total = gold?.loadedCount ?? 0;
  const shown = scopeMode === 'custom' ? scopeCount : total;
  const scopeArg = scopeMode === 'custom' ? scopeSel : undefined;
  const pick = (groupId: string, optionId: string) => setScopeSel((p) => ({ ...p, [groupId]: optionId }));
  const scopeLabel = scopeMode === 'custom' && scope
    ? scope.groups.map((g) => g.options.find((o) => o.id === scopeSel[g.id]) ?? g.options[0]).filter((o, i) => o !== scope.groups[i].options[0]).map((o) => o.label).join(' · ') || '전체'
    : '전체';
  const fileLabel = (gold?.fileName ?? '').replace(/\.[^.]+$/, '') + (fmt === 'csv' ? '.csv' : '.xlsx');
  const target = gold?.exportTargets.find((t) => t.id === pickedTarget) ?? gold?.exportTargets.find((t) => t.supported);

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
      <span role="group" aria-label="적재 결과 상태" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
        적재 결과
        <span style={{ display: 'inline-flex', background: 'var(--bE8E8ED)', borderRadius: 9, padding: 2 }}>
          {([['partial', '일부 실패'], ['done', '완료'], ['running', '진행 중']] as const).map(([v, label]) => <button key={v} type="button" aria-pressed={previewScenario === v} onClick={() => { preview.scenario = v; setPreviewScenario(v); }} style={{ font: 'inherit', fontSize: 13, border: 0, borderRadius: 7, minHeight: 28, padding: '0 12px', cursor: 'pointer', background: previewScenario === v ? 'var(--bFFFFFF)' : 'transparent', boxShadow: previewScenario === v ? '0 1px 2px rgba(0,0,0,.12)' : 'none', color: 'var(--f1D1D1F)', fontWeight: previewScenario === v ? 600 : 400 }}>{label}</button>)}
        </span>
      </span>
      <button type="button" onClick={onExit} style={{ ...btn(false, true), minHeight: 36, fontSize: 13, padding: '0 14px' }}>미리보기 끝내기</button>
    </aside>
  );

  // 2026-11-25(수) [종료 화면에서 미리보기 바가 상단에 가려져서] 바를 여백 있는 영역에 담도록 수정
  if (preview && finished) return <><div style={{ padding: '24px 40px 0' }}>{previewBar}</div><FinishedPage /></>;

  return (
    // 2026-11-23(월) [단계 막대가 5단계로 합쳐져서] 단계 번호를 데이터 준비 기준으로 수정
    <StageFrame steps={stageSteps(gold?.loaded ? 7 : 6)} current={6} kicker="5단계 · 수동" chip={gold?.loaded ? '완료' : '지금 할 일'} title="골드 테이블 적재">
      {previewBar}
      {/* 2026-11-26(목) [AI 매핑 다음 단계에서 골드 테이블로 적재하려고] 골드 적재 패널을 결과 영역 위에 추가 */}
      <GoldLoadPanel />
      {/* 2026-11-29(일) [골드 적재 결과를 테이블별로 확인하려고] 적재 결과 패널을 적재 패널 아래에 추가 */}
      <GoldResultPanel key={previewScenario} />
      {/* 2026-11-29(일) [서버의 대상 연결과 내보내기 API를 쓰려고] 실제 제공자일 때만 보이는 내보내기 패널 추가 */}
      <GoldExportPanel />
      {!!previewNames.length && <aside style={{ ...card, marginBottom: 16 }} aria-label="예상 Gold 이름">
        <strong>예상 Gold 이름</strong>
        <p>Target 검토 세션의 출력 예시입니다. Gold 반영 상태는 아래 서버 결과를 따릅니다.</p>
        <ul>{previewNames.map(name => <li key={name}><code>{name}</code></li>)}</ul>
      </aside>}
      {gold === undefined ? null : gold === null ? (
        // 2026-11-18(수) [용어를 회원사로 통일하고 선택한 회원사 기준으로 안내]하려고 빈 화면 안내 문구 수정
        <EmptyStage icon={INBOX_ICON} title="아직 받은 데이터가 없어요" description="처리할 회원사를 선택하고 적재 확인을 마치면, 이 화면에 결과가 표시돼요." actions={onPreview && <button type="button" onClick={onPreview} style={btn(false, true)}>워크플로 미리보기</button>} />
      ) : (
        <>
          {viewer && <ViewerBanner />}
          {gold.loaded && (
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

          {gold.loaded && (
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
