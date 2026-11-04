// 2026-11-04(수) [개발계 · 운영계 설정 차이를 한 곳에서 읽을 필요]로 환경 설정 읽기 추가
/** 환경 설정 — 개발계/운영계 차이는 이 파일을 통해서만 읽는다. */
export const env = {
  appEnv: import.meta.env.VITE_APP_ENV as 'development' | 'production',
  apiBaseUrl: (import.meta.env.VITE_API_BASE_URL as string) ?? '',
  /** 데모 상태 바 · 실행 오류 예시 등 (설계서 미결 #9: 배포 전 제거) */
  enableDemo: import.meta.env.VITE_ENABLE_DEMO === 'true',
  /** 수신 데이터 확인 패널 (개발계 전용) */
  enableInspector: import.meta.env.VITE_ENABLE_INSPECTOR === 'true',
} as const;
