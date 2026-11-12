// 2026-11-10(화) [업로드를 저장소로 연결]하려고 데이터 종류와 업로드 호출 타입 추가
// 2026-11-12(목) [데이터 팀 요청으로 원본 파일명 그대로 저장]해서 데이터 종류를 제거
export interface UploadItem {
  key: number;
  file: File;
}

export type UploadEvent =
  | { key: number; state: 'uploading'; ratio: number }
  | { key: number; state: 'done' }
  | { key: number; state: 'exists' }
  | { key: number; state: 'failed'; message: string };

export type UploadFilesFn = (
  companyId: string,
  items: UploadItem[],
  onEvent: (e: UploadEvent) => void,
  batchId?: string | null,
) => Promise<{ batchId: string }>;
