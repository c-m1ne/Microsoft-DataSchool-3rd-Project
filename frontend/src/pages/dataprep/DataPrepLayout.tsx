// 2026-11-25(수) [실버 테이블 적재 화면에는 단계 카드 줄이 필요 없어서] 프로파일링 · 프로파일링 리뷰에서만 데이터 준비 틀을 쓰도록 수정
// 2026-11-23(월) [프로파일링, 프로파일링 리뷰, 실버 테이블 적재를 한 화면 틀에서 보려고] 데이터 준비 화면 추가
import { useLocation } from 'react-router-dom';
import { PrepContext } from '../../layout/PrepContext';
import { ROUTES } from '../../routes';
import { DqReviewPage } from '../dqreview/DqReviewPage';
import { ProfilingPage } from '../profiling/ProfilingPage';
import { SilverLoadPage } from '../silver/SilverLoadPage';

/** 세 경로(/profiling, /dq-review, /silver-load)가 같은 틀을 쓰고, 주소에 맞는 단계 내용만 바꿔 보여 준다 */
export function DataPrepLayout() {
  const { pathname } = useLocation();
  return (
    <PrepContext.Provider value={pathname !== ROUTES.silverLoad}>
      {pathname === ROUTES.dqReview ? <DqReviewPage /> : pathname === ROUTES.silverLoad ? <SilverLoadPage /> : <ProfilingPage />}
    </PrepContext.Provider>
  );
}
