// 2026-11-30(월) [AI 개인정보 처리 정책 팝업 추가]로 정책 문서와 보안 상태 연결 시험 추가
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const policy = readFileSync(new URL('../src/policy/aiPrivacyPolicy.ts', import.meta.url), 'utf8');
const header = readFileSync(new URL('../src/layout/AppHeader.tsx', import.meta.url), 'utf8');

test('정책 문서는 보내는 정보 · 보내지 않는 정보 · 확인 안 된 것을 모두 담는다', () => {
  for (const title of ['AI로 보내는 정보', 'AI로 보내지 않는 정보', '확인이 더 필요한 것']) assert.ok(policy.includes(title), title);
  assert.ok(policy.includes('확인 안 됨'));
});

test('보안 상태의 AI 개인정보 처리 정책 행에 정책 보기가 있고 팝업을 연다', () => {
  assert.ok(header.includes('AI 개인정보 처리 정책'));
  assert.ok(header.includes('정책 보기'));
  assert.ok(header.includes('<AiPrivacyPolicyModal'));
});
