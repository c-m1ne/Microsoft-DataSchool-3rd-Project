// 2026-11-04(수) [화면설계서 SCR-002 구현]로 요청사 · 관리자 로그인 화면 추가
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ROUTES } from '../../routes';
import { storedRole } from '../../session/entra';
import { useSession } from '../../session/SessionContext';
import { ROLE_LABEL, type Role } from '../../session/types';
import { FLOW, ICON } from '../landing/landingContent';

const FONT =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif";

// 2026-11-11(수) [개발계에서 Entra ID 로그인 사용]으로 역할 없는 계정 안내 단계(denied) 추가
type Stage = 'select' | 'redirect' | 'done' | 'denied';

const CHOICES: ReadonlyArray<{ role: Extract<Role, 'requester' | 'admin'>; title: string; desc: string; icon: string }> = [
  // 2026-11-18(수) [용어를 회원사로 통일하고 업로드 · 제출 용어로 맞추려고] 회원사 로그인 문구 수정
  { role: 'requester', title: '회원사 로그인', desc: '회원사 담당자 · 데이터를 업로드하고 제출까지', icon: ICON.reg },
  { role: 'admin', title: '관리자 로그인', desc: '적재 확인부터 마이그레이션 끝까지 진행', icon: ICON.dqr },
];

const BRAND = (
  <svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    style={{ stroke: 'var(--f1D1D1F)' }}
  >
    <rect width="8" height="8" x="3" y="3" rx="2" />
    <path d="M7 11v4a2 2 0 0 0 2 2h4" />
    <rect width="8" height="8" x="13" y="13" rx="2" />
  </svg>
);

export function LoginPage() {
  const navigate = useNavigate();
  const { signInAs, session, entra, ready, accountRoles, accountName, startLogin, signOut } = useSession();
  const [stage, setStage] = useState<Stage>('select');
  const [role, setRole] = useState<Role>('requester');
  const timer = useRef<number>();

  useEffect(() => () => window.clearTimeout(timer.current), []);

  // 2026-11-11(수) [Entra ID 로그인 후 이 화면으로 돌아오므로] 고른 역할이 계정에 있는지 확인해 이어서 진행
  useEffect(() => {
    if (!entra || !ready || !accountRoles) return;
    const picked = storedRole();
    if (!picked) return;
    setRole(picked);
    setStage(accountRoles.includes(picked) ? 'done' : 'denied');
  }, [entra, ready, accountRoles]);

  const back = () => {
    window.clearTimeout(timer.current);
    navigate(ROUTES.landing);
  };

  const choose = (r: Role) => {
    setRole(r);
    // 2026-11-11(수) [개발계에서 Entra ID 로그인 사용]으로 Entra 사용 시 실제 로그인으로 이동 (이미 로그인했으면 역할만 확인)
    if (entra) {
      if (accountRoles) {
        setStage(accountRoles.includes(r) ? 'done' : 'denied');
      } else {
        setStage('redirect');
        void startLogin(r);
      }
      return;
    }
    setStage('redirect');
    window.clearTimeout(timer.current);
    // 2026-11-04(수) Entra ID 이동 연출은 개발용 로그인에서만 1.8초 보여줌 (Entra 연결 시 실제 이동으로 교체)
    timer.current = window.setTimeout(() => setStage('done'), 1800);
  };

  const enter = () => {
    window.scrollTo(0, 0);
    signInAs(role);
    navigate(role === 'requester' ? ROUTES.dataRegistration : ROUTES.progress);
  };

  const name = (entra ? accountName : session?.displayName) ?? '개발용 계정';

  return (
    <div className="l6-root" style={{ fontFamily: FONT, fontVariantNumeric: 'tabular-nums', WebkitFontSmoothing: 'antialiased', color: 'var(--f1D1D1F)', background: 'var(--bFFFFFF)', minHeight: '100vh' }}>
      <div style={{ display: 'flex', minHeight: '100vh' }}>
        <section
          aria-label="오늘의 흐름"
          className="l6-in"
          style={{ flex: '1.15 1 0', background: 'var(--bF5F5F7)', padding: '48px 72px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column' }}
        >
          <button
            type="button"
            onClick={back}
            style={{ font: 'inherit', alignSelf: 'flex-start', border: 0, background: 'none', padding: 0, cursor: 'pointer', color: 'var(--f1D1D1F)', display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 600, minHeight: 44 }}
          >
            {BRAND}
            Data Migration Workflow
          </button>
          <h1 style={{ margin: '88px 0 16px', fontSize: 52, fontWeight: 600, letterSpacing: -1.3, lineHeight: 1.12 }}>
            마이그레이션 현황을<br />한눈에 확인하세요
          </h1>
          <p style={{ margin: 0, maxWidth: 440, fontSize: 19, lineHeight: 1.55, color: 'var(--f6E6E73)' }}>
            로그인하면 진행 중인 작업과<br />지금 처리할 일을 바로 보여 드려요
          </p>
          <div style={{ marginTop: 52, background: 'var(--bFFFFFF)', borderRadius: 22, padding: '26px 30px', maxWidth: 440, boxShadow: '0 20px 50px rgba(0,0,0,.06)' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', marginBottom: 14 }}>
              <span style={{ fontSize: 15, fontWeight: 600 }}>오늘의 흐름</span>
              <span style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--f6E6E73)' }}>예시 화면</span>
            </div>
            <div style={{ position: 'relative' }}>
              <span aria-hidden="true" style={{ position: 'absolute', left: 10, top: 20, bottom: 20, width: 2, background: 'var(--bE5E5EA)' }}>
                <span className="l6-travel" />
              </span>
              <ol style={{ listStyle: 'none', margin: 0, padding: 0, position: 'relative' }}>
                {FLOW.map((s) => (
                  <li key={s.title} style={{ display: 'grid', gridTemplateColumns: '22px 1fr auto', gap: 16, alignItems: 'center', minHeight: 40 }}>
                    <span
                      className={s.state === 'now' ? 'l6-now' : ''}
                      aria-hidden="true"
                      style={{
                        width: 12,
                        height: 12,
                        marginLeft: 5,
                        borderRadius: '50%',
                        boxSizing: 'border-box',
                        background: s.state === 'done' ? 'var(--f1D1D1F)' : 'var(--bFFFFFF)',
                        border: s.state === 'done' ? '0' : s.state === 'now' ? '3px solid var(--f1D1D1F)' : '1.5px dashed var(--fAEAEB2)',
                      }}
                    />
                    <span style={{ fontSize: 15, fontWeight: s.state === 'now' ? 600 : 400 }}>{s.title}</span>
                    <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{s.value}</span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
          <div style={{ marginTop: 'auto', paddingTop: 40, fontSize: 12, color: 'var(--f6E6E73)' }}>
            MAPS · Mapping Alignment Pathfinding Standardization
          </div>
        </section>

        <section aria-label="로그인" style={{ flex: '1 1 0', padding: '48px 72px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column' }}>
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div className="l6-in l6-d2" style={{ width: '100%', maxWidth: 380 }}>
              {stage === 'select' && (
                <>
                  <h2 style={{ margin: '0 0 8px', fontSize: 32, fontWeight: 600, letterSpacing: -0.4 }}>로그인</h2>
                  <p style={{ margin: '0 0 28px', fontSize: 17, color: 'var(--f6E6E73)' }}>맡은 역할로 계속하세요</p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {CHOICES.map((c) => (
                      <button
                        key={c.role}
                        type="button"
                        disabled={entra && !ready}
                        aria-label={c.title}
                        onClick={() => choose(c.role)}
                        style={{
                          font: 'inherit',
                          width: '100%',
                          display: 'grid',
                          gridTemplateColumns: '40px minmax(0, 1fr) 18px',
                          gap: 14,
                          alignItems: 'center',
                          minHeight: 76,
                          padding: '12px 16px',
                          borderRadius: 14,
                          border: '1px solid var(--fC7C7CC)',
                          background: 'var(--bFFFFFF)',
                          color: 'var(--f1D1D1F)',
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <span style={{ width: 40, height: 40, borderRadius: 10, background: 'var(--bF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <svg style={{ stroke: 'var(--f1D1D1F)' }} width="20" height="20" viewBox="0 0 24 24" fill="none" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d={c.icon} />
                          </svg>
                        </span>
                        <span style={{ minWidth: 0 }}>
                          <span style={{ display: 'block', fontSize: 16, fontWeight: 600 }}>{c.title}</span>
                          <span style={{ display: 'block', fontSize: 13, color: 'var(--f6E6E73)', marginTop: 2 }}>{c.desc}</span>
                        </span>
                        <svg style={{ stroke: 'var(--fAEAEB2)' }} width="18" height="18" viewBox="0 0 24 24" fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="m9 18 6-6-6-6" />
                        </svg>
                      </button>
                    ))}
                  </div>
                  <div style={{ marginTop: 28, paddingTop: 24, borderTop: '1px solid var(--fE5E5EA)', display: 'flex', flexDirection: 'column', gap: 14, fontSize: 14, color: 'var(--f424245)' }}>
                    <div style={{ display: 'flex', gap: 12 }}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ stroke: 'var(--f1D1D1F)', flex: 'none' }}>
                        <path d={ICON.dq.split(' M9')[0]} />
                      </svg>
                      {entra ? '계정에 부여된 Entra ID 권한으로 역할이 정해져요' : '실제 서비스에서는 Entra ID 계정 권한으로 역할이 정해져요'}
                    </div>
                    <div style={{ display: 'flex', gap: 12 }}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ stroke: 'var(--f1D1D1F)', flex: 'none' }}>
                        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M5 7a4 4 0 1 0 8 0a4 4 0 1 0 -8 0 M19 8v6 M22 11h-6" />
                      </svg>
                      처음이라면 관리자에게 접근 권한을 요청하세요
                    </div>
                  </div>
                </>
              )}
              {stage === 'redirect' && (
                <>
                  <div className="l6-spin" style={{ width: 32, height: 32, borderRadius: '50%', border: '3px solid var(--fE5E5EA)', borderTopColor: 'var(--f1D1D1F)', boxSizing: 'border-box', marginBottom: 24 }} />
                  <h2 style={{ margin: '0 0 8px', fontSize: 24, fontWeight: 600 }}>Microsoft Entra ID로 이동하는 중</h2>
                  <p style={{ margin: 0, fontSize: 17, color: 'var(--f6E6E73)' }}>조직의 로그인 화면에서 계정을 확인합니다</p>
                </>
              )}
              {stage === 'denied' && (
                <>
                  <h2 style={{ margin: '0 0 8px', fontSize: 28, fontWeight: 600 }}>접근 권한이 없어요</h2>
                  <p style={{ margin: '0 0 28px', fontSize: 17, lineHeight: 1.55, color: 'var(--f6E6E73)' }}>
                    {name} 계정에는 {ROLE_LABEL[role]} 권한이 없어요. 관리자에게 권한을 요청해 주세요.
                  </p>
                  <button
                    type="button"
                    className="l6-btn"
                    onClick={() => setStage('select')}
                    style={{ font: 'inherit', width: '100%', fontSize: 17, minHeight: 50, borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}
                  >
                    다른 역할로 로그인
                  </button>
                  <button
                    type="button"
                    onClick={signOut}
                    style={{ font: 'inherit', width: '100%', fontSize: 15, minHeight: 44, marginTop: 8, borderRadius: 12, border: 0, background: 'none', color: 'var(--f6E6E73)', cursor: 'pointer' }}
                  >
                    다른 계정으로 로그인
                  </button>
                </>
              )}
              {stage === 'done' && (
                <>
                  <svg style={{ stroke: 'var(--f1D1D1F)' }} width="44" height="44" viewBox="0 0 24 24" fill="none" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0 M9 12l2 2 4-4" />
                  </svg>
                  <h2 style={{ margin: '20px 0 6px', fontSize: 28, fontWeight: 600 }}>환영합니다</h2>
                  <p style={{ margin: '0 0 28px', fontSize: 17, color: 'var(--f6E6E73)' }}>
                    {name} · {ROLE_LABEL[role]}
                  </p>
                  <button
                    type="button"
                    className="l6-btn"
                    onClick={enter}
                    style={{ font: 'inherit', width: '100%', fontSize: 17, minHeight: 50, borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}
                  >
                    {role === 'requester' ? '데이터 업로드하러 가기' : '마이그레이션 진행 현황으로'}
                  </button>
                </>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 20, fontSize: 13, color: 'var(--f6E6E73)' }}>
            <button type="button" onClick={back} style={{ font: 'inherit', fontSize: 13, border: 0, background: 'none', padding: 0, color: 'inherit', cursor: 'pointer' }}>
              소개로 돌아가기
            </button>
            <a href="#" style={{ textDecoration: 'none' }}>도움말</a>
            <a href="#" style={{ textDecoration: 'none' }}>개인정보 처리방침</a>
          </div>
        </section>
      </div>
    </div>
  );
}
