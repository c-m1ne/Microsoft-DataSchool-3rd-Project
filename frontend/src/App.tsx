// 2026-11-23(월) [프로파일링, 프로파일링 리뷰, 실버 테이블 적재를 한 화면 틀로 합쳐서] 세 경로를 데이터 준비 화면으로 묶음
// 2026-11-22(일) [실버 적재를 단계로 나눠서] 실버 적재 화면 경로 추가
// 2026-11-04(수) [화면 이동과 공통 제공자 구성 필요]로 앱 라우팅 · 제공자 묶음 추가
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
// 2026-11-26(목) [타겟 설계를 3탭으로 나누려고] 타겟 검토 화면 가져오기 추가
import { FinalReviewPage, TargetDesignPage, TargetReviewPage } from './pages/aiLocal/AiLocalScreens';
import { DevAiFlowProvider } from './pages/aiLocal/DevAiFlow';
import { DirectCsvSessionProvider } from './pages/ai/DirectCsvSession';
import { PublicTermSnapshotPage } from './pages/ai/PublicTermSnapshotPage';
import { AppShell } from './layout/AppShell';
import { DataProviderRoot } from './data/DataProviderContext';
import { ToastProvider } from './components/Toast';
import { ConfirmProvider } from './components/Confirm';
import { RegistrationPage } from './pages/registration/RegistrationPage';
// 2026-11-23(월) [한 계정이 여러 회원사에 속할 때 먼저 고르게] 회원사 선택 화면 추가
import { SelectCompanyPage } from './pages/selectCompany/SelectCompanyPage';
import { BronzePage } from './pages/bronze/BronzePage';
import { SubmittedPage } from './pages/submitted/SubmittedPage';
// 2026-11-04(수) [SCR-007 구현]으로 DQ 검사 화면 · 가림 설정 제공자 연결 추가
// 2026-11-04(수) [SCR-008 구현]으로 DQ 리뷰 화면 연결 추가
// 2026-11-04(수) [SCR-009 구현]으로 AI 매핑 화면 연결 추가
// 2026-11-04(수) [SCR-010 · SCR-013 구현]으로 Gold · 마이그레이션 종료 화면 연결 추가
// 2026-11-04(수) [SCR-011 구현]으로 결정 이력 화면 연결 추가
// 2026-11-04(수) [ADM-001 구현]으로 회원사 관리 화면 연결 추가
// 2026-11-04(수) [CMN-007 구현]으로 처리 중 화면 연결 추가
import { ProcessingPage } from './pages/processing/ProcessingPage';
import { MembersPage } from './pages/members/MembersPage';
import { HistoryPage } from './pages/history/HistoryPage';
import { GoldPage } from './pages/gold/GoldPage';
import { FinishedPage } from './pages/finished/FinishedPage';
import { MappingResultsPage } from './pages/mapping/MappingErd';
import { OperationalMappingPage } from './pages/mapping/OperationalMappingPage';
// 2026-11-26(목) [실버 테이블 적재와 타겟 모델 설계 전에는 AI 매핑을 잠그려고] AI 매핑 화면 가드 추가
import { MappingGuard } from './pages/mapping/MappingGuard';
import { DataPrepLayout } from './pages/dataprep/DataPrepLayout';
import { DqCheckPage } from './pages/dq/DqCheckPage';
import { MaskingProvider } from './masking/MaskingContext';
import { MemberProgressPage } from './pages/memberProgress/MemberProgressPage';
import { ProgressPage } from './pages/progress/ProgressPage';
// 2026-11-24(화) [랜딩 리뉴얼 목업 확정]으로 랜딩 7화면 가져오기 추가
import { LandingLayout } from './pages/landing/LandingLayout';
import { LandingHome } from './pages/landing/LandingHome';
import { LandingIntro } from './pages/landing/LandingIntro';
import { LandingTypes } from './pages/landing/LandingTypes';
import { LandingFeatures } from './pages/landing/LandingFeatures';
import { LandingInquiry } from './pages/landing/LandingInquiry';
import { LandingDirections } from './pages/landing/LandingDirections';
// 2026-11-24(화) [개인정보 처리방침 게시]로 처리방침 화면 연결
import { LandingPrivacy } from './pages/landing/LandingPrivacy';
import { LoginPage } from './pages/login/LoginPage';
import { ROUTES } from './routes';
import { SessionProvider, useSession } from './session/SessionContext';
import { useSelectedBatch } from './session/selectedBatch';
// 2026-11-04(수) [백엔드 연동]으로 API 데이터 제공자 선택 추가
import { createApiProvider } from './data/ApiDataProvider';
import { emptyProvider } from './data/DataProvider';
import { useMemo, type ReactNode } from 'react';
import { entraEnabled, getApiAuthHeaders } from './session/entra';
import { ThemeProvider } from './theme/ThemeContext';

/** VITE_API_BASE_URL이 있고 로그인한 경우에만 API를 쓴다. 없으면 빈 값 */
function ProviderBridge({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const base = import.meta.env.VITE_API_BASE_URL as string | undefined;
  const role = session?.role;
  // 2026-11-18(수) [관리자가 다른 회원사를 고르면 화면이 새 데이터를 다시 받도록] 선택한 제출이 바뀌면 제공자를 새로 만들도록 수정
  const selectedId = useSelectedBatch()?.id;
  // 2026-11-11(수) [개발계에서 Entra ID 로그인 사용]으로 Entra 사용 시 토큰 헤더로 API 호출하도록 수정
  const provider = useMemo(
    () => (base && role ? createApiProvider(base, role, entraEnabled ? getApiAuthHeaders : undefined) : emptyProvider),
    [base, role, selectedId, session],
  );
  return <DataProviderRoot provider={provider}><DirectCsvSessionProvider><DevAiFlowProvider>{children}</DevAiFlowProvider></DirectCsvSessionProvider></DataProviderRoot>;
}

export function App() {
  return (
    <ThemeProvider>
      <SessionProvider>
      <ProviderBridge>
        <ToastProvider>
        <ConfirmProvider>
        <MaskingProvider>
        <BrowserRouter>
          <Routes>
            {/* 2026-11-24(화) [랜딩 리뉴얼 목업 확정]으로 랜딩을 공통 메뉴가 있는 7화면으로 나눔 */}
            <Route element={<LandingLayout />}>
              <Route path={ROUTES.landing} element={<LandingHome />} />
              <Route path={ROUTES.landingIntro} element={<LandingIntro />} />
              <Route path={ROUTES.landingTypes} element={<LandingTypes />} />
              <Route path={ROUTES.landingFeatures} element={<LandingFeatures />} />
              <Route path={ROUTES.landingInquiry} element={<Navigate to={ROUTES.landingJoin} replace />} />
              <Route path={ROUTES.landingJoin} element={<LandingInquiry kind="join" />} />
              <Route path={ROUTES.landingAsk} element={<LandingInquiry kind="ask" />} />
              <Route path={ROUTES.landingDirections} element={<LandingDirections />} />
              <Route path={ROUTES.landingPrivacy} element={<LandingPrivacy />} />
            </Route>
            <Route path={ROUTES.login} element={<LoginPage />} />
            <Route element={<AppShell />}>
              <Route path={ROUTES.dataRegistration} element={<RegistrationPage />} />
              {/* 2026-11-26(목) [회원사가 올린 데이터의 진행 상태를 보게 하려고] 회원사 진행 상황 경로 추가 */}
              <Route path={ROUTES.uploadProgress} element={<MemberProgressPage />} />
              <Route path={ROUTES.selectCompany} element={<SelectCompanyPage />} />
              <Route path={ROUTES.progress} element={<ProgressPage />} />
              <Route path={ROUTES.bronze} element={<BronzePage />} />
              <Route path={ROUTES.submitted} element={<SubmittedPage />} />
              <Route element={<DataPrepLayout />}>
                <Route path={ROUTES.profiling} element={null} />
                <Route path={ROUTES.silverLoad} element={null} />
              </Route>
              {/* 2026-11-29(일) [프로파일링과 프로파일링 리뷰를 한 화면으로 합쳐서] 예전 프로파일링 리뷰 주소는 프로파일링으로 보내도록 수정 */}
              <Route path={ROUTES.dqReview} element={<Navigate to={ROUTES.profiling} replace />} />
              <Route path={ROUTES.dqCheck} element={<DqCheckPage />} />
              <Route path={ROUTES.aiTargetPreview} element={<TargetDesignPage />} />
              <Route path={ROUTES.aiTargetReview} element={<TargetReviewPage />} />
              <Route path={ROUTES.aiTargetFinal} element={<FinalReviewPage />} />
              <Route path={ROUTES.aiMapping} element={<MappingGuard><OperationalMappingPage /></MappingGuard>} />
              <Route path={ROUTES.aiMappingErd} element={<MappingResultsPage />} />
              <Route path={ROUTES.publicTermSnapshot} element={<PublicTermSnapshotPage />} />
              <Route path={ROUTES.gold} element={<GoldPage />} />
              <Route path={ROUTES.finished} element={<FinishedPage />} />
              <Route path={ROUTES.processing} element={<ProcessingPage />} />
              <Route path={ROUTES.history} element={<HistoryPage />} />
              <Route path={ROUTES.members} element={<MembersPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
        </MaskingProvider>
        </ConfirmProvider>
        </ToastProvider>
      </ProviderBridge>
      </SessionProvider>
    </ThemeProvider>
  );
}
