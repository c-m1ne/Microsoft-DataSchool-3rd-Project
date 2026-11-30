// 2026-11-30(월) [서큘러 랜딩에 붓으로 그리는 이펙트(2안: 붓질 여러 번 겹쳐 그리기) 요청]으로 붓질 좌표 · 타이밍 추가
/** 2400x1350 기준 좌표의 굵은 곡선. 이 곡선이 지나간 자리만 곡선 다발 그림이 드러난다 */
export interface Stroke { d: string; w: number; delay: number; dur: number; ease: string }

export const TR_STROKES: Stroke[] = [
  { d: 'M1700 -158 Q2383 65 2550 494', w: 170, delay: 1.3, dur: 1.73, ease: 'cubic-bezier(.22,.62,.3,1)' },
  { d: 'M1700 -109 Q2404 135 2550 557', w: 170, delay: 0.95, dur: 1.81, ease: 'cubic-bezier(.22,.62,.3,1)' },
  { d: 'M1700 -60 Q2425 205 2550 620', w: 170, delay: 0.44, dur: 1.54, ease: 'cubic-bezier(.22,.62,.3,1)' },
  { d: 'M1700 -11 Q2446 275 2550 683', w: 170, delay: 0.67, dur: 2.3, ease: 'cubic-bezier(.22,.62,.3,1)' },
  { d: 'M1700 38 Q2467 345 2550 746', w: 170, delay: 0.2, dur: 1.69, ease: 'cubic-bezier(.22,.62,.3,1)' },
];

export const BR_STROKES: Stroke[] = [
  { d: 'M1200 1362 Q1908 753 2520 787', w: 170, delay: 1.16, dur: 2.04, ease: 'cubic-bezier(.22,.62,.3,1)' },
  { d: 'M1200 1395 Q1922 800 2520 829', w: 170, delay: 1.39, dur: 2.04, ease: 'cubic-bezier(.22,.62,.3,1)' },
  { d: 'M1200 1427 Q1936 847 2520 871', w: 170, delay: 0.52, dur: 1.54, ease: 'cubic-bezier(.22,.62,.3,1)' },
  { d: 'M1200 1460 Q1950 893 2520 913', w: 170, delay: 2.03, dur: 1.51, ease: 'cubic-bezier(.22,.62,.3,1)' },
  { d: 'M1200 1493 Q1964 940 2520 955', w: 170, delay: 1.77, dur: 2.16, ease: 'cubic-bezier(.22,.62,.3,1)' },
  { d: 'M1200 1525 Q1978 987 2520 997', w: 170, delay: 0.9, dur: 1.54, ease: 'cubic-bezier(.22,.62,.3,1)' },
  { d: 'M1200 1558 Q1992 1033 2520 1039', w: 170, delay: 2.21, dur: 2.18, ease: 'cubic-bezier(.22,.62,.3,1)' },
  { d: 'M1200 1593 Q2007 1083 2520 1084', w: 170, delay: 2.6, dur: 1.72, ease: 'cubic-bezier(.22,.62,.3,1)' },
  { d: 'M1200 1628 Q2022 1133 2520 1129', w: 170, delay: 3.0, dur: 1.81, ease: 'cubic-bezier(.22,.62,.3,1)' },
];
