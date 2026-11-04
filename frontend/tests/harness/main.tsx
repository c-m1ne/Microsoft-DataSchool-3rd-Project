import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { DataProvider } from '../../src/data/DataProvider';
import { DataProviderRoot } from '../../src/data/DataProviderContext';
import { AppShell } from '../../src/layout/AppShell';
import { ToastProvider } from '../../src/components/Toast';
import { RegistrationPage } from '../../src/pages/registration/RegistrationPage';
import { ProgressPage } from '../../src/pages/progress/ProgressPage';
import { ROUTES } from '../../src/routes';
import { SessionProvider } from '../../src/session/SessionContext';
import type { Role } from '../../src/session/types';
import { ThemeProvider } from '../../src/theme/ThemeContext';
import '../../src/styles/base.css';
import '../../src/styles/global.css';
import { dqReviewWaiting } from '../fixtures/progress';
import { membersFixture } from '../fixtures/members';

/** 화면 비교용 하네스: ?role=admin&theme=dark&data=dq|empty */
const q = new URLSearchParams(location.search);
const role = (q.get('role') ?? 'admin') as Role;
const theme = q.get('theme');
if (theme === 'light' || theme === 'dark') localStorage.setItem('maps-theme', theme);
else localStorage.removeItem('maps-theme');

const provider: DataProvider = {
  kind: 'empty',
  getProgress: async () => (q.get('data') === 'dq' ? dqReviewWaiting : null),
  getSelectableMembers: async () => (q.get('members') === '1' ? membersFixture : []),
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <DataProviderRoot provider={provider}>
        <SessionProvider initial={{ role, displayName: '개발용 계정' }}>
          <ToastProvider>
          <MemoryRouter initialEntries={[q.get('page') === 'reg' ? ROUTES.dataRegistration : ROUTES.progress]}>
            <Routes>
              <Route element={<AppShell />}>
                <Route path={ROUTES.progress} element={<ProgressPage />} />
                <Route path={ROUTES.dataRegistration} element={<RegistrationPage />} />
              </Route>
            </Routes>
          </MemoryRouter>
          </ToastProvider>
        </SessionProvider>
      </DataProviderRoot>
    </ThemeProvider>
  </StrictMode>,
);
