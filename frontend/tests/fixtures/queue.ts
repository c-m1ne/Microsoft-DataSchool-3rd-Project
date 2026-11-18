// 2026-11-18(수) [회원사 선택 팝업 · 반려 다이얼로그 화면 비교]를 위해 제출 목록 화면 비교용 값 추가
import type { BatchQueue } from '../../src/data/types';

export const queueFixture: BatchQueue = {
  submitted: [
    { id: 'b1', runId: 'MIG-20261118-001', companyId: 'c1', company: '한빛금융', fileCount: 4, submittedAt: '2026-11-18 10:42', stage: 'review', canReject: true },
    { id: 'b2', runId: 'MIG-20261118-002', companyId: 'c2', company: '새봄카드', fileCount: 6, submittedAt: '2026-11-18 11:05', stage: 'working', canReject: true },
    { id: 'b3', runId: 'MIG-20261117-003', companyId: 'c3', company: '푸른생명', fileCount: 3, submittedAt: '2026-11-17 16:20', stage: 'review', canReject: true },
  ],
  notSubmitted: [
    { id: 'b4', runId: 'MIG-20261118-004', companyId: 'c4', company: '미래손보', fileCount: 5, uploadedAt: '2026-11-18 11:40', stage: 'loading', canReject: false },
    { id: 'b5', runId: 'MIG-20261118-005', companyId: 'c3', company: '푸른생명', fileCount: 3, uploadedAt: '2026-11-18 09:50', stage: 'failed', canReject: true },
    { id: 'b6', runId: 'MIG-20261118-006', companyId: 'c5', company: '한결화재', fileCount: 2, uploadedAt: '2026-11-18 10:15', stage: 'uploaded', canReject: true },
  ],
};
