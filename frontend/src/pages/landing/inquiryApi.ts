// 2026-11-24(화) [서버가 동의 여부를 확인하도록] 접수 내용에 동의 값 추가
// 2026-11-24(화) [서비스 문의 · 회원사 가입 신청 접수]를 위해 로그인 전 접수 요청 추가
import { env } from '../../config/env';

export interface InquiryPayload {
  kind: 'join' | 'ask';
  company: string;
  name: string;
  title: string;
  tel: string;
  email: string;
  serviceType?: 'general' | 'linked';
  body: string;
  consent: boolean;
  /** 사람이 채우지 않는 숨김 칸. 값이 있으면 서버가 접수하지 않는다 */
  website: string;
}

/** 접수에 실패하면 화면에 보일 문장을 담은 Error를 던진다 */
export async function sendInquiry(p: InquiryPayload): Promise<void> {
  if (!env.apiBaseUrl) throw new Error('지금은 접수할 수 없습니다. 잠시 뒤에 다시 시도해 주세요');
  let res: Response;
  try {
    res = await fetch(`${env.apiBaseUrl}/api/inquiries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p),
    });
  } catch {
    throw new Error('서버에 연결하지 못했습니다. 잠시 뒤에 다시 시도해 주세요');
  }
  if (res.ok) return;
  if (res.status === 429) throw new Error('요청이 많습니다. 잠시 뒤에 다시 시도해 주세요');
  let message = '접수하지 못했습니다. 잠시 뒤에 다시 시도해 주세요';
  try {
    const j = (await res.json()) as { message?: string };
    if (j.message) message = j.message;
  } catch {
    /* 본문이 JSON이 아니면 기본 문장을 쓴다 */
  }
  throw new Error(message);
}
