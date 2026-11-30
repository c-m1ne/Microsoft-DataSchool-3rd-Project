// 2026-11-30(월) [단계가 깊어질수록 블루홀 색이 진해지게 해 달라는 요청]으로 작업 영역 화면에 data-depth(단계 번호) 추가
// 2026-11-28(토) [어느 화면에서든 처리 상태를 보게 해 달라는 요청]으로 서버 연결 확인을 셸로 올려 상단바와 하단바가 함께 쓰게 수정
// 2026-11-26(목) [회원사 진행 상황 화면 추가]로 요청사 왼쪽 메뉴에 진행 상황 항목과 화면 추가
// 2026-11-25(수) [작업 영역 요청]으로 왼쪽 메뉴와 작업 영역 목록을 본문 옆에 추가
// 2026-11-04(수) [로그인 후 모든 화면의 공통 틀 필요]로 헤더 · 상태 줄 · 본문 틀 추가
import { useEffect } from 'react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { CONFIRM_VIEW, ROUTES } from '../routes';
import { useSession } from '../session/SessionContext';
// 2026-11-18(수) [관리자가 처리할 회원사를 고르게] 회원사 선택 팝업 제공자와 선택한 제출 확인 추가
import { BatchPickerProvider } from '../components/BatchPicker';
import { useSelectedBatchGuard } from '../session/useSelectedBatchGuard';
import { useTheme } from '../theme/ThemeContext';
// 2026-11-09(월) [백엔드 응답 확인]을 위해 개발계 전용 응답 확인 버튼 추가
import { ApiInspector } from '../components/ApiInspector';
import { env } from '../config/env';
import { AppHeader, type NotificationItem } from './AppHeader';
import { StatusBar } from './StatusBar';
import { AppRail } from './AppRail';
import { useConnection } from './useConnection';
import { WorkAreaContext } from './WorkAreaContext';
import { WorkAreaPane } from './WorkAreaPane';
import { SidePane, type PaneItem } from './SidePane';
import { inWorkArea, workDepth } from './workArea';

const NO_NOTIFICATIONS: NotificationItem[] = [];

/** 로그인 후 모든 화면의 틀: 상단바 + 하단바(관리자 · 조회자, 처리 상태) + 본문 */
export function AppShell() {
  const { session } = useSession();
  const { applyTo } = useTheme();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  useSelectedBatchGuard();
  const conn = useConnection(!!session);

  useEffect(() => {
    applyTo(!!session);
    return () => applyTo(false);
  }, [session, applyTo]);

  if (!session) return <Navigate to={ROUTES.landing} replace />;
  // 2026-11-25(수) [요청사 업로드 화면도 같은 틀 요청]으로 요청사의 데이터 등록 화면에 데이터 등록 · 파일 업로드만 있는 왼쪽 메뉴 추가
  // 2026-11-26(목) [업로드 파일 확인 페이지를 파일 업로드 아래에 추가하라는 요청]으로 업로드 파일 확인 화면에도 같은 왼쪽 메뉴를 쓰고 항목을 현재 경로로 표시
  const onUploadProgress = pathname === ROUTES.uploadProgress;
  const requesterUpload = session.role === 'requester' && (pathname === ROUTES.dataRegistration || onUploadProgress);
  const confirming = new URLSearchParams(search).get('view') === CONFIRM_VIEW;
  const uploadItems: PaneItem[] = [
    { key: 'upload', label: '파일 업로드', icon: ['M5 3h9l5 5v13H5z', 'M12 17v-6 M9.5 13.5L12 11l2.5 2.5'], active: !confirming && !onUploadProgress, onClick: () => navigate(ROUTES.dataRegistration) },
    { key: 'uploaded', label: '업로드 파일 확인', icon: ['M5 3h9l5 5v13H5z', 'M9 14l2 2 4-4'], active: confirming && !onUploadProgress, onClick: () => navigate(`${ROUTES.dataRegistration}?view=${CONFIRM_VIEW}`) },
    // 2026-11-26(목) [회원사 진행 상황 화면 추가]로 진행 상황 항목 추가
    { key: 'progress', label: '진행 상황', icon: ['M3 12h4l3-8 4 16 3-8h4', ''], active: onUploadProgress, onClick: () => navigate(ROUTES.uploadProgress) },
  ];
  const inWork = requesterUpload || (session.role !== 'requester' && inWorkArea(pathname));
  // 2026-11-26(목) [타겟 모델 설계도 목업처럼 각지게 요청]으로 타겟 설계 화면도 모서리를 줄이는 대상에 포함
  const squared = !pathname.startsWith(ROUTES.aiMapping);
  const depth = inWork && !requesterUpload ? workDepth(pathname) : 0;

  return (
    // 2026-11-04(수) 목업 앱 루트와 같은 글꼴 · 숫자 폭 · 스무딩을 적용
    // 2026-11-25(수) [목업과 같게 해 달라는 요청]으로 목업 글꼴 순서를 쓰고, AI 매핑 · 타겟 설계 화면을 뺀 화면의 모서리를 줄이는 maps-sq 추가
    <div
      className={squared ? 'maps-sq' : undefined}
      data-depth={depth || undefined}
      style={{
        fontFamily: "'Segoe UI', -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Noto Sans KR', system-ui, sans-serif",
        fontVariantNumeric: 'tabular-nums',
        WebkitFontSmoothing: 'antialiased',
        color: 'var(--f1D1D1F)',
        background: 'var(--bF5F5F7)',
        minHeight: '100vh',
        fontSize: 15,
        lineHeight: 1.45,
        position: 'relative',
      }}
    >
      <BatchPickerProvider>
        {/* 2026-11-30(월) [보안 상태를 서버가 읽은 값으로 보이게] 보안 상태는 팝업이 직접 서버에서 읽으므로 security 전달 제거 */}
        <AppHeader notifications={NO_NOTIFICATIONS} conn={conn} />
        <StatusBar conn={conn} />
        <div style={{ display: 'flex', alignItems: 'flex-start' }}>
          <AppRail />
          {requesterUpload && <SidePane title="데이터 등록" items={uploadItems} />}
          {inWork && !requesterUpload && <WorkAreaPane />}
          <div style={{ flex: 1, minWidth: 0 }}>
            <WorkAreaContext.Provider value={inWork}>
              <Outlet />
            </WorkAreaContext.Provider>
          </div>
        </div>
        {env.enableInspector && <ApiInspector />}
      </BatchPickerProvider>
    </div>
  );
}
