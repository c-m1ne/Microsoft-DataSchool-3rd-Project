// 2026-11-04(수) [역할 · 모드 · 데이터 유무별 화면 비교]로 테스트 하네스 추가
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { DataProvider } from '../../src/data/DataProvider';
import { DataProviderRoot } from '../../src/data/DataProviderContext';
import { AppShell } from '../../src/layout/AppShell';
import { ToastProvider } from '../../src/components/Toast';
import { RegistrationPage } from '../../src/pages/registration/RegistrationPage';
import { BronzePage } from '../../src/pages/bronze/BronzePage';
import { SubmittedPage } from '../../src/pages/submitted/SubmittedPage';
// 2026-11-04(수) [SCR-007 비교]로 DQ 검사 화면 · 가림 설정 연결 추가
// 2026-11-04(수) [SCR-008 비교]로 DQ 리뷰 화면 연결 추가
// 2026-11-04(수) [SCR-009 비교]로 AI 매핑 화면 연결 추가
import { MappingPage } from '../../src/pages/mapping/MappingPage';
import { DqReviewPage } from '../../src/pages/dqreview/DqReviewPage';
import { DqCheckPage } from '../../src/pages/dq/DqCheckPage';
import { MaskingProvider } from '../../src/masking/MaskingContext';
import { ProfilingPage } from '../../src/pages/profiling/ProfilingPage';
import { ProgressPage } from '../../src/pages/progress/ProgressPage';
import { ROUTES } from '../../src/routes';
import { SessionProvider } from '../../src/session/SessionContext';
import type { Role } from '../../src/session/types';
import { ThemeProvider } from '../../src/theme/ThemeContext';
import '../../src/styles/base.css';
import '../../src/styles/global.css';
import { dqReviewWaiting } from '../fixtures/progress';
import { profilingFixture } from '../fixtures/profiling';
// 2026-11-04(수) [SCR-010 · SCR-013 비교]로 Gold · 종료 화면 연결 추가
// 2026-11-04(수) [SCR-011 비교]로 결정 이력 화면 연결 추가
// 2026-11-04(수) [ADM-001 비교]로 회원사 관리 화면 연결 추가
import { MembersPage } from '../../src/pages/members/MembersPage';
import { HistoryPage } from '../../src/pages/history/HistoryPage';
import { GoldPage } from '../../src/pages/gold/GoldPage';
import { FinishedPage } from '../../src/pages/finished/FinishedPage';
import { companiesFixture, companyRunsFixture } from '../fixtures/companies';
import { historyFixture } from '../fixtures/history';
import { goldFixture, finishedFixture } from '../fixtures/gold';
import { mappingFixture, mappingEvidenceFixture } from '../fixtures/mapping';
import { dqReviewFixture } from '../fixtures/dqreview';
import { dqFixture } from '../fixtures/dq';
import { bronzeFixture } from '../fixtures/bronze';
import { membersFixture } from '../fixtures/members';

/** 화면 비교용 하네스: ?role=admin&theme=dark&data=dq|empty */
const q = new URLSearchParams(location.search);
const role = (q.get('role') ?? 'admin') as Role;
const theme = q.get('theme');
if (theme === 'light' || theme === 'dark') localStorage.setItem('maps-theme', theme);
else localStorage.removeItem('maps-theme');

let submittedAt: string | undefined;
const provider: DataProvider = {
  kind: 'empty',
  getProgress: async () => (q.get('data') === 'dq' ? dqReviewWaiting : null),
  getBronzeResult: async () => (q.get('bronze') ? { ...bronzeFixture(q.get('bronze') as string), ...(submittedAt ? { submittedAt } : {}) } : null),
  submitBronzeReview: async () => {
    submittedAt = '08:07';
    return { submittedAt };
  },
  confirmBronze: async () => ({ reviewedAt: '08:10' }),
  getProfiling: async () => (q.get('prof') ? profilingFixture(q.get('prof') as string) : null),
  getDqCheck: async () => (q.get('dq') ? dqFixture.result : null),
  getQuarantineDetail: async () => (q.get('dq') ? dqFixture.detail(q.get('dq') === 'deleted') : null),
  getQuarantineRows: async () => dqFixture.rows,
  getDqReview: async () => (q.get('dqr') ? dqReviewFixture : null),
  decideDqReview: async () => undefined,
  getMapping: async () => (q.get('ai') ? mappingFixture : null),
  decideMapping: async () => undefined,
  getMappingEvidence: async () => mappingEvidenceFixture,
  getGold: async () => (q.get('gold') ? goldFixture(q.get('gold') === 'after') : null),
  reflectGold: async () => undefined,
  exportGold: async () => undefined,
  downloadGold: async () => ({ ok: true }),
  getFinishedSummary: async () => (q.get('fin') ? finishedFixture : null),
  sendTeamsNotice: async () => ({ sentAt: '08:52' }),
  getHistory: async () => (q.get('hist') ? historyFixture : []),
  getCompanies: async () => (q.get('co') ? companiesFixture : []),
  saveCompany: async (c) => c,
  getCompanyRuns: async () => companyRunsFixture,
  getSelectableMembers: async () => (q.get('members') === '1' ? membersFixture : []),
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <DataProviderRoot provider={provider}>
        <SessionProvider initial={{ role, displayName: '개발용 계정' }}>
          <ToastProvider>
          <MaskingProvider>
          <MemoryRouter initialEntries={[{ reg: ROUTES.dataRegistration, bronze: ROUTES.bronze, submitted: ROUTES.submitted, prof: ROUTES.profiling, dq: ROUTES.dqCheck, dqr: ROUTES.dqReview, ai: ROUTES.aiMapping, gold: ROUTES.gold, fin: ROUTES.finished, hist: ROUTES.history, co: ROUTES.members }[q.get('page') ?? ''] ?? ROUTES.progress]}>
            <Routes>
              <Route element={<AppShell />}>
                <Route path={ROUTES.progress} element={<ProgressPage />} />
                <Route path={ROUTES.dataRegistration} element={<RegistrationPage />} />
                <Route path={ROUTES.bronze} element={<BronzePage />} />
                <Route path={ROUTES.profiling} element={<ProfilingPage />} />
                <Route path={ROUTES.dqCheck} element={<DqCheckPage />} />
                <Route path={ROUTES.dqReview} element={<DqReviewPage />} />
                <Route path={ROUTES.aiMapping} element={<MappingPage />} />
                <Route path={ROUTES.gold} element={<GoldPage />} />
                <Route path={ROUTES.history} element={<HistoryPage />} />
                <Route path={ROUTES.members} element={<MembersPage />} />
                <Route path={ROUTES.finished} element={<FinishedPage />} />
                <Route path={ROUTES.submitted} element={<SubmittedPage />} />
              </Route>
            </Routes>
          </MemoryRouter>
          </MaskingProvider>
          </ToastProvider>
        </SessionProvider>
      </DataProviderRoot>
    </ThemeProvider>
  </StrictMode>,
);
