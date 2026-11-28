// 2026-11-29(일) [프로파일링과 프로파일링 리뷰를 한 화면으로 합쳐서] 프로파일링 · 실버 테이블 적재 두 경로만 남기고 단계 카드 줄 문맥을 지우도록 수정
// 2026-11-25(수) [실버 테이블 적재 화면에는 단계 카드 줄이 필요 없어서] 프로파일링 · 프로파일링 리뷰에서만 데이터 준비 틀을 쓰도록 수정
// 2026-11-23(월) [프로파일링, 프로파일링 리뷰, 실버 테이블 적재를 한 화면 틀에서 보려고] 데이터 준비 화면 추가
import { useLocation } from 'react-router-dom';
import { ROUTES } from '../../routes';
import { ProfilingPage } from '../profiling/ProfilingPage';
import { SilverLoadPage } from '../silver/SilverLoadPage';

/** /profiling, /silver-load 경로가 주소에 맞는 단계 내용을 보여 준다 */
export function DataPrepLayout() {
  const { pathname } = useLocation();
  return pathname === ROUTES.silverLoad ? <SilverLoadPage /> : <ProfilingPage />;
}
