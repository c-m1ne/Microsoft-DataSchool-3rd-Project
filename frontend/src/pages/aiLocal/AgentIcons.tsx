// 2026-11-29(일) [타겟 모델 설계 에이전트 아이콘을 반짝임으로 바꿔 달라는 요청]으로 채워진 반짝임 마크 추가
// 2026-11-28(토) [순서 변경 손잡이를 눈에 띄게 해 달라는 요청]으로 점 6개 손잡이 아이콘 추가
// 2026-11-26(목) [타겟 표의 ⋯ 메뉴와 PK 표시에 쓰려고] 휴지통 · 열쇠 · 점 세 개 · 되돌리기 아이콘 추가
// 2026-11-17 [에이전트 아이콘을 크게·알아보기 쉽게] Unicode glyphs(◷ ＋ ⛶) → stroke SVG icons.
type IconName = 'history' | 'newChat' | 'expand' | 'collapse' | 'close' | 'send' | 'sparkle' | 'table' | 'plus' | 'check' | 'search' | 'database' | 'stop' | 'lock' | 'trash' | 'key' | 'dots' | 'grip' | 'undo' | 'fold';

const PATHS: Record<IconName, string> = {
  history: 'M3 12a9 9 0 1 0 3-6.7 M3 4v4h4 M12 7.5V12l3.2 1.9',
  newChat: 'M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  expand: 'M15 3h6v6 M9 21H3v-6 M21 3l-7 7 M3 21l7-7',
  collapse: 'M4 14h6v6 M20 10h-6V4 M14 10l7-7 M3 21l7-7',
  close: 'M18 6 6 18 M6 6l12 12',
  send: 'M12 19V5 M5 12l7-7 7 7',
  sparkle: 'M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z M19 3v4 M21 5h-4',
  table: 'M3 5h18v14H3z M3 10h18 M9 10v9',
  plus: 'M12 5v14 M5 12h14',
  check: 'M20 6 9 17l-5-5',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14 M21 21l-4.3-4.3',
  database: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6 M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  stop: 'M7 7h10v10H7z',
  lock: 'M5 11h14v10H5z M8 11V7a4 4 0 0 1 8 0v4',
  trash: 'M4 7h16 M10 11v6 M14 11v6 M6 7l1 12h10l1-12 M9 7V4h6v3',
  key: 'M12.5 8a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0z m-1.3 3.2 8 8 2-2-2-2 1.5-1.5-2-2-1.5 1.5-4-4',
  dots: 'M5 12h.01 M12 12h.01 M19 12h.01',
  grip: 'M9 6h.01 M15 6h.01 M9 12h.01 M15 12h.01 M9 18h.01 M15 18h.01',
  fold: 'M6 17l5-5-5-5 M13 17l5-5-5-5',
  undo: 'M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3',
};

export function AgentIcon({ name, size = 18, strokeWidth = 1.9 }: { name: IconName; size?: number; strokeWidth?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={PATHS[name]} /></svg>;
}

export function SparkleMark({ size = 18 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M28 8Q28 36 56 36Q28 36 28 64Q28 36 0 36Q28 36 28 8Z" transform="translate(0 -4)" />
    <path d="M52 4Q52 10 58 10Q52 10 52 16Q52 10 46 10Q52 10 52 4Z" />
  </svg>;
}
