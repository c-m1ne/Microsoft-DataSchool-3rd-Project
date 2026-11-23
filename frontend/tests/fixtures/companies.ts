// 2026-11-09(월) [팀 개념 제거]로 테스트 데이터에서 팀 제거
// 2026-11-04(수) [화면설계서 ADM-001과의 화면 비교]로 테스트 전용 회원사 데이터 추가
import type { Company, CompanyRun } from '../../src/data/types';

const mk = (id: string, name: string, industry: string, status: Company['status'], extra: Partial<Company> = {}): Company => ({
  id,
  name,
  bizNo: '123-45-67890',
  industry,
  status,
  memo: '',
  archived: false,
  contacts: [{ name: '담당자 A', role: '대표', email: 'contact-a@example.com', tel: '010-0000-0001' }],
  contractStart: '2026-10-30',
  contractEnd: '2027-04-30',
  retention: '마이그레이션 직후 삭제',
  consent: true,
  updatedAt: '10-30 09:12',
  passwordSetAt: '11-01',
  inProgressCount: 0,
  lastUpload: '10-31',
  ...extra,
});

export const companiesFixture: Company[] = [
  mk('c1', '태평양', '화장품', '활성', { inProgressCount: 1, entraAccounts: ['taepyeongyang@contoso.onmicrosoft.com'], entraLinked: true }),
  mk('c2', 'MAPS손해보험', '보험', '활성', { inProgressCount: 1, lastUpload: '10-29' }),
  mk('c3', '누리의료재단', '의료', '계약 대기', { passwordSetAt: undefined, lastUpload: undefined }),
  mk('c4', '한빛유통', '유통', '종료', { archived: true }),
];

export const companyRunsFixture: CompanyRun[] = [
  { date: '2026-10-20', runId: 'MIG-20261020-001', fileCount: 2, rows: 2380, quarantined: 120, status: '완료', sourceState: '보관 중 · 11-19 삭제', files: [{ name: 'consult_202610.csv', kind: '표', rows: 1800 }, { name: 'complaint_202610.xlsx', kind: '표', rows: 700 }] },
];
