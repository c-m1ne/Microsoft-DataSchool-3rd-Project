// 2026-11-18(수) [회원사 선택 팝업 · 반려 다이얼로그 화면 비교]를 위해 제출 목록 화면 비교용 값 추가
// 2026-11-18(수) [배치 ID와 파일 이름 표시를 확인하려고] id를 GUID로, 파일 이름과 폴더 경로를 추가 (같은 회원사의 같은 파일 이름 건 포함)
import type { BatchQueue } from '../../src/data/types';

const folder = (date: string, id: string) => `_landing/testmin/ingest_date=${date}/batch_id=${id}`;

export const queueFixture: BatchQueue = {
  submitted: [
    { id: '64a432af-d51e-4c1a-8261-1a4a22302539', runId: 'MIG-20261118-001', companyId: 'c1', company: '한빛금융', fileCount: 4, files: ['고객.csv', '계좌.csv', '거래.csv', '상담.csv'], folder: folder('2026-11-18', '64a432af-d51e-4c1a-8261-1a4a22302539'), submittedAt: '2026-11-18 10:42', stage: 'review', canReject: true },
    { id: '9be1d7c0-3f6a-4a2e-b0d4-5c7a8e21f001', runId: 'MIG-20261118-002', companyId: 'c2', company: '새봄카드', fileCount: 2, files: ['카드.csv', '승인.csv'], folder: folder('2026-11-18', '9be1d7c0-3f6a-4a2e-b0d4-5c7a8e21f001'), submittedAt: '2026-11-18 11:05', stage: 'working', canReject: true },
    { id: '1c0f5e92-7a14-4d3b-9e88-2f6b3a90c4d2', runId: 'MIG-20261117-003', companyId: 'c3', company: '푸른생명', fileCount: 1, files: ['inbound_consultation.csv'], folder: folder('2026-11-17', '1c0f5e92-7a14-4d3b-9e88-2f6b3a90c4d2'), submittedAt: '2026-11-17 16:20', stage: 'review', canReject: true },
    { id: '5d2a8b71-e0c3-47f9-a615-90b4c6d7e302', runId: 'MIG-20261117-007', companyId: 'c3', company: '푸른생명', fileCount: 1, files: ['inbound_consultation.csv'], folder: folder('2026-11-17', '5d2a8b71-e0c3-47f9-a615-90b4c6d7e302'), submittedAt: '2026-11-17 17:38', stage: 'review', canReject: true },
  ],
  notSubmitted: [
    { id: 'a7f30c15-2b9e-4c68-8d41-6e5f0b1a9c03', runId: 'MIG-20261118-004', companyId: 'c4', company: '미래손보', fileCount: 5, files: ['계약.csv', '보험료.csv', '청구.csv', '지급.csv', '고객.csv'], folder: folder('2026-11-18', 'a7f30c15-2b9e-4c68-8d41-6e5f0b1a9c03'), uploadedAt: '2026-11-18 11:40', stage: 'loading', canReject: false },
    { id: '3e8c4d26-b5a1-4f07-92c3-d1e7f8a60b14', runId: 'MIG-20261118-005', companyId: 'c3', company: '푸른생명', fileCount: 1, files: ['inbound_consultation.csv'], folder: folder('2026-11-18', '3e8c4d26-b5a1-4f07-92c3-d1e7f8a60b14'), uploadedAt: '2026-11-18 09:50', stage: 'failed', canReject: true },
    { id: 'f2b9a1d4-6c70-4e35-8a92-0b3d5c7e1f25', runId: 'MIG-20261118-006', companyId: 'c5', company: '한결화재', fileCount: 2, files: ['사고.csv', '보상.csv'], folder: folder('2026-11-18', 'f2b9a1d4-6c70-4e35-8a92-0b3d5c7e1f25'), uploadedAt: '2026-11-18 10:15', stage: 'uploaded', canReject: true },
    { id: '7d4e6f08-1a2b-4c93-b5d7-e8f90a1b2c36', runId: 'MIG-20261118-008', companyId: 'c5', company: '한결화재', fileCount: 2, files: ['사고.csv', '보상.csv'], folder: folder('2026-11-18', '7d4e6f08-1a2b-4c93-b5d7-e8f90a1b2c36'), uploadedAt: '2026-11-18 10:21', stage: 'uploaded', canReject: true },
  ],
};
