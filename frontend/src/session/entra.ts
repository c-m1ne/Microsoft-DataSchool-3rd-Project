// 2026-11-11(수) [개발계에서 Entra ID 로그인 사용]으로 Entra 로그인 모듈 추가
import { InteractionRequiredAuthError, PublicClientApplication, type AccountInfo } from '@azure/msal-browser';
import { ROLE_LABEL, type Role } from './types';

const clientId = (import.meta.env.VITE_ENTRA_CLIENT_ID as string | undefined) ?? '';
const tenantId = (import.meta.env.VITE_ENTRA_TENANT_ID as string | undefined) ?? '';

/** 두 값이 모두 있을 때만 Entra 로그인을 쓴다. 없으면 개발용 역할 선택으로 동작 */
export const entraEnabled = clientId !== '' && tenantId !== '';

const API_SCOPE = `api://${clientId}/access_as_user`;
const ROLE_KEY = 'maps.loginRole';

const msal = entraEnabled
  ? new PublicClientApplication({
      auth: {
        clientId,
        authority: `https://login.microsoftonline.com/${tenantId}`,
        redirectUri: window.location.origin,
        postLogoutRedirectUri: window.location.origin,
      },
      cache: { cacheLocation: 'sessionStorage' },
    })
  : null;

export async function initEntra(): Promise<AccountInfo | null> {
  if (!msal) return null;
  await msal.initialize();
  const result = await msal.handleRedirectPromise();
  const account = result?.account ?? msal.getAllAccounts()[0] ?? null;
  if (account) msal.setActiveAccount(account);
  return account;
}

export function rolesOf(account: AccountInfo | null): Role[] {
  const raw = (account?.idTokenClaims?.roles as string[] | undefined) ?? [];
  return raw.filter((r): r is Role => r in ROLE_LABEL);
}

export function storedRole(): Role | null {
  const v = sessionStorage.getItem(ROLE_KEY);
  return v !== null && v in ROLE_LABEL ? (v as Role) : null;
}

export async function startEntraLogin(role: Role): Promise<void> {
  sessionStorage.setItem(ROLE_KEY, role);
  await msal?.loginRedirect({ scopes: [API_SCOPE] });
}

export async function endEntraSession(): Promise<void> {
  sessionStorage.removeItem(ROLE_KEY);
  await msal?.logoutRedirect({ account: msal.getActiveAccount() });
}

/** API 호출에 붙일 인증 헤더. 토큰이 만료되어 조용히 갱신할 수 없으면 다시 로그인으로 보낸다 */
export async function getApiAuthHeaders(): Promise<Record<string, string>> {
  const account = msal?.getActiveAccount();
  if (!msal || !account) throw new Error('로그인이 필요해요');
  try {
    const r = await msal.acquireTokenSilent({ scopes: [API_SCOPE], account });
    return { Authorization: `Bearer ${r.accessToken}` };
  } catch (err) {
    if (err instanceof InteractionRequiredAuthError) {
      await msal.acquireTokenRedirect({ scopes: [API_SCOPE], account });
    }
    throw err;
  }
}
