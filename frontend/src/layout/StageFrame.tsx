// 2026-11-30(월) [업로드 중 표시를 데이터 업로드 제목 오른쪽으로 옮겨 달라는 요청]으로 요청사 제목 줄에 초록 점 · 회원사 이름 · 업로드 중 칩 추가
// 2026-11-27(금) [우리 브랜드 색이 화면 곳곳에 자연스럽게 녹아들게 하려고] 단계 표시줄의 진행 선 · 진행 중 표시 색을 --mark로 수정
// 2026-11-25(수) [작업 영역 요청]으로 작업 영역 안에서는 단계 막대 없이 경로 · 제목줄 · 흰 카드 틀로 수정
// 2026-11-23(월) [프로파일링, 프로파일링 리뷰, 실버 테이블 적재를 데이터 준비 하나로 합쳐서] 단계 막대를 5단계로 줄이고 데이터 준비 화면에서는 단계 카드 줄과 큰 제목 추가
// 2026-11-04(수) [단계 화면마다 같은 단계 내비와 제목줄]로 단계 화면 공통 틀 추가
// 2026-11-19(목) [위쪽 단계 이름을 눌러도 이동하지 않았고 관리자는 데이터 등록에 갈 수 없어야 해서] 단계 이름 클릭 이동과 관리자 · 조회자의 데이터 등록 비활성 추가
import { useContext, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { STAGE_ROUTES } from '../routes';
import { useSession } from '../session/SessionContext';
import { useUploadCompany } from '../session/uploadCompany';
import { WorkAreaContext } from './WorkAreaContext';
import { useLiveStages } from './useLiveStages';
import { collapseDataPrep, prepTargetIndex } from './stageSteps';

export interface StageStep {
  title: string;
  /** 단계 상태: now=지금 할 일, done=완료, next=다음 단계 */
  state: 'done' | 'now' | 'run' | 'err' | 'next';
}

interface Props {
  steps: StageStep[];
  current: number;
  /** 요청사는 2단계만 가운데에 표시 (화면설계서 SCR-004) */
  narrow?: boolean;
  onStep?: (index: number) => void;
  kicker: string;
  chip: string;
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}

/** 단계 화면 공통 틀: 단계 내비 + 단계 제목줄 */
export function StageFrame({ steps: pageSteps, current, narrow, onStep, kicker, chip, title, actions, children }: Props) {
  const navigate = useNavigate();
  const { session } = useSession();
  const inWork = useContext(WorkAreaContext);
  const uploadCompany = useUploadCompany();
  // 2026-11-20(금) [프로파일링 중인데 DQ 검사 · 리뷰까지 끝난 것처럼 보여서] 단계 상태를 화면별 고정값이 아니라 실제 진행 상태로 보이도록 수정
  // 2026-11-29(일) [단계가 바뀌어도 단계 표시가 늦게 바뀌던 문제]로 실행 중인 단계가 없어도 주기적으로 다시 읽도록 수정
  const live = useLiveStages(!narrow && pageSteps.length === STAGE_ROUTES.length, false, { idleMs: 10_000 });
  const sevenSteps: StageStep[] = live ? pageSteps.map((st, i) => ({ ...st, state: live.stages[i]?.state ?? st.state })) : pageSteps;
  // 7단계로 들어온 목록은 단계 막대에서 5단계(프로파일링 · 리뷰 · 실버 적재가 데이터 준비 하나)로 보여 준다
  const seven = sevenSteps.length === STAGE_ROUTES.length;
  const view = seven ? collapseDataPrep(sevenSteps, current) : { steps: sevenSteps, current };
  const steps = view.steps;
  const doing = live ? live.stages.find((st) => st.state === 'run' || st.state === 'err') : undefined;
  // 회원사는 업로드 하나만 보여 주는 한 줄 흐름이라 단계 이름으로 옮겨 다니지 않는다
  const moves = !narrow && seven;
  const openStep = (i: number) => {
    if (onStep) onStep(i);
    else if (moves) navigate(STAGE_ROUTES[prepTargetIndex(i, sevenSteps)]);
  };
  if (inWork) {
    return (
      <main className="e-in e-pg" style={{ padding: '20px 24px 48px 8px', minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 24, flexWrap: 'wrap', margin: '0 0 16px' }}>
          <div>
            <div style={{ fontSize: 13, color: 'var(--f6E6E73)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 500, padding: '2px 8px', borderRadius: 6, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>{chip}</span>
              {doing && (
                <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500, color: 'var(--f1D1D1F)' }}>
                  <span
                    aria-hidden="true"
                    className={doing.state === 'run' ? 'e-spin' : undefined}
                    style={{ width: 11, height: 11, borderRadius: '50%', boxSizing: 'border-box', border: '2px solid var(--mark)', borderTopColor: doing.state === 'run' ? 'transparent' : 'var(--mark)' }}
                  />
                  {doing.caption}
                </span>
              )}
            </div>
            <h1 style={{ margin: '6px 0 0', fontSize: 28, fontWeight: 600, letterSpacing: -0.3 }}>{title}</h1>
          </div>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>{actions}</div>
        </div>
        <div className="wa-card" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 4, padding: 24, minWidth: 0 }}>
          {children}
        </div>
      </main>
    );
  }
  return (
    <>
      <div style={{ background: 'var(--bFFFFFF)', borderBottom: '1px solid var(--fE5E5EA)' }}>
        <div style={{ maxWidth: 1360, margin: '0 auto', padding: '8px 40px', display: 'flex', alignItems: 'center', gap: 16 }}>
          {/* 2026-11-23(월) [회원사 단계가 업로드 하나로 줄어서] 단계가 하나뿐이면 가운데에 놓도록 수정 */}
          <nav aria-label="단계" style={{ flex: 1, maxWidth: narrow ? 520 : 'none', margin: narrow ? '0 auto' : 0, display: 'flex', alignItems: 'center', justifyContent: steps.length === 1 ? 'center' : 'flex-start' }}>
            {steps.map((s, i) => {
              const on = i === view.current;
              const filled = s.state === 'done' || s.state === 'err';
              // 데이터 등록은 회원사가 하는 단계라 관리자 · 조회자는 이동할 수 없다
              const locked = moves && i === 0 && !!session && session.role !== 'requester';
              return (
                <span key={s.title} style={{ display: 'contents' }}>
                  <button
                    type="button"
                    className="e-it"
                    onClick={() => !locked && openStep(i)}
                    disabled={locked}
                    title={locked ? '데이터 등록은 회원사가 하는 단계예요' : undefined}
                    aria-current={on ? 'step' : 'false'}
                    style={{
                      font: 'inherit',
                      border: 0,
                      background: on ? 'var(--b1D1D1F)' : 'transparent',
                      color: on ? 'var(--fFFFFFF)' : s.state === 'next' ? 'var(--f6E6E73)' : 'var(--f1D1D1F)',
                      borderRadius: 8,
                      minHeight: 34,
                      padding: '0 10px',
                      cursor: locked ? 'not-allowed' : moves ? 'pointer' : 'default',
                      opacity: locked ? 0.45 : 1,
                      fontSize: 13,
                      fontWeight: on || s.state === 'now' ? 600 : 400,
                      whiteSpace: 'nowrap',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    {/* 2026-11-19(목) [대기 표시가 점선이라 작아서 잘 안 보여] 단계 표시를 크기 10으로 키우고 대기는 실선 동그라미로 수정 */}
                    <span
                      aria-hidden="true"
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        boxSizing: 'border-box',
                        background: filled ? (on ? 'var(--bFFFFFF)' : 'var(--b1D1D1F)') : 'transparent',
                        border: filled ? '0' : s.state === 'now' || s.state === 'run' ? `2px solid ${on ? 'var(--fFFFFFF)' : 'var(--mark)'}` : '1.5px solid var(--f8E8E93)',
                        // 실행 중인 단계는 한쪽이 비어 빙글빙글 돈다
                        ...(s.state === 'run' ? { borderTopColor: 'transparent' } : null),
                      }}
                      className={s.state === 'run' ? 'e-spin' : undefined}
                    />
                    {s.title}
                  </button>
                  {i < steps.length - 1 && (
                    <span
                      className="e-ln"
                      aria-hidden="true"
                      style={{ animationDelay: `${(0.3 + i * 0.08).toFixed(2)}s`, flex: 1, minWidth: 8, height: 1, background: s.state === 'done' ? 'var(--mark)' : 'var(--fC7C7CC)' }}
                    />
                  )}
                </span>
              );
            })}
          </nav>
          {/* 2026-11-20(금) [지금 무엇을 하는지 한눈에 보이게] 실행 중이거나 멈춘 단계의 안내 문구를 단계 표시줄 오른쪽에 추가 */}
          {doing && (
            <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 500, color: 'var(--f1D1D1F)', whiteSpace: 'nowrap' }}>
              <span
                aria-hidden="true"
                className={doing.state === 'run' ? 'e-spin' : undefined}
                style={{ width: 12, height: 12, borderRadius: '50%', boxSizing: 'border-box', border: '2px solid var(--mark)', borderTopColor: doing.state === 'run' ? 'transparent' : 'var(--mark)' }}
              />
              {doing.caption}
            </span>
          )}
        </div>
      </div>
      <main className="e-in e-pg" style={{ maxWidth: 1360, margin: '0 auto', padding: '32px 40px 64px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 24, flexWrap: 'wrap', marginBottom: 24 }}>
          <div>
            <div style={{ fontSize: 13, color: 'var(--f6E6E73)', display: 'flex', alignItems: 'center', gap: 8 }}>
              {kicker}
              <span style={{ fontSize: 12, fontWeight: 500, padding: '2px 8px', borderRadius: 6, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>{chip}</span>
            </div>
            {/* 2026-11-29(일) [단계 카드 줄을 없애 접두어가 필요 없어서] 제목의 데이터 준비 - 접두어를 빼도록 수정 */}
            <div style={{ margin: '6px 0 0', display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
              <h1 style={{ margin: 0, fontSize: 28, fontWeight: 600, letterSpacing: -0.3 }}>{title}</h1>
              {session?.role === 'requester' && uploadCompany && (
                <div role="status" aria-label={`${uploadCompany} 업로드 중`} style={{ height: 32, padding: '0 12px', borderRadius: 2, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, whiteSpace: 'nowrap', flex: 'none' }}>
                  <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--success)' }} />
                  <b style={{ fontWeight: 600 }}>{uploadCompany}</b>
                  <span style={{ color: 'var(--f6E6E73)' }}>업로드 중</span>
                </div>
              )}
            </div>
          </div>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>{actions}</div>
        </div>
        {children}
      </main>
    </>
  );
}
