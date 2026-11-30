// 2026-11-30(월) [보안 상태를 서버가 읽은 값만 확인으로 보이게] 보안 상태 팝업 연결 시험 추가
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const header = read('../src/layout/AppHeader.tsx');
const api = read('../src/data/ApiDataProvider.ts');
const modal = read('../src/components/SecurityEvidenceModal.tsx');

test('보안 상태는 서버 API에서 읽고 목업 값 · 확인 필요 표시가 없다', () => {
  assert.ok(api.includes("'/api/security/status'"));
  assert.ok(header.includes('getSecurityStatus'));
  assert.ok(!header.includes('확인 필요'));
  assert.ok(!header.includes('확인됨'));
});

test('행마다 확인 왼쪽에 근거 버튼이 있고 근거 팝업을 연다', () => {
  assert.ok(header.includes('actionLabel="근거"'));
  assert.ok(header.includes('<SecurityEvidenceModal'));
  assert.ok(modal.includes('row.evidence.map'));
  assert.ok(modal.includes('row.method'));
});

test('AI로 보내는 정보 · AI 인증 행은 만들지 않는다', () => {
  assert.ok(!header.includes('AI로 보내는 정보'));
  assert.ok(!header.includes('AI 인증'));
});
