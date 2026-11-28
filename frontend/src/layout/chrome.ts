// 2026-11-28(토) [하단바 위아래 크기를 조금 줄여 달라는 요청]으로 하단바 높이 56에서 48로 수정
// 2026-11-28(토) [하단바를 56px 검정 처리 상태 바로 바꿔서] 하단바 높이 36에서 56으로 수정
// 2026-11-25(수) [목업의 48px 상단 막대와 36px 상태 줄에 맞추려고] 막대 높이 상수 추가
export const HEADER_H = 48;
export const STATUS_H = 48;
/** 헤더 아래 선 1px (하단바는 선이 없다) */
export const CHROME_H = HEADER_H + STATUS_H + 1;
/** 요청사는 하단바가 없어서 상단바 아래 선까지만 차지한다 */
export const chromeHeight = (isRequester: boolean) => (isRequester ? HEADER_H + 1 : CHROME_H);
