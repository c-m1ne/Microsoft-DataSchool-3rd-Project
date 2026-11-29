// 2026-11-29(일) [DQ 결과 화면 3단계: 격리 상세] 격리 행의 사유 문구와 페이지 범위 계산 추가
import { semanticLabel } from './dqSemantic.mjs';

/** 격리 사유 문구. 의미 타입이 있으면 형식 불일치로, 없으면 규칙 ID 그대로, 둘 다 없으면 조회 불가 */
export function failureReason(f) {
  if (f.semanticType) return `${semanticLabel(f.semanticType)} 형식이 맞지 않아요`;
  return f.ruleId || '사유 조회 불가';
}

/** 한 페이지의 범위 글. 격리 행이 없으면 null */
export function pageRange(total, offset, count) {
  if (!Number.isFinite(total) || total <= 0 || count <= 0) return null;
  return { from: offset + 1, to: offset + count, total };
}

/** 이전 · 다음 페이지 시작 위치. 없으면 null */
export function pageOffsets(total, offset, size) {
  return {
    prev: offset > 0 ? Math.max(0, offset - size) : null,
    next: offset + size < total ? offset + size : null,
  };
}
