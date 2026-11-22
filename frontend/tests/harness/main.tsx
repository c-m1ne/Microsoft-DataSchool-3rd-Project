// 2026-11-22(일) [실버 적재 화면 비교]로 ?page=silver, ?dqr=loaded(모두 적재 완료) 추가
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
import { OperationalMappingPage } from '../../src/pages/mapping/OperationalMappingPage';
import { SilverLoadPage } from '../../src/pages/silver/SilverLoadPage';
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
import { queueFixture } from '../fixtures/queue';
// 2026-11-18(수) [회원사 선택 · 반려 · 선택한 회원사 표시 화면 비교]로 선택 저장소 연결 추가
import { setSelectedBatch } from '../../src/session/selectedBatch';
import { BatchCancelledError } from '../../src/data/batchErrors';
// 2026-11-18(수) [회원사 계정 연결 화면 비교]로 회원사 접근 오류 연결 추가
import { MemberAccessError } from '../../src/data/memberErrors';

/** 화면 비교용 하네스: ?role=admin&theme=dark&data=dq|empty */
const q = new URLSearchParams(location.search);
const role = (q.get('role') ?? 'admin') as Role;
const theme = q.get('theme');
if (theme === 'light' || theme === 'dark') localStorage.setItem('maps-theme', theme);
else localStorage.removeItem('maps-theme');

let submittedAt: string | undefined;
// 2026-11-18(수) [업로드 뒤 관리자가 취소한 경우 회원사 화면 비교]로 업로드 · 취소 흐름 흉내 추가 (?flow=uploaded|cancelled|cancelled-back|cancelled-upload, ?notice=sent)
let cancelNow = false;
const provider: DataProvider = {
  kind: 'empty',
  // 2026-11-22(일) [진행 현황 두 갈래 레이아웃 비교]로 ?branch=1이면 타겟 설계 갈래가 보이도록 directSourceCsv 흉내 추가
  ...(q.get('branch') ? { directSourceCsv: {} as never } : {}),
  // 2026-11-20(금) [프로파일링 중 단계 표시줄 · DQ 리뷰 대기 화면 비교]로 ?data=run(프로파일링 실행 중), ?dqr=wait(모든 파일 검사 중) 추가
  getProgress: async () =>
    q.get('data') === 'dq'
      ? dqReviewWaiting
      : q.get('data') === 'run'
        ? { ...dqReviewWaiting, stages: dqReviewWaiting.stages.map((st, i) => (i < 2 ? st : i === 2 ? { ...st, state: 'run' as const, caption: '프로파일링 중이에요' } : { ...st, state: 'next' as const })) }
        : null,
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
  getDqReview: async () => (q.get('dqr') === 'wait' ? { ...dqReviewFixture, files: dqReviewFixture.files.map((f) => ({ ...f, status: '검사 중' as const })), waitingText: '검사가 끝난 파일부터 리뷰할 수 있어요 · 남은 파일 5개' } : q.get('dqr') === 'loaded' ? { ...dqReviewFixture, files: dqReviewFixture.files.map((f) => ({ ...f, status: 'Silver 반영 완료' as const })) } : q.get('dqr') === 'load' ? { ...dqReviewFixture, files: dqReviewFixture.files.map((f, i) => ({ ...f, status: (['승인됨', '승인됨', 'Silver 반영 중', 'Silver 반영 실패', 'Silver 반영 완료'] as const)[i] ?? f.status })) } : q.get('dqr') ? dqReviewFixture : null),
  // 2026-11-20(금) [승인과 Silver 반영 화면 비교]로 ?dqr=load(승인됨 · 반영 중 · 실패 · 완료 섞인 상태) 가짜 응답 추가
  startSilverLoad: async () => undefined,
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
  // 2026-11-18(수) [회원사 계정 연결 화면 비교]로 ?me=fixed|nocompany|inactive 가짜 응답 추가
  ...(q.get('me')
    ? {
        getMyCompany: async () => {
          const me = q.get('me');
          if (me === 'nocompany') throw new MemberAccessError('NO_COMPANY');
          if (me === 'inactive') throw new MemberAccessError('COMPANY_INACTIVE');
          return { mode: 'fixed' as const, company: membersFixture[0] };
        },
      }
    : {}),
  // 2026-11-18(수) [회원사 선택 · 반려 · 종료 · 취소 안내 화면 비교]로 가짜 응답 추가
  getBatchQueue: async () => queueFixture,
  // 2026-11-18(수) [연결 상태 표시 비교]를 위해 ?conn=ok|off로 서버 확인 결과를 흉내 내는 값 추가 (없으면 인터넷 상태만 쓴다)
  ...(q.get('conn') ? { checkConnection: async () => q.get('conn') !== 'off' } : {}),
  getBatchSummary: async (id) => ({ id, runId: 'MIG-20261118-001', companyId: 'c1', company: '한빛금융', submittedAt: '2026-11-18 10:42', reviewedAt: q.get('reviewed') ? '2026-11-18 10:58' : null, finishedAt: null, rejectedAt: null }),
  rejectBatch: async () => ({ rejectedAt: '2026-11-18T05:00:00Z', files: q.get('files') === 'failed' ? 'failed' : 'deleted' }),
  sendRejectionNotice: async () => ({ sentAt: '14:02' }),
  finishBatch: async () => ({ finishedAt: '2026-11-18T05:10:00Z' }),
  ...(q.get('flow')
    ? {
        uploadFiles: async (_c: string, items: Array<{ key: number }>, onEvent: (e: { key: number; state: 'done' }) => void) => {
          if (cancelNow) throw new BatchCancelledError();
          items.forEach((i) => onEvent({ key: i.key, state: 'done' }));
          return { batchId: 'b1' };
        },
      }
    : {}),
  getCancelledBatch: async () => (cancelNow ? { id: 'b1', runId: 'MIG-20261118-002', rejectedAt: '2026-11-18T05:00:00Z', noticeSent: q.get('notice') === 'sent' } : q.get('cancelled') ? { id: 'x', runId: 'MIG-20261117-003', rejectedAt: '2026-11-17T08:00:00Z', noticeSent: q.get('cancelled') === 'sent' } : null),
};

// 2026-11-18(수) [팝업 · 다이얼로그를 눌러야 보이는 화면을 비교]하려고 선택 상태와 자동 클릭 추가 (?select=1, ?click=버튼 글자,type:입력할 글)
// 2026-11-18(수) [목록 비교값의 id를 GUID로 바꿔서] 선택 상태도 첫 번째 제출 완료 건에서 가져오도록 수정
const firstSubmitted = queueFixture.submitted[0];
setSelectedBatch(q.get('select') ? { id: firstSubmitted.id, runId: firstSubmitted.runId, companyId: firstSubmitted.companyId, company: firstSubmitted.company } : null);
(q.get('click') ?? '')
  .split(',')
  .filter(Boolean)
  .forEach((step, i) =>
    setTimeout(() => {
      if (step.startsWith('type:')) {
        const area = document.querySelector('textarea') as HTMLTextAreaElement | null;
        if (!area) return;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(area, step.slice(5));
        area.dispatchEvent(new Event('input', { bubbles: true }));
        return;
      }
      // 2026-11-18(수) [아코디언 제목처럼 글자가 섞인 버튼도 누르려고] ~로 시작하면 글자가 포함된 버튼을 누르도록 수정
      const btn = [...document.querySelectorAll('button')].reverse().find((b) => (step.startsWith('~') ? b.textContent?.includes(step.slice(1)) : b.textContent?.trim() === step) || b.getAttribute('aria-label') === step);
      (btn as HTMLElement | undefined)?.click();
    }, 700 + i * 450),
  );

const flow = q.get('flow');
if (flow) {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const press = (label: string) => ([...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLElement | undefined)?.click();
  void (async () => {
    await wait(700);
    const search = document.querySelector('input[aria-label="회원사 찾기"]') as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(search, '태평양');
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(300);
    ([...document.querySelectorAll('button')].find((b) => b.textContent?.includes('태평양')) as HTMLElement | undefined)?.click();
    await wait(400);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const dt = new DataTransfer();
    dt.items.add(new File(['a,b\n1,2\n'], '거래내역.csv', { type: 'text/csv' }));
    dt.items.add(new File(['a,b\n3,4\n'], '고객정보.csv', { type: 'text/csv' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(2600);
    press('데이터 업로드하기');
    await wait(900);
    if (flow === 'cancelled') {
      cancelNow = true;
      window.dispatchEvent(new Event('focus'));
    }
    if (flow === 'cancelled-back') {
      press('이전');
      await wait(300);
      cancelNow = true;
      window.dispatchEvent(new Event('focus'));
    }
    if (flow === 'cancelled-upload') {
      cancelNow = true;
      press('이전');
      await wait(300);
      press('데이터 업로드하기');
    }
  })();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <DataProviderRoot provider={provider}>
        <SessionProvider initial={{ role, displayName: '개발용 계정' }}>
          <ToastProvider>
          <MaskingProvider>
          <MemoryRouter initialEntries={[{ reg: ROUTES.dataRegistration, bronze: ROUTES.bronze, submitted: ROUTES.submitted, prof: ROUTES.profiling, dq: ROUTES.dqCheck, dqr: ROUTES.dqReview, silver: ROUTES.silverLoad, ai: ROUTES.aiMapping, gold: ROUTES.gold, fin: ROUTES.finished, hist: ROUTES.history, co: ROUTES.members }[q.get('page') ?? ''] ?? ROUTES.progress]}>
            <Routes>
              <Route element={<AppShell />}>
                <Route path={ROUTES.progress} element={<ProgressPage />} />
                <Route path={ROUTES.dataRegistration} element={<RegistrationPage />} />
                <Route path={ROUTES.bronze} element={<BronzePage />} />
                <Route path={ROUTES.profiling} element={<ProfilingPage />} />
                <Route path={ROUTES.dqCheck} element={<DqCheckPage />} />
                <Route path={ROUTES.dqReview} element={<DqReviewPage />} />
                <Route path={ROUTES.silverLoad} element={<SilverLoadPage />} />
                <Route path={ROUTES.aiMapping} element={<OperationalMappingPage />} />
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
