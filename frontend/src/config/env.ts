// 2026-11-04(수) [개발계 · 운영계 설정 차이를 한 곳에서 읽을 필요]로 환경 설정 읽기 추가
// 2026-11-25(수) [바로가기에 Fabric 모니터링 연결]로 모니터링 주소 설정 추가
/** 환경 설정 — 개발계/운영계 차이는 이 파일을 통해서만 읽는다. */
export const env = {
  appEnv: import.meta.env.VITE_APP_ENV as 'development' | 'production',
  apiBaseUrl: (import.meta.env.VITE_API_BASE_URL as string) ?? '',
  /** 데모 상태 바 · 실행 오류 예시 등 (설계서 미결 #9: 배포 전 제거) */
  enableDemo: import.meta.env.VITE_ENABLE_DEMO === 'true',
  /** 수신 데이터 확인 패널 (개발계 전용) */
  /** 바로가기의 Fabric 모니터링 주소. 비어 있으면 항목을 눌러도 열리지 않는다 */
  // 2026-11-27(금) [바로가기의 Fabric 모니터링 링크를 달아 달라는 요청]으로 설정이 없으면 Fabric 모니터링 허브 주소를 기본값으로 수정
  fabricMonitorUrl: (import.meta.env.VITE_FABRIC_MONITOR_URL as string | undefined) || 'https://app.fabric.microsoft.com/monitoringhub',
  enableInspector: import.meta.env.VITE_ENABLE_INSPECTOR === 'true',
  // 2026-11-28(토) [프로파일링 리뷰의 확인 전 영역을 박스로 표시하려고] 개발계에서만 켜는 확인 표시 설정 추가
  showReviewMarks: import.meta.env.VITE_SHOW_REVIEW_MARKS === 'true',
} as const;
