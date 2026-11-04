import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './layout/AppShell';
import { DevEntry } from './pages/DevEntry';
import { ROUTES } from './routes';
import { SessionProvider } from './session/SessionContext';
import { ThemeProvider } from './theme/ThemeContext';

export function App() {
  return (
    <ThemeProvider>
      <SessionProvider>
        <BrowserRouter>
          <Routes>
            <Route path={ROUTES.landing} element={<DevEntry />} />
            <Route element={<AppShell />}>
              <Route path={ROUTES.progress} element={null} />
              <Route path={ROUTES.dqReview} element={null} />
              <Route path={ROUTES.aiMapping} element={null} />
              <Route path={ROUTES.gold} element={null} />
              <Route path={ROUTES.history} element={null} />
              <Route path={ROUTES.members} element={null} />
            </Route>
          </Routes>
        </BrowserRouter>
      </SessionProvider>
    </ThemeProvider>
  );
}
