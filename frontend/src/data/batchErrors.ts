// 2026-11-18(수) [회원사당 처리 중인 제출은 1건]이라 서버의 409(BATCH_IN_PROGRESS)를 화면이 구분하도록 오류 타입 추가
export interface BusyBatch {
  id: string;
  runId: string;
  startedAt?: string | null;
  submittedAt?: string | null;
}

export class BatchInProgressError extends Error {
  readonly batch: BusyBatch;
  constructor(batch: BusyBatch) {
    super('이미 처리 중인 제출이 있어요.');
    this.name = 'BatchInProgressError';
    this.batch = batch;
  }
}

// 2026-11-18(수) [업로드 뒤 관리자가 제출을 취소하면 서버가 409(BATCH_FINISHED)로 거절]하므로 화면이 구분하도록 오류 타입 추가
export class BatchCancelledError extends Error {
  constructor(message = '취소된 제출이에요.') {
    super(message);
    this.name = 'BatchCancelledError';
  }
}
