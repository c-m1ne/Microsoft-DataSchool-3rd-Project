// 2026-11-28(토) [처리할 일 바를 하단바로 옮기는 개편]으로 하단바 높이(BAR_H)와 역할별 고정 영역 높이(chromeHeight) 추가
// 2026-11-25(수) [목업의 48px 상단 막대와 36px 상태 줄에 맞추려고] 막대 높이 상수 추가
export const HEADER_H = 48;
export const BAR_H = 56;
/** 상단바 아래 선 1px. 하단바는 요청사에게 없다 */
export function chromeHeight(isRequester: boolean): number {
  return HEADER_H + 1 + (isRequester ? 0 : BAR_H);
}
