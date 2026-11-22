// 2026-11-22(일) [프로파일링과 DQ 검사를 한 단계로 합쳐서] 끝나면 DQ 검사 요약을 보이고 다음 버튼을 프로파일링 리뷰로 수정
// 2026-11-04(수) [화면설계서 SCR-006 구현]로 프로파일링 화면(분야 판별 · 컬럼 표) 추가
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EmptyStage, INBOX_ICON } from '../../components/EmptyStage';
import { LoadErrorNote } from '../../components/LoadErrorNote';
import { ProcessingView } from '../../components/ProcessingView';
import { useToast } from '../../components/Toast';
import { useDataProvider } from '../../data/DataProviderContext';
import type { DqCheckResult, ProfilingColumn, ProfilingFile, ProfilingResult } from '../../data/types';
// 2026-11-04(수) [POP-004 구현]으로 분야별 에이전트 고르기 팝업 연결 추가
import { AgentPickerModal } from './AgentPickerModal';
import { StageFrame } from '../../layout/StageFrame';
import { stageSteps } from '../../layout/stageSteps';
import { ROUTES } from '../../routes';
import { useSession } from '../../session/SessionContext';

const FORMAT_THRESHOLD = 99;
const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

// 2026-11-23(월) [에이전트 선택이 보류라서] 분야 판별 배너 · 에이전트 고르기 팝업 · 작동 중 카드를 화면에서 숨김 (다시 켜려면 true)
const SHOW_AGENT_UI = false;

const needsCheck = (c: ProfilingColumn) => c.matchRate !== null && c.matchRate < FORMAT_THRESHOLD;

/** SCR-006 프로파일링 (관리자 · 조회자) */
export function ProfilingPage() {
  const provider = useDataProvider();
  const navigate = useNavigate();
  const [result, setResult] = useState<ProfilingResult | null | undefined>(undefined);
  const [fileId, setFileId] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [badOnly, setBadOnly] = useState(false);
  const [sort, setSort] = useState<'orig' | 'rate'>('orig');
  const [pickerOpen, setPickerOpen] = useState(false);
  // 2026-11-19(목) [프로파일링 · DQ가 도는 동안 화면이 저절로 갱신되게] 읽기 실패 안내 · 다시 읽기 · 진행 중 5초 간격 갱신 · 실패 재시도 추가
  const [loadError, setLoadError] = useState(false);
  const [tick, setTick] = useState(0);
  const toast = useToast();
  const { session } = useSession();
  // 2026-11-22(일) [프로파일링과 DQ 검사를 한 단계로 합쳐서] 끝난 뒤 DQ 검사 요약을 같은 화면에 보이려고 DQ 검사 결과 읽기 추가
  const [dq, setDq] = useState<DqCheckResult | null>(null);

  useEffect(() => {
    let alive = true;
    provider.getProfiling().then(
      (r) => {
        if (!alive) return;
        setResult(r);
        setLoadError(false);
      },
      () => alive && setLoadError(true),
    );
    return () => {
      alive = false;
    };
  }, [provider, tick]);

  const finished = !!result && !result.processing;
  useEffect(() => {
    if (!finished) return;
    let alive = true;
    provider.getDqCheck().then((r) => alive && setDq(r), () => undefined);
    return () => {
      alive = false;
    };
  }, [provider, finished, tick]);

  const polling = !!result?.processing && !result.processing.failedText;
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(() => setTick((x) => x + 1), 5000);
    return () => clearInterval(t);
  }, [polling]);

  const onRetry =
    session?.role !== 'viewer' && provider.retryProfiling
      ? async () => {
          try {
            await provider.retryProfiling?.();
            toast.show('프로파일링 · DQ 검사를 다시 시작했어요');
            setTick((x) => x + 1);
          } catch (e) {
            toast.show((e as Error).message);
          }
        }
      : undefined;

  const file: ProfilingFile | undefined = result?.files.find((f) => f.id === fileId) ?? result?.files[0];
  const rows = useMemo(() => {
    if (!file) return [];
    let r = file.columns.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()) || c.inferredFormat.includes(q.trim()));
    if (badOnly) r = r.filter(needsCheck);
    if (sort === 'rate') r = [...r].sort((a, b) => (a.matchRate ?? 101) - (b.matchRate ?? 101));
    return r;
  }, [file, q, badOnly, sort]);

  const running = !!result?.processing;
  const piiTotal = result ? result.piiByFile.reduce((n, f) => n + f.columns.length, 0) : 0;

  return (
    // 2026-11-19(목) [목업처럼 다음 단계 버튼이 제목줄 오른쪽에 있어야 찾기 쉬워서] 표 아래에 있던 DQ 검사로 이동 버튼을 제목줄로 옮기도록 수정
    <StageFrame
      steps={stageSteps(running ? 2 : 3)}
      current={2}
      // 2026-11-23(월) [단계 막대가 5단계로 합쳐져 3단계가 데이터 준비가 돼서] 단계 번호를 빼고 자동 · 수동만 표시하도록 수정
      kicker="자동"
      chip={running ? '실행 중' : '완료'}
      title="프로파일링"
      // 2026-11-23(월) [목업처럼 실행 중에도 제목줄 오른쪽에 상태를 보이려고] 프로파일링 실행 중 상태 버튼 추가
      actions={
        result && running && !result.processing?.failedText ? (
          <button type="button" disabled style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', opacity: 0.5, cursor: 'not-allowed', display: 'flex', alignItems: 'center', gap: 8 }}>
            <span aria-hidden="true" className="e-spin" style={{ width: 14, height: 14, borderRadius: '50%', boxSizing: 'border-box', border: '2px solid var(--fFFFFFF)', borderTopColor: 'transparent' }} />
            프로파일링 실행 중
          </button>
        ) : result && !running ? (
          <button type="button" onClick={() => navigate(ROUTES.dqReview)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
            프로파일링 리뷰로 이동
          </button>
        ) : null
      }
    >
      {result === undefined ? (
        loadError ? <LoadErrorNote onRetry={() => setTick((x) => x + 1)} /> : null
      ) : result === null ? (
        // 2026-11-18(수) [용어를 회원사로 통일하고 선택한 회원사 기준으로 안내]하려고 빈 화면 안내 문구 수정
        <EmptyStage icon={INBOX_ICON} title="아직 받은 데이터가 없어요" description="처리할 회원사를 선택하고 적재 확인을 마치면, 이 화면에 결과가 표시돼요." />
      ) : // 2026-11-19(목) [다시 시작하면 이전 시도의 프로파일링 결과가 남아 처리 중 화면으로 돌아가지 않아서] 끝난 파일이 하나도 없는 실행 중에는 처리 중 화면을 보이도록 수정
      result.processing && (result.files.length === 0 || (!result.processing.failedText && !result.processing.files.some((f) => f.status === '끝'))) ? (
        <ProcessingView info={result.processing} onRetry={onRetry} />
      ) : (
        <>
          {result.processing && (
            <div role="note" style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--bF5F5F7)', borderRadius: 12, padding: '12px 16px', marginBottom: 16, fontSize: 14, color: 'var(--f3A3A3C)' }}>
              <span style={{ flex: 1 }}>{result.processing.failedText ?? `끝난 파일부터 보여줘요 · ${result.processing.summaryText}`}</span>
              {result.processing.failedText && onRetry && (
                <button type="button" onClick={() => void onRetry()} style={{ font: 'inherit', fontSize: 13, fontWeight: 500, minHeight: 34, padding: '0 14px', borderRadius: 9, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer', whiteSpace: 'nowrap' }}>다시 시작</button>
              )}
            </div>
          )}

          {/* 2026-11-22(일) [DQ 검사를 프로파일링 단계에 합쳐서] 검사를 마치면 정상 · 격리 요약과 자세히 보기 링크를 보이도록 추가 */}
          {finished && dq && (
            <section aria-label="DQ 검사 요약" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '16px 24px', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 36, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: '1 1 260px' }}>
                <span style={{ width: 36, height: 36, borderRadius: 18, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                </span>
                <span>
                  <span style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>프로파일링과 DQ 검사를 마쳤어요</span>
                  <span style={{ display: 'block', fontSize: 13, color: 'var(--f6E6E73)' }}>다음 단계에서 결과를 확인하고 승인해요</span>
                </span>
              </div>
              {[['정상', dq.ok], ['격리 대상', dq.quarantined]].map(([label, v]) => (
                <div key={label as string}>
                  <div style={{ fontSize: 12.5, color: 'var(--f6E6E73)' }}>{label}</div>
                  <div style={{ fontSize: 20, fontWeight: 600, letterSpacing: -0.3 }}>
                    {v === null ? <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--f6E6E73)' }}>데이터 없음</span> : `${(v as number).toLocaleString('ko-KR')}건`}
                  </div>
                </div>
              ))}
              <button type="button" onClick={() => navigate(ROUTES.dqCheck)} style={{ font: 'inherit', fontSize: 14, fontWeight: 500, minHeight: 40, padding: '0 16px', borderRadius: 10, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>
                DQ 검사 결과 보기
              </button>
            </section>
          )}

          {SHOW_AGENT_UI && result.domain && !result.agent && (
            <section className="e-pop" style={{ background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', borderRadius: 16, padding: '20px 24px', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 20 }}>
              <span style={{ width: 44, height: 44, borderRadius: 12, background: 'rgba(var(--paper-rgb),.12)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 8h16v12H4z M12 8V4 M9 14h.01 M15 14h.01 M2 14h2 M20 14h2" />
                </svg>
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, color: 'var(--fA1A1A6)' }}>분야 판별 · AI 추정</div>
                <div style={{ fontSize: 19, fontWeight: 600, marginTop: 2 }}>
                  이 데이터는 {result.domain.recommended} 데이터로 보여요{' '}
                  <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--fA1A1A6)' }}>신뢰도 {result.domain.confidence.toFixed(2)}</span>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                  {result.domain.reasons.map((w) => (
                    <span key={w} style={{ fontSize: 12, padding: '4px 9px', borderRadius: 999, background: 'rgba(var(--paper-rgb),.12)' }}>{w}</span>
                  ))}
                </div>
              </div>
              <button type="button" onClick={() => setPickerOpen(true)} disabled={!result.agentOptions?.length} style={{ font: 'inherit', fontSize: 14, fontWeight: 500, minHeight: 44, padding: '0 16px', borderRadius: 12, border: 0, background: 'rgba(var(--paper-rgb),.14)', color: 'var(--fFFFFFF)', cursor: 'pointer', opacity: result.agentOptions?.length ? 1 : 0.5 }}>다른 에이전트 고르기</button>
              <button type="button" disabled={!provider.chooseAgent} onClick={() => void provider.chooseAgent?.(result.domain!.recommended)} style={{ font: 'inherit', fontSize: 14, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: provider.chooseAgent ? 'pointer' : 'not-allowed', opacity: provider.chooseAgent ? 1 : 0.5 }}>
                {result.domain.recommended} 에이전트로 진행
              </button>
            </section>
          )}

          {SHOW_AGENT_UI && result.agent && (
            <section className="e-pop" aria-label="작동 중인 에이전트" style={{ background: 'var(--bFFFFFF)', border: '1.5px solid var(--f1D1D1F)', borderRadius: 16, padding: '20px 24px', marginBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="e-agdot" aria-hidden="true" style={{ width: 8, height: 8 }} />
                <span style={{ fontSize: 17, fontWeight: 600 }}>{result.agent.label} 에이전트 작동 중</span>
                <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{result.agent.source}</span>
              </div>
              <div style={{ fontSize: 14, color: 'var(--f3A3A3C)', marginTop: 6 }}>지금 하는 일 · {result.agent.activity}</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr 1fr', gap: 16, marginTop: 14 }}>
                <div style={{ background: 'var(--bF5F5F7)', borderRadius: 12, padding: '14px 16px' }}>
                  <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>표준 사전</div>
                  <div style={{ fontSize: 14, fontWeight: 500, marginTop: 4 }}>{result.agent.dictionary}</div>
                </div>
                <div style={{ background: 'var(--bF5F5F7)', borderRadius: 12, padding: '14px 16px' }}>
                  <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>분야 검증 규칙</div>
                  {result.agent.rules.map((x) => (
                    <div key={x} style={{ fontSize: 13, marginTop: 4 }}>✓ {x}</div>
                  ))}
                </div>
                <div style={{ background: 'var(--bF5F5F7)', borderRadius: 12, padding: '14px 16px' }}>
                  <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>민감 항목 (화면 가림 대상)</div>
                  {result.agent.sensitiveItems.map((x) => (
                    <div key={x} style={{ fontSize: 13, marginTop: 4 }}>· {x}</div>
                  ))}
                </div>
              </div>
            </section>
          )}

          <details style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '0 24px', marginBottom: 16 }}>
            <summary style={{ cursor: 'pointer', minHeight: 52, display: 'flex', alignItems: 'center', gap: 10, fontSize: 15, fontWeight: 600 }}>
              개인정보 컬럼 {piiTotal}개
              <span style={{ fontSize: 13, fontWeight: 400, color: 'var(--f6E6E73)' }}>화면에서만 가려요</span>
            </summary>
            <section aria-label="개인정보 컬럼" style={{ padding: '0 0 6px' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 17, fontWeight: 600 }}>개인정보 컬럼</span>
                <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>데이터 등록에서 담당자가 지정 · {piiTotal}개</span>
                <span style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--f6E6E73)' }}>화면에서만 가림 · Bronze · Silver · Gold · 대상 DB는 원본 그대로</span>
              </div>
              {result.piiByFile.map((r) => (
                <div key={r.fileName} className="e-it" style={{ display: 'grid', gridTemplateColumns: '260px minmax(0, 1fr)', gap: 16, alignItems: 'center', minHeight: 46, borderTop: '1px solid var(--fF0F0F2)', marginTop: 8 }}>
                  <span style={{ fontSize: 14, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.fileName}</span>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {r.columns.map((c) => (
                      <span key={c.name} style={{ fontSize: 12, padding: '4px 9px', borderRadius: 6, background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)' }}>
                        <b style={{ fontFamily: mono, fontWeight: 500 }}>{c.name}</b> · {c.kind}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          </details>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 14, marginBottom: 16 }}>
            {result.files.map((f) => {
              const on = f.id === file?.id;
              return (
                <button key={f.id} type="button" className="e-it" onClick={() => setFileId(f.id)} aria-pressed={on} style={{ font: 'inherit', textAlign: 'left', cursor: 'pointer', color: 'var(--f1D1D1F)', background: 'var(--bFFFFFF)', border: on ? '1.5px solid var(--f1D1D1F)' : '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '18px 20px' }}>
                  <span style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>{f.label}</span>
                  <span style={{ display: 'block', fontSize: 13, color: 'var(--f6E6E73)' }}>{f.kindText}</span>
                  <span style={{ display: 'block', fontSize: 28, fontWeight: 500, marginTop: 10 }}>{f.columns.length}</span>
                  <span style={{ display: 'block', fontSize: 13, color: 'var(--f6E6E73)' }}>컬럼 분석</span>
                  <span style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--fF0F0F2)', marginTop: 14, paddingTop: 10, fontSize: 14 }}>
                    <span style={{ color: 'var(--f6E6E73)' }}>형식 확인 필요</span>
                    <span>{f.columns.filter(needsCheck).length}개</span>
                  </span>
                  <span style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 14 }}>
                    <span style={{ color: 'var(--f6E6E73)' }}>범주형 컬럼</span>
                    <span>{f.categoricalCount ?? '—'}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {file && (
            <section aria-label="컬럼 프로파일" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '18px 20px 8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
                <div style={{ minWidth: 0 }}>
                  <span style={{ fontSize: 17, fontWeight: 600 }}>{file.label}</span>{' '}
                  <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{file.columns.length}개 컬럼 · 형식 확인 필요 {file.columns.filter(needsCheck).length}개</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginLeft: 'auto', flexWrap: 'wrap' }}>
                  <input type="search" aria-label="컬럼 찾기" placeholder="컬럼 찾기" value={q} onChange={(e) => setQ(e.target.value)} className="e-field" style={{ font: 'inherit', fontSize: 14, width: 190, minHeight: 36, border: 0, borderRadius: 10, padding: '0 12px', background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)' }} />
                  <button type="button" aria-pressed={badOnly} onClick={() => setBadOnly((v) => !v)} style={{ font: 'inherit', fontSize: 13, fontWeight: 500, minHeight: 36, padding: '0 13px', borderRadius: 10, border: 0, background: badOnly ? 'var(--b1D1D1F)' : 'var(--bE8E8ED)', color: badOnly ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', cursor: 'pointer' }}>
                    형식 확인 필요만
                  </button>
                  <div role="group" aria-label="정렬" style={{ display: 'inline-flex', background: 'var(--bE8E8ED)', borderRadius: 10, padding: 3 }}>
                    {([['orig', '원본 순서'], ['rate', '일치율 낮은 순']] as const).map(([k, t]) => (
                      <button key={k} type="button" aria-pressed={sort === k} onClick={() => setSort(k)} style={{ font: 'inherit', border: 0, borderRadius: 8, minHeight: 30, padding: '0 12px', fontSize: 13, cursor: 'pointer', background: sort === k ? 'var(--bFFFFFF)' : 'transparent', boxShadow: sort === k ? '0 1px 2px rgba(0,0,0,.12)' : 'none', fontWeight: sort === k ? 600 : 400, color: 'var(--f1D1D1F)' }}>
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div style={{ maxHeight: 620, overflow: 'auto' }}>
                <div style={{ position: 'sticky', top: 0, zIndex: 1, background: 'var(--bFFFFFF)', display: 'grid', gridTemplateColumns: 'minmax(190px, 1.3fr) 104px 170px minmax(220px, 1.7fr) 74px minmax(120px, 1fr)', gap: 14, alignItems: 'center', minHeight: 38, fontSize: 12, color: 'var(--f6E6E73)', borderBottom: '1px solid var(--fE5E5EA)' }}>
                  <span>컬럼</span><span>추정 형식</span><span>형식 일치</span><span>대표값</span><span style={{ textAlign: 'right' }}>고유값</span><span>범위</span>
                </div>
                {rows.map((k) => (
                  <div key={k.name} style={{ display: 'grid', gridTemplateColumns: 'minmax(190px, 1.3fr) 104px 170px minmax(220px, 1.7fr) 74px minmax(120px, 1fr)', gap: 14, alignItems: 'center', minHeight: 50, borderBottom: '1px solid var(--fF0F0F2)' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <span style={{ fontFamily: mono, fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k.name}</span>
                      {k.pii && (
                        <span title="개인정보 · 화면에서 가림" aria-label="개인정보" style={{ display: 'inline-flex', color: 'var(--f6E6E73)' }}>
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M7 11V7a5 5 0 0 1 10 0v4 M5 11h14v10H5z" />
                          </svg>
                        </span>
                      )}
                    </span>
                    <span><span style={{ fontSize: 12, fontWeight: 500, padding: '3px 8px', borderRadius: 6, background: 'var(--bF2F2F4)', whiteSpace: 'nowrap' }}>{k.inferredFormat}</span></span>
                    {k.matchRate === null ? (
                      <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>해당 없음</span>
                    ) : (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ flex: 1, minHeight: 6, borderRadius: 3, background: 'var(--bE8E8ED)', overflow: 'hidden' }}>
                          <span className="e-wbar" style={{ display: 'block', minHeight: 6, width: `${k.matchRate}%`, background: 'var(--b1D1D1F)' }} />
                        </span>
                        <span style={{ width: 48, textAlign: 'right', fontSize: 14, fontWeight: needsCheck(k) ? 600 : 400 }}>{k.matchRate}%</span>
                      </span>
                    )}
                    <span style={{ display: 'flex', gap: 4, minWidth: 0, overflow: 'hidden' }}>
                      {k.samples.map((v) => (
                        <span key={v} style={{ fontSize: 12, padding: '3px 8px', borderRadius: 6, background: 'var(--bF2F2F4)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 150, fontFamily: k.inferredFormat === '자유 텍스트' ? 'inherit' : mono }}>{v}</span>
                      ))}
                    </span>
                    <span style={{ textAlign: 'right', fontSize: 14 }}>{k.unique.toLocaleString('ko-KR')}</span>
                    <span style={{ fontSize: 13.5, color: 'var(--f6E6E73)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{k.range}</span>
                  </div>
                ))}
                {rows.length === 0 && <div style={{ padding: '36px 0', textAlign: 'center', fontSize: 14, color: 'var(--f6E6E73)' }}>맞는 컬럼이 없어요</div>}
              </div>
              <p style={{ margin: '12px 4px 8px', fontSize: 12.5, color: 'var(--f6E6E73)' }}>
                형식 일치는 추정 형식에 맞는 값의 비율이에요 (빈 값은 빼고 계산). 빈 값은 DQ 검사의 필수값 규칙에서 확인해요.
              </p>
            </section>
          )}
        </>
      )}
      {SHOW_AGENT_UI && pickerOpen && result?.agentOptions && (
        <AgentPickerModal options={result.agentOptions} onClose={() => setPickerOpen(false)} onConfirm={async (id) => { await provider.chooseAgent?.(id); setPickerOpen(false); }} />
      )}
    </StageFrame>
  );
}
