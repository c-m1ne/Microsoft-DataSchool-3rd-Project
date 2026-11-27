// 2026-11-27(금) [우리 브랜드 색이 화면 곳곳에 자연스럽게 녹아들게 하려고] 백엔드 로그 실패 건수 배지 색을 모드별 토큰으로 수정
// 2026-11-09(월) [백엔드 응답이 화면에 안 보여 원인 파악이 어려워서] 화면별 응답 확인 버튼 · 팝업 추가
import { useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { apiLog } from '../data/apiLog';
import { Modal } from './Modal';

const badge = (status: number | null, cancelled?: boolean): { bg: string; fg: string; text: string } =>
  cancelled ? { bg: 'var(--bF2F2F4)', fg: 'var(--f6E6E73)', text: '요청 취소' }
  : status === null ? { bg: '#FFE5E5', fg: '#B3261E', text: '연결 실패' }
  : status < 300 ? { bg: '#E3F6E8', fg: '#1E7A3C', text: String(status) }
  : { bg: '#FFE5E5', fg: '#B3261E', text: String(status) };

function pretty(t: string): string {
  try { return JSON.stringify(JSON.parse(t), null, 2); } catch { return t; }
}

/** 오른쪽 아래 버튼을 누르면 이 화면에서 오간 백엔드 요청 · 응답을 팝업으로 보여준다 */
export function ApiInspector() {
  const entries = useSyncExternalStore(apiLog.subscribe, apiLog.get);
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [pick, setPick] = useState<number | null>(null);

  const shown = all ? entries : entries.filter((e) => e.page === pathname);
  const failed = shown.some((e) => !e.cancelled && (e.status === null || e.status >= 400));
  const cur = shown.find((e) => e.id === pick) ?? shown[0];

  return (
    <>
      <button
        type="button"
        onClick={() => { setPick(null); setOpen(true); }}
        aria-label="백엔드 로그"
        // 2026-11-26(목) [MAPS 에이전트 버튼과 겹쳐서] 백엔드 로그 보기 버튼을 오른쪽 아래에서 왼쪽 아래(레일 · 작업 영역 목록 오른쪽)로 이동
        // 2026-11-27(금) [버튼 이름을 줄이고 더 왼쪽에 두라는 요청]으로 이름을 '백엔드 로그'로, 위치를 왼쪽 메뉴 바로 오른쪽(left 72)으로 수정
        style={{ position: 'fixed', left: 72, bottom: 20, zIndex: 60, border: 0, borderRadius: 999, padding: '10px 16px', font: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer', background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', boxShadow: '0 6px 20px rgba(0,0,0,.22)' }}
      >
        백엔드 로그{shown.length > 0 && <span style={{ marginLeft: 8, padding: '1px 7px', borderRadius: 999, background: failed ? 'var(--inspector-fail, #FF453A)' : 'rgba(255,255,255,.22)', fontSize: 12 }}>{shown.length}</span>}
      </button>
      {open && (
        <Modal label="백엔드 로그" width={1040} onClose={() => setOpen(false)}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>백엔드 로그</h2>
            <span style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>{all ? '모든 화면' : '이 화면'}</span>
            <button type="button" onClick={() => setAll(!all)} style={{ marginLeft: 'auto', font: 'inherit', fontSize: 13, border: 0, borderRadius: 8, padding: '6px 12px', cursor: 'pointer', background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)' }}>{all ? '이 화면만 보기' : '모든 화면 보기'}</button>
            <button type="button" onClick={() => apiLog.clear()} style={{ font: 'inherit', fontSize: 13, border: 0, borderRadius: 8, padding: '6px 12px', cursor: 'pointer', background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)' }}>비우기</button>
          </div>
          {shown.length === 0 ? (
            <p style={{ margin: '24px 0', color: 'var(--f6E6E73)', fontSize: 14 }}>아직 이 화면에서 백엔드로 보낸 요청이 없어요. 저장 같은 동작을 한 뒤 다시 열어 보세요. 요청 자체가 없다면 버튼이 동작하지 않은 것이에요.</p>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: '280px minmax(0, 1fr)', gap: 14 }}>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6, height: 'calc(100vh - 220px)', overflow: 'auto' }}>
                {shown.map((e) => {
                  const b = badge(e.status, e.cancelled);
                  return (
                    <li key={e.id}>
                      <button type="button" onClick={() => setPick(e.id)} style={{ width: '100%', textAlign: 'left', font: 'inherit', fontSize: 13, border: 0, borderRadius: 10, padding: '8px 10px', cursor: 'pointer', background: cur?.id === e.id ? 'var(--bF2F2F4)' : 'transparent', color: 'var(--f1D1D1F)' }}>
                        <span style={{ display: 'inline-block', marginRight: 6, padding: '1px 7px', borderRadius: 999, background: b.bg, color: b.fg, fontSize: 11.5, fontWeight: 700 }}>{b.text}</span>
                        <b>{e.method}</b> {e.path}
                        <div style={{ fontSize: 11.5, color: 'var(--f6E6E73)', marginTop: 2 }}>{e.at} · {e.ms}ms</div>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {cur && (
                <div style={{ minWidth: 0, height: 'calc(100vh - 220px)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {cur.request && <Block title="보낸 내용" text={pretty(cur.request)} />}
                  <Block title="받은 응답" text={pretty(cur.response)} />
                </div>
              )}
            </div>
          )}
        </Modal>
      )}
    </>
  );
}

function Block({ title, text }: { title: string; text: string }) {
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--f6E6E73)', marginBottom: 4 }}>{title}</div>
      <pre style={{ margin: 0, padding: 12, borderRadius: 10, background: 'var(--bF2F2F4)', fontSize: 12.5, lineHeight: 1.5, flex: 1, minHeight: 160, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word', userSelect: 'text' }}>{text}</pre>
    </div>
  );
}
