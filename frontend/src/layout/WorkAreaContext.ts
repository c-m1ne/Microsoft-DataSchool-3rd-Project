// 2026-11-25(수) [작업 영역 요청]으로 단계 화면이 왼쪽 단계 목록 옆에 놓였는지 알려 주는 문맥 추가
import { createContext } from 'react';

/** true이면 지금 화면은 왼쪽 작업 영역(단계 목록) 옆에 놓여 있다 (관리자 · 조회자의 단계 화면) */
export const WorkAreaContext = createContext(false);
