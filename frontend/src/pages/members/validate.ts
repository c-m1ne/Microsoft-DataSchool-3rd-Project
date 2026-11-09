// 2026-11-04(수) [화면설계서 ADM-001 입력 확인(p.58)]으로 회원사 입력 검증 추가
import type { Company } from '../../data/types';

export interface CompanyErrors {
  name?: string;
  bizNo?: string;
  contact?: string;
  email?: string;
  period?: string;
  password?: string;
}

const BIZ = /^\d{3}-\d{2}-\d{5}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validatePassword(pw: string, again: string): string | undefined {
  if (pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return '8자 이상, 영문과 숫자를 섞어 주세요';
  if (pw !== again) return '두 칸이 달라요';
  return undefined;
}

/** 저장 전 입력 확인. 새 회원사는 내려받기 비밀번호가 필수다. */
export function validateCompany(c: Company, all: Company[], isNew: boolean, pw: string, again: string): CompanyErrors {
  const e: CompanyErrors = {};
  if (!c.name.trim()) e.name = '회사명을 입력해 주세요';
  else if (all.some((x) => x.id !== c.id && x.name.trim() === c.name.trim())) e.name = '이미 있는 회사명이에요';
  if (c.bizNo && !BIZ.test(c.bizNo)) e.bizNo = '사업자번호는 000-00-00000 형식이에요';
  if (c.contacts.some((x) => !x.name.trim())) e.contact = '담당자 이름을 입력해 주세요';
  if (c.contacts.some((x) => x.email && !EMAIL.test(x.email))) e.email = '이메일 형식이 맞지 않아요';
  if (c.contractStart && c.contractEnd && c.contractEnd < c.contractStart) e.period = '계약 종료일이 시작일보다 빨라요';
  // 2026-11-09(월) [값이 올바른데도 password: undefined 키가 남아 저장이 막혀서] 오류가 있을 때만 키를 넣도록 수정
  const pwErr = isNew || pw || again ? validatePassword(pw, again) : undefined;
  if (pwErr) e.password = pwErr;
  return e;
}
