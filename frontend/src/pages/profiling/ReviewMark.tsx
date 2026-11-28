// 2026-11-28(토) [프로파일링 리뷰에서 확인이 남은 영역을 개발계에서 표시하려고] 빨강(컬럼 없음) · 주황(의미 확인) 박스 추가
import type { CSSProperties, ReactNode } from 'react';
import { env } from '../../config/env';

const COLOR = { red: '#E5251B', orange: '#E58A00' } as const;
const TAG = { red: '빨강 · 컬럼 없음', orange: '주황 · 의미 확인' } as const;

/** 개발계에서만 박스와 이름표를 붙인다. 운영계(설정 꺼짐)에서는 자식만 그대로 그린다 */
export function ReviewMark({ kind, note, children, style }: { kind: 'red' | 'orange'; note: string; children: ReactNode; style?: CSSProperties }) {
  if (!env.showReviewMarks) return <>{children}</>;
  return (
    <div title={note} style={{ position: 'relative', border: `2px solid ${COLOR[kind]}`, borderRadius: 4, padding: 4, ...style }}>
      <span style={{ position: 'absolute', top: -10, left: 6, padding: '1px 6px', borderRadius: 2, background: COLOR[kind], color: '#FFFFFF', fontSize: 10.5, fontWeight: 700, lineHeight: '15px', whiteSpace: 'nowrap', zIndex: 2 }}>{TAG[kind]}</span>
      {children}
    </div>
  );
}

/** 표 머리글처럼 박스를 씌우기 어려운 곳에 붙이는 작은 점 */
export function MarkDot({ kind, note }: { kind: 'red' | 'orange'; note: string }) {
  if (!env.showReviewMarks) return null;
  return <span role="img" aria-label={TAG[kind]} title={note} style={{ display: 'inline-block', width: 8, height: 8, marginLeft: 6, borderRadius: '50%', background: COLOR[kind], verticalAlign: 'middle' }} />;
}

/** 화면 위쪽에 한 번 붙이는 범례 */
export function ReviewMarkLegend() {
  if (!env.showReviewMarks) return null;
  return (
    <div role="note" style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', padding: '8px 12px', marginBottom: 16, border: '1px dashed var(--fD1D1D6)', borderRadius: 4, fontSize: 12.5, color: 'var(--f3A3A3C)' }}>
      <b>개발계 확인용 표시</b>
      <span><span style={{ display: 'inline-block', width: 10, height: 10, border: `2px solid ${COLOR.red}`, borderRadius: 2, marginRight: 6, verticalAlign: 'middle' }} />빨강: 데이터에 컬럼이 없어 아직 못 만든 곳</span>
      <span><span style={{ display: 'inline-block', width: 10, height: 10, border: `2px solid ${COLOR.orange}`, borderRadius: 2, marginRight: 6, verticalAlign: 'middle' }} />주황: 컬럼은 있지만 뜻을 데이터 팀에 확인 중인 곳</span>
    </div>
  );
}
