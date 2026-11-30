// 2026-11-30(월) [요약 칸 이모티콘을 연한 파랑 원 + 남색 선 아이콘으로 바꿔 달라는 요청]으로 요약 칸 아이콘 컴포넌트 추가
import type { ReactNode } from 'react';

const CIRCLE = 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z';
const PATHS: Record<string, string[]> = {
  rows: ['M6 3h9l4 4v14H6z', 'M9 12h7', 'M9 16h7'],
  columns: ['M4 5h16v14H4z', 'M9.3 5v14', 'M14.7 5v14'],
  alert: [CIRCLE, 'M12 7.5v5.5', 'M12 16.5h.01'],
  bad: [CIRCLE, 'M9.2 9.2l5.6 5.6', 'M14.8 9.2l-5.6 5.6'],
  input: ['M12 4v10', 'M8 10.5l4 4 4-4', 'M4 15v4h16v-4'],
  ok: [CIRCLE, 'M8 12.5l3 3 5-6'],
  quarantine: [CIRCLE, 'M5.6 5.6l12.8 12.8'],
  blank: [CIRCLE, 'M8 12h8'],
};

export type BadgeIconName = keyof typeof PATHS;

/** 연한 파랑(모드별 --bF2F2F4) 원 안에 남색 선 아이콘. 글자 색은 --f1D1D1F를 따른다 */
export function BadgeIcon({ name }: { name: BadgeIconName }): ReactNode {
  return (
    <span aria-hidden="true" style={{ width: 44, height: 44, flex: 'none', borderRadius: '50%', background: 'var(--bF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--f1D1D1F)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {PATHS[name].map((d) => <path key={d} d={d} />)}
      </svg>
    </span>
  );
}
