// 2026-11-10(화) [업로드를 저장소로 연결]하려고 데이터 종류와 업로드 호출 타입 추가
export type DatasetCode = 'consultation' | 'code' | 'customer';

export const DATASETS: DatasetCode[] = ['consultation', 'code', 'customer'];

export const DATASET_LABEL: Record<DatasetCode, string> = {
  consultation: '상담 데이터',
  code: '코드 데이터',
  customer: '고객 데이터',
};

export interface UploadItem {
  key: number;
  file: File;
  dataset: DatasetCode;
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
