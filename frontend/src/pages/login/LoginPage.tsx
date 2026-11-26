// 2026-11-26(목) [Microsoft 계정 선택 화면처럼 각지게 해 달라는 요청]으로 로그인 · 이동 중 화면의 모서리를 각지게 수정
// 2026-11-24(화) [로그인을 가운데 한 장으로 단순하게 하려고] 제목과 흐름 박스를 없애고 가운데 로그인 카드로 수정, Microsoft 로고 추가, 소개로 돌아가기를 메인화면으로 돌아가기로 변경, 역할 버튼 설명 문구 제거, 배경 선 배치를 메인 화면과 같게 수정
// 2026-11-24(화) [화면에 보이는 멘트를 없애려고] 오늘의 흐름 제목 줄 제거
// 2026-11-24(화) [로그인 안내를 Microsoft 계정 기준으로 줄이려고] 안내 문구 수정, Entra ID 권한 안내 제거
// 2026-11-24(화) [소개 문구를 로그인 안내 한 줄로 줄이려고] 제목 수정, 설명 문구와 예시 화면 표시 제거
// 2026-11-24(화) [랜딩과 같은 모습으로 맞추려고] 왼쪽 위 문구를 MAPS 로고로 바꾸고 배경과 박스형 흐름 카드 적용, 처리방침 링크 연결
// 2026-11-04(수) [화면설계서 SCR-002 구현]로 요청사 · 관리자 로그인 화면 추가
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ROUTES } from '../../routes';
import { storedRole } from '../../session/entra';
import { useSession } from '../../session/SessionContext';
import { ROLE_LABEL, type Role } from '../../session/types';
import { HeroBackground } from '../landing/HeroBackground';
import { Logo } from '../landing/LandingLayout';
import { ICON } from '../landing/landingContent';

const FONT =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif";

// 2026-11-11(수) [개발계에서 Entra ID 로그인 사용]으로 역할 없는 계정 안내 단계(denied) 추가
type Stage = 'select' | 'redirect' | 'done' | 'denied';

const CHOICES: ReadonlyArray<{ role: Extract<Role, 'requester' | 'admin'>; title: string; icon: string }> = [
  // 2026-11-18(수) [용어를 회원사로 통일하고 업로드 · 제출 용어로 맞추려고] 회원사 로그인 문구 수정
  { role: 'requester', title: '회원사 로그인', icon: ICON.reg },
  { role: 'admin', title: '관리자 로그인', icon: ICON.dqr },
];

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
    <div className="l6-root" style={{ fontFamily: FONT, fontVariantNumeric: 'tabular-nums', WebkitFontSmoothing: 'antialiased', color: 'var(--f1D1D1F)', background: 'var(--bF5F5F7)', minHeight: '100vh', position: 'relative', overflow: 'hidden' }}>
      <div className="l6-bgwrap">
        <HeroBackground w={1440} h={700} seed={11} />
      </div>
      <div style={{ position: 'relative', zIndex: 1, minHeight: '100vh', padding: '36px 72px 28px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
          <button
            type="button"
            onClick={back}
            aria-label="MAPS 메인으로"
            style={{ font: 'inherit', border: 0, background: 'none', padding: 0, cursor: 'pointer', color: 'var(--f1D1D1F)', display: 'flex', alignItems: 'center', minHeight: 44 }}
          >
            <Logo size={26} />
          </button>
          <button
            type="button"
            onClick={back}
            style={{ font: 'inherit', fontSize: 14, border: 0, background: 'none', padding: 0, minHeight: 44, color: 'var(--f6E6E73)', cursor: 'pointer' }}
          >
            메인화면으로 돌아가기
          </button>
        </div>
        <section aria-label="로그인" style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px 0' }}>
          <div className="l6-in l6-d2 l6-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, marginBottom: 22 }}>
              <img src={`${import.meta.env.BASE_URL}ms-mark.png`} alt="" width={28} height={28} style={{ display: 'block' }} />
              <span style={{ fontSize: 21, fontWeight: 600, letterSpacing: -0.3, color: 'var(--f424245)' }}>Microsoft</span>
            </div>
              {stage === 'select' && (
                <>
                  <h2 style={{ margin: '0 0 8px', fontSize: 32, fontWeight: 600, letterSpacing: -0.4 }}>로그인</h2>
                  <p style={{ margin: '0 0 28px', fontSize: 17, color: 'var(--f6E6E73)' }}>Microsoft 계정으로 로그인해 주세요</p>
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
                          minHeight: 64,
                          padding: '12px 16px',
                          borderRadius: 2,
                          border: '1px solid var(--fC7C7CC)',
                          background: 'var(--bFFFFFF)',
                          color: 'var(--f1D1D1F)',
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <span style={{ width: 40, height: 40, borderRadius: 2, background: 'var(--bF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <svg style={{ stroke: 'var(--f1D1D1F)' }} width="20" height="20" viewBox="0 0 24 24" fill="none" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d={c.icon} />
                          </svg>
                        </span>
                        <span style={{ minWidth: 0 }}>
                          <span style={{ display: 'block', fontSize: 16, fontWeight: 600 }}>{c.title}</span>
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
                    style={{ font: 'inherit', width: '100%', fontSize: 17, minHeight: 50, borderRadius: 2, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}
                  >
                    다른 역할로 로그인
                  </button>
                  <button
                    type="button"
                    onClick={signOut}
                    style={{ font: 'inherit', width: '100%', fontSize: 15, minHeight: 44, marginTop: 8, borderRadius: 2, border: 0, background: 'none', color: 'var(--f6E6E73)', cursor: 'pointer' }}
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
                    style={{ font: 'inherit', width: '100%', fontSize: 17, minHeight: 50, borderRadius: 2, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}
                  >
                    {role === 'requester' ? '데이터 업로드하러 가기' : '마이그레이션 진행 현황으로'}
                  </button>
                </>
              )}
          </div>
        </section>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20, flexWrap: 'wrap', fontSize: 13, color: 'var(--f6E6E73)' }}>
          <span style={{ fontSize: 12 }}>MAPS · Mapping Alignment Pathfinding Standardization</span>
          <div style={{ display: 'flex', gap: 20 }}>
            <a href="#" style={{ textDecoration: 'none' }}>도움말</a>
            <Link to={ROUTES.landingPrivacy} target="_blank" rel="noopener" style={{ textDecoration: 'none' }}>개인정보 처리방침</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
