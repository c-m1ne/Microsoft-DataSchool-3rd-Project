// 2026-11-04(수) [화면설계서 ADM-001 입력 확인(p.58)]으로 회원사 입력 검증 추가
import type { Company, CompanyContact } from '../../data/types';

export interface CompanyErrors {
  name?: string;
  bizNo?: string;
  contact?: string;
  email?: string;
  period?: string;
  password?: string;
  // 2026-11-18(수) [회원사 계정 연결]로 Entra 로그인 계정 오류 추가
  // 2026-11-23(월) [계정이 여러 개일 수 있어서] 이름을 entraAccounts로 수정
  entraAccounts?: string;
  // 2026-11-24(화) [시스템 연동 회원사는 실행할 파이프라인 이름이 필요해서] 파이프라인 이름 오류 추가
  pipelineName?: string;
}

// 2026-11-09(월) [회사명이 저장소 폴더 이름으로 쓰여서] 한글 · 영문 · 숫자만 허용하는 규칙 추가 (데이터 팀 논의 후 넓힐 수 있게 한 곳에 둠)
export const NAME_PATTERN = /^[가-힣A-Za-z0-9]+$/;
export const NAME_HINT = '한글, 영문, 숫자만 쓸 수 있어요. 공백과 특수문자는 사용할 수 없어요';

const BIZ = /^\d{3}-\d{2}-\d{5}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// 2026-11-23(월) [한 회원사에 계정이 여러 개일 수 있어서] 계정 하나의 형식 확인과 최대 개수(서버와 같음)를 내보냄
export const isUpn = (v: string) => EMAIL.test(v.trim());
export const MAX_ACCOUNTS = 20;
// 2026-11-24(화) [서버와 같은 파이프라인 이름 길이 제한을 화면에서도 확인하려고] 최대 길이 추가
export const MAX_PIPELINE_NAME = 200;

// 2026-11-18(수) [잘못 입력한 담당자 칸만 빨갛게 표시하려고] 담당자 이름 비어 있음 · 이메일 형식 판정을 화면과 입력 확인이 같이 쓰도록 내보냄
export const contactNameMissing = (x: CompanyContact) => !x.name.trim();
export const contactEmailBad = (x: CompanyContact) => !!x.email && !EMAIL.test(x.email);

export function validatePassword(pw: string, again: string): string | undefined {
  if (pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return '8자 이상, 영문과 숫자를 섞어 주세요';
  if (pw !== again) return '두 칸이 달라요';
  return undefined;
}

/** 저장 전 입력 확인. 새 회원사는 내려받기 비밀번호가 필수다. */
export function validateCompany(c: Company, all: Company[], isNew: boolean, pw: string, again: string): CompanyErrors {
  const e: CompanyErrors = {};
  if (!c.name.trim()) e.name = '회사명을 입력해 주세요';
  // 2026-11-09(월) [회사명이 저장소 폴더 이름으로 쓰여서] 허용 문자 검사 추가
  else if (!NAME_PATTERN.test(c.name.trim())) e.name = NAME_HINT;
  else if (all.some((x) => x.id !== c.id && x.name.trim() === c.name.trim())) e.name = '이미 있는 회사명이에요';
  if (c.bizNo && !BIZ.test(c.bizNo)) e.bizNo = '사업자번호는 000-00-00000 형식이에요';
  if (c.contacts.some(contactNameMissing)) e.contact = '담당자 이름을 입력해 주세요';
  if (c.contacts.some(contactEmailBad)) e.email = '이메일 형식이 맞지 않아요';
  // 2026-11-18(수) [회원사 계정 연결]로 로그인 계정을 이메일 형식(UPN)으로 확인하는 검사 추가 (실제 계정 확인은 서버가 Entra에서 한다)
  if ((c.entraAccounts ?? []).some((x) => !isUpn(x))) e.entraAccounts = '이메일 형식(UPN)으로 입력해 주세요';
  else if ((c.entraAccounts ?? []).length > MAX_ACCOUNTS) e.entraAccounts = `로그인 계정은 ${MAX_ACCOUNTS}개까지 연결할 수 있어요`;
  // 2026-11-24(화) [시스템 연동 회원사는 파이프라인 이름이 있어야 가져오기를 실행할 수 있어서] 시스템 연동이면 파이프라인 이름 필수 확인 추가
  if (c.systemLinked) {
    const pn = (c.pipelineName ?? '').trim();
    if (!pn) e.pipelineName = '파이프라인 이름을 입력해 주세요';
    else if (pn.length > MAX_PIPELINE_NAME) e.pipelineName = `파이프라인 이름은 ${MAX_PIPELINE_NAME}자까지 쓸 수 있어요`;
  }
  if (c.contractStart && c.contractEnd && c.contractEnd < c.contractStart) e.period = '계약 종료일이 시작일보다 빨라요';
  // 2026-11-09(월) [값이 올바른데도 password: undefined 키가 남아 저장이 막혀서] 오류가 있을 때만 키를 넣도록 수정
  const pwErr = isNew || pw || again ? validatePassword(pw, again) : undefined;
  if (pwErr) e.password = pwErr;
  return e;
}
