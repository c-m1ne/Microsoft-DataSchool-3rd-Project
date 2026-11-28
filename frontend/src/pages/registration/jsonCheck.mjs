// 2026-11-28(토) [JSON 업로드를 받게 돼서] 파이프라인 조건(평면 객체 배열, 키 중복 없음)을 올리기 전에 검사하는 함수 추가
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** 파싱한 JSON이 파이프라인이 받는 모양인지 본다. 문제가 있으면 안내 문구, 없으면 null */
export function jsonShapeProblem(value) {
  if (!Array.isArray(value)) return '최상위가 객체 배열 [{…}, {…}]이어야 해요. {"data":[…]} 같은 모양이나 단일 객체는 받지 않아요';
  if (value.length === 0) return '데이터가 없어요. 객체가 한 건 이상 들어 있어야 해요';
  const keys = new Map();
  for (let i = 0; i < value.length; i++) {
    const row = value[i];
    if (!isPlain(row)) return `${i + 1}번째 항목이 객체가 아니에요`;
    for (const [k, v] of Object.entries(row)) {
      if (k.trim() === '') return `${i + 1}번째 객체에 이름이 비어 있는 키가 있어요`;
      if (v !== null && typeof v === 'object') return `${i + 1}번째 객체의 "${k}" 값이 객체나 배열이에요. 중첩 구조는 받지 않아요`;
      const lower = k.toLowerCase();
      const seen = keys.get(lower);
      if (seen !== undefined && seen !== k) return `키 "${seen}"와 "${k}"가 대소문자만 달라서 겹쳐요`;
      keys.set(lower, k);
    }
  }
  if (keys.size === 0) return '모든 객체가 비어 있어요. 값이 있는 키가 한 개 이상 필요해요';
  return null;
}
