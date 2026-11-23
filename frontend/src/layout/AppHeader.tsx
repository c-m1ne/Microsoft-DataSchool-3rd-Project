// 2026-11-04(수) [화면설계서 CMN-001~005 구현]로 상단 헤더(주 메뉴 · 알림 · 모드 · 계정) 추가
import { useState, type CSSProperties } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { navFor, ROUTES } from '../routes';
import { useSession } from '../session/SessionContext';
import { ROLE_LABEL } from '../session/types';
import { THEME_OPTIONS, useTheme } from '../theme/ThemeContext';
import { BellIcon, LogOutIcon, SearchIcon } from './icons';

/** 알림 한 건. 연동 전에는 비어 있다. */
export interface NotificationItem {
  id: string;
  title: string;
  detail: string;
  path: string;
}

interface Props {
  notifications: NotificationItem[];
}

const popStyle: CSSProperties = {
  position: 'absolute',
  top: 56,
  background: 'var(--bFFFFFF)',
  border: '1px solid var(--fE5E5EA)',
  borderRadius: 14,
  boxShadow: '0 12px 32px rgba(0,0,0,.12)',
  zIndex: 6,
};

export function AppHeader({ notifications }: Props) {
  const { session, signOut } = useSession();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();
  const [bellOpen, setBellOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  if (!session) return null;
  const role = session.role;
  const isRequester = role === 'requester';
  const hasNoti = notifications.length > 0;
  const nav = navFor(role);

  const goHome = () => navigate(isRequester ? ROUTES.landing : ROUTES.progress);

  return (
    <header
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 5,
        background: 'rgba(var(--paper-rgb),.88)',
        backdropFilter: 'saturate(180%) blur(20px)',
        borderBottom: '1px solid var(--fE5E5EA)',
      }}
    >
      <div
        style={{
          maxWidth: 1360,
          margin: '0 auto',
          height: 60,
          padding: '0 40px',
          display: 'flex',
          alignItems: 'center',
          gap: 20,
        }}
      >
        <button
          type="button"
          onClick={goHome}
          style={{
            font: 'inherit',
            border: 0,
            background: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            color: 'var(--f1D1D1F)',
            padding: 0,
            minHeight: 44,
            whiteSpace: 'nowrap',
          }}
        >
          {/* 2026-11-23(월) [브랜드를 MAPS로 바꾸고 아이콘을 없애려고] 좌측 아이콘 제거, 이름을 'MAPS 흩어진 데이터를, 하나의 표준으로'로 수정 */}
          <span style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.01em' }}>MAPS</span>
          <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--f6E6E73)' }}>흩어진 데이터를, 하나의 표준으로</span>
        </button>

        <nav aria-label="주 메뉴" style={{ display: 'flex', gap: 0, marginLeft: 24 }}>
          {nav.map((n) => (
            <NavLink
              key={n.path}
              to={n.path}
              style={({ isActive }) => ({
                font: 'inherit',
                fontSize: 15,
                textDecoration: 'none',
                color: isActive ? 'var(--f1D1D1F)' : 'var(--f6E6E73)',
                fontWeight: isActive ? 600 : 400,
                minHeight: 44,
                padding: '0 11px',
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                whiteSpace: 'nowrap',
              })}
            >
              {({ isActive }) => (
                <>
                  {n.label}
                  <span
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      left: 11,
                      right: 11,
                      bottom: 8,
                      height: 2,
                      background: isActive ? 'var(--f1D1D1F)' : 'transparent',
                    }}
                  />
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
          {!isRequester && (
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                background: 'var(--bF2F2F4)',
                borderRadius: 10,
                height: 36,
                padding: '0 12px',
                color: 'var(--f6E6E73)',
                width: 190,
              }}
            >
              <SearchIcon size={15} />
              <input
                aria-label="검색"
                placeholder="파일, 컬럼, 규칙 검색"
                style={{
                  border: 0,
                  outline: 0,
                  background: 'none',
                  font: 'inherit',
                  fontSize: 14,
                  flex: 1,
                  minWidth: 0,
                  color: 'var(--f1D1D1F)',
                }}
              />
            </label>
          )}

          <div
            role="radiogroup"
            aria-label="화면 모드"
            style={{ display: 'inline-flex', background: 'var(--bE8E8ED)', borderRadius: 9, padding: 2 }}
          >
            {THEME_OPTIONS.map(([key, label]) => {
              const on = theme === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  title={`${label} 모드`}
                  onClick={() => setTheme(key)}
                  style={{
                    font: 'inherit',
                    fontSize: 12,
                    border: 0,
                    borderRadius: 7,
                    minHeight: 28,
                    padding: '0 10px',
                    cursor: 'pointer',
                    background: on ? 'var(--bFFFFFF)' : 'transparent',
                    boxShadow: on ? '0 1px 2px rgba(0,0,0,.12)' : 'none',
                    color: 'var(--f1D1D1F)',
                    fontWeight: on ? 600 : 400,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {!isRequester && (
            <button
              type="button"
              aria-label="알림"
              aria-expanded={bellOpen}
              onClick={() => {
                setBellOpen((v) => !v);
                setMenuOpen(false);
              }}
              style={{
                position: 'relative',
                width: 44,
                height: 44,
                borderRadius: 10,
                border: 0,
                background: bellOpen ? 'var(--bF2F2F4)' : 'transparent',
                cursor: 'pointer',
                color: 'var(--f1D1D1F)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <BellIcon />
              {hasNoti && (
                <span
                  style={{
                    position: 'absolute',
                    top: 10,
                    right: 11,
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: 'var(--f1D1D1F)',
                    border: '2px solid var(--fFFFFFF)',
                  }}
                />
              )}
            </button>
          )}

          <button
            type="button"
            aria-label="계정과 권한"
            aria-expanded={menuOpen}
            onClick={() => {
              setMenuOpen((v) => !v);
              setBellOpen(false);
            }}
            style={{
              font: 'inherit',
              border: 0,
              background: menuOpen ? 'var(--bF2F2F4)' : 'transparent',
              borderRadius: 22,
              minHeight: 44,
              padding: '0 6px',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              cursor: 'pointer',
              color: 'var(--f1D1D1F)',
            }}
          >
            <span
              style={{
                width: 32,
                height: 32,
                borderRadius: '50%',
                background: 'var(--b1D1D1F)',
                color: 'var(--fFFFFFF)',
                fontSize: 13,
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              M
            </span>
            <span style={{ fontSize: 13, fontWeight: 500, paddingRight: 6, whiteSpace: 'nowrap' }}>
              {ROLE_LABEL[role]}
            </span>
          </button>
        </div>
      </div>

      {bellOpen && (
        <section className="e-pop" aria-label="알림 목록" style={{ ...popStyle, right: 140, width: 340, padding: 6 }}>
          <div style={{ padding: '10px 10px 4px', fontSize: 13, fontWeight: 600, color: 'var(--f6E6E73)' }}>알림</div>
          {hasNoti ? (
            notifications.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => {
                  setBellOpen(false);
                  navigate(a.path);
                }}
                style={{
                  font: 'inherit',
                  width: '100%',
                  textAlign: 'left',
                  border: 0,
                  background: 'none',
                  borderRadius: 10,
                  padding: 10,
                  cursor: 'pointer',
                  color: 'var(--f1D1D1F)',
                  display: 'block',
                }}
              >
                <span style={{ display: 'block', fontSize: 15, fontWeight: 500 }}>{a.title}</span>
                <span style={{ display: 'block', fontSize: 13, color: 'var(--f6E6E73)', marginTop: 2 }}>{a.detail}</span>
              </button>
            ))
          ) : (
            <div style={{ padding: '18px 10px 20px', fontSize: 14, color: 'var(--f6E6E73)' }}>새 알림이 없어요.</div>
          )}
        </section>
      )}

      {menuOpen && (
        <section className="e-pop" aria-label="계정과 권한" style={{ ...popStyle, right: 40, width: 320, padding: 16 }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>{session.displayName}</div>
          <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{ROLE_LABEL[role]} · Microsoft Entra ID</div>
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              signOut();
              navigate(ROUTES.landing);
            }}
            style={{
              font: 'inherit',
              width: '100%',
              marginTop: 14,
              minHeight: 44,
              borderRadius: 10,
              border: 0,
              background: 'var(--bF2F2F4)',
              color: 'var(--f1D1D1F)',
              fontSize: 15,
              fontWeight: 500,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
            }}
          >
            <LogOutIcon size={16} />
            로그아웃
          </button>
        </section>
      )}
    </header>
  );
}
