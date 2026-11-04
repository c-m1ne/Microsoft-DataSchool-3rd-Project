// 2026-11-04(수) [백엔드 골격이 생겨 회원사 · 회원사 선택을 실제 API로 받을 필요]로 API 데이터 제공자 추가
import { emptyProvider, type DataProvider } from './DataProvider';
import type { Company, CompanyRun, MemberTeam } from './types';
import type { Role } from '../session/types';

/** 서버 응답(날짜는 null 가능)을 화면 타입으로 맞춘다 */
function toCompany(r: Record<string, unknown>): Company {
  return {
    ...(r as unknown as Company),
    bizNo: (r.bizNo as string | null) ?? '',
    contractStart: (r.contractStart as string | null) ?? '',
    contractEnd: (r.contractEnd as string | null) ?? '',
    passwordSetAt: (r.passwordSetAt as string | null) ?? undefined,
    lastUpload: (r.lastUpload as string | null) ?? undefined,
  };
}

/**
 * 백엔드에 실제로 있는 것(회원사 관리 · 회원사 선택)만 API로 받는다.
 * Fabric · AI에 기대는 화면은 연동 전이라 빈 값 그대로 둔다 (emptyProvider).
 */
export function createApiProvider(baseUrl: string, role: Role): DataProvider {
  // 2026-11-04(수) [Entra ID 연결 전]이라 개발용 역할 헤더로 인증
  const call = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const res = await fetch(baseUrl + path, {
      ...init,
      headers: { 'Content-Type': 'application/json', 'X-Dev-Role': role, ...init?.headers },
    });
    if (!res.ok) throw new Error(await res.text());
    return (res.status === 204 ? undefined : await res.json()) as T;
  };

  return {
    ...emptyProvider,
    kind: 'api',
    getSelectableMembers: () => call<MemberTeam[]>('/api/members/selectable'),
    getCompanies: async () => (await call<Record<string, unknown>[]>('/api/companies')).map(toCompany),
    saveCompany: async (c, newPassword) => {
      const body = JSON.stringify({
        ...c,
        bizNo: c.bizNo || null,
        contractStart: c.contractStart || null,
        contractEnd: c.contractEnd || null,
        newPassword: newPassword ?? null,
      });
      const saved = c.id
        ? await call<Record<string, unknown>>(`/api/companies/${c.id}`, { method: 'PUT', body })
        : await call<Record<string, unknown>>('/api/companies', { method: 'POST', body });
      return toCompany(saved);
    },
    setCompanyArchived: (id, archived) =>
      call<void>(`/api/companies/${id}/${archived ? 'archive' : 'restore'}`, { method: 'POST' }),
    deleteCompany: (id) => call<void>(`/api/companies/${id}`, { method: 'DELETE' }),
    getCompanyRuns: (id) => call<CompanyRun[]>(`/api/companies/${id}/runs`),
  };
}
