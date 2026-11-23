// 2026-11-04(수) [화면설계서 SCR-004 회원사 검색 선택 구현]로 회원사 선택 컴포넌트 추가
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SelectableMember } from '../../data/types';

const RECENT_KEY = 'maps-recent-teams';
const MAX_HITS = 8;

function loadRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveRecent(ids: string[]) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(ids.slice(0, 5)));
  } catch {
    /* 저장소를 못 쓰는 환경 */
  }
}

interface Props {
  members: SelectableMember[];
  selected: SelectableMember | null;
  fileCount: number;
  locked?: boolean;
  // 2026-11-18(수) [회원사 계정은 연결된 회원사로만 업로드해서] 계정에 연결된 회원사로 고정된 경우 변경 버튼을 숨기도록 추가
  fixed?: boolean;
  // 2026-11-23(월) [여러 회원사에 속한 계정이 회원사를 바꿀 수 있게] 고정된 회원사에서 선택 화면으로 돌아가는 동작 추가
  onSwitch?: () => void;
  onSelect: (m: SelectableMember) => void;
}

export function MemberPicker({ members, selected, fileCount, locked, fixed, onSwitch, onSelect }: Props) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(false);
  const [hi, setHi] = useState(0);
  const [recent, setRecent] = useState<string[]>(loadRecent);
  const inputRef = useRef<HTMLInputElement>(null);

  const picking = !selected || editing;
  const q = query.trim().toLowerCase();
  const hits = useMemo(
    () => (q ? members.filter((m) => `${m.company} ${m.industry}`.toLowerCase().includes(q)) : []),
    [members, q],
  );
  const recentMembers = recent.map((id) => members.find((m) => m.id === id)).filter((m): m is SelectableMember => !!m);

  useEffect(() => setHi(0), [q]);

  const pick = (m: SelectableMember) => {
    const next = [m.id, ...recent.filter((x) => x !== m.id)].slice(0, 5);
    setRecent(next);
    saveRecent(next);
    setQuery('');
    setEditing(false);
    onSelect(m);
  };

  // 2026-11-18(수) [회원사 화면은 업로드 · 제출 용어만 쓰려고] 회원사 선택 안내 문구 수정
  const sub = locked
    ? '제출을 시작해서 바꿀 수 없어요'
    : fixed
      ? '로그인한 계정에 연결된 회원사예요'
      : selected
      ? fileCount > 0
        ? '회원사를 바꾸면 추가한 파일을 비워요'
        : '업로드하는 파일은 모두 이 회원사의 데이터로 기록돼요'
      : '파일을 받을 회원사를 먼저 고르세요';

  return (
    <section
      aria-label="회원사 선택"
      style={{ position: 'relative', zIndex: 3, background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '20px 24px 22px', marginBottom: 12 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <span style={{ width: 24, height: 24, borderRadius: 12, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>1</span>
        <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>{fixed ? '회원사' : '회원사 선택'}</h2>
        <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{sub}</span>
      </div>

      {members.length === 0 && (
        <div style={{ fontSize: 14, color: 'var(--f6E6E73)', padding: '6px 0' }}>활성 상태인 회원사가 없어요. 회원사 관리에서 먼저 등록해 주세요.</div>
      )}

      {selected && !editing && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, minHeight: 56, padding: '6px 6px 6px 16px', borderRadius: 14, background: 'var(--bF5F5F7)' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 12.5, color: 'var(--f6E6E73)' }}>{selected.industry}</div>
            <div style={{ fontSize: 17, fontWeight: 600 }}>{selected.company}</div>
          </div>
          {!locked && fixed && onSwitch && (
            <button
              type="button"
              onClick={onSwitch}
              style={{ font: 'inherit', fontSize: 13, fontWeight: 500, minHeight: 34, padding: '0 14px', borderRadius: 9, border: 0, background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}
            >
              회원사 바꾸기
            </button>
          )}
          {!locked && !fixed && (
            <button
              type="button"
              onClick={() => {
                setEditing(true);
                window.setTimeout(() => inputRef.current?.focus(), 0);
              }}
              style={{ font: 'inherit', fontSize: 13, fontWeight: 500, minHeight: 34, padding: '0 14px', borderRadius: 9, border: 0, background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}
            >
              변경
            </button>
          )}
        </div>
      )}

      {picking && members.length > 0 && (
        <>
          <div style={{ position: 'relative' }}>
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-expanded={q.length > 0}
              aria-label="회원사 찾기"
              autoComplete="off"
              placeholder="회원사 이름으로 찾기"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setHi((v) => Math.min(Math.min(hits.length, MAX_HITS) - 1, v + 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setHi((v) => Math.max(0, v - 1));
                } else if (e.key === 'Enter' && hits[hi]) {
                  e.preventDefault();
                  pick(hits[hi]);
                }
              }}
              className="e-field"
              style={{ font: 'inherit', fontSize: 16, width: '100%', boxSizing: 'border-box', minHeight: 48, border: 0, borderRadius: 12, padding: '0 14px', background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)' }}
            />
            {q.length > 0 && (
              <div
                role="listbox"
                aria-label="찾은 회원사"
                style={{ position: 'absolute', left: 0, right: 0, top: 'calc(100% + 6px)', zIndex: 5, background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 14, boxShadow: '0 16px 40px rgba(0,0,0,.14)', padding: 6, maxHeight: 360, overflowY: 'auto' }}
              >
                {hits.slice(0, MAX_HITS).map((m, i) => (
                  <button
                    key={m.id}
                    type="button"
                    role="option"
                    aria-selected={i === hi}
                    onClick={() => pick(m)}
                    onMouseOver={() => setHi(i)}
                    style={{ font: 'inherit', display: 'flex', alignItems: 'center', gap: 10, width: '100%', border: 0, borderRadius: 10, padding: '10px 12px', textAlign: 'left', cursor: 'pointer', background: i === hi ? 'var(--bF2F2F4)' : 'transparent', color: 'var(--f1D1D1F)' }}
                  >
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <b style={{ fontWeight: 600 }}>{m.company}</b>
                    </span>
                    <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{m.industry}</span>
                  </button>
                ))}
                {hits.length > MAX_HITS && (
                  <div style={{ padding: '8px 12px', fontSize: 13, color: 'var(--f6E6E73)' }}>{hits.length - MAX_HITS}개 더 있어요 · 더 입력해 좁혀 보세요</div>
                )}
                {hits.length === 0 && (
                  <div style={{ padding: '14px 12px' }}>
                    <div style={{ fontSize: 14, fontWeight: 600 }}>찾는 회원사가 없어요</div>
                    <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginTop: 2 }}>활성 상태인 회원사만 고를 수 있어요</div>
                  </div>
                )}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 12, minHeight: 34 }}>
            {q.length === 0 && recentMembers.length > 0 && (
              <>
                <span style={{ fontSize: 13, color: 'var(--f6E6E73)', marginRight: 4 }}>최근 사용</span>
                {recentMembers.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => pick(m)}
                    style={{ font: 'inherit', fontSize: 13, fontWeight: 500, minHeight: 34, padding: '0 13px', borderRadius: 9, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}
                  >
                    {m.company}
                  </button>
                ))}
              </>
            )}
            {editing && (
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setQuery('');
                }}
                style={{ font: 'inherit', marginLeft: 'auto', fontSize: 13, fontWeight: 500, minHeight: 34, padding: '0 13px', borderRadius: 9, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}
              >
                취소
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
