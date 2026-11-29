// 2026-11-29(일) [격리 상세에도 개인정보 가리기 토글을 적용하려고] 값 가림 시험 추가
import assert from 'node:assert/strict';
import test from 'node:test';
import { maskBirth, maskEmail, maskName, maskPhone, maskValue } from '../src/masking/maskText.mjs';

test('이름 · 전화번호 가림은 기존 규칙 그대로', () => {
  assert.equal(maskName('김민준'), '김*준');
  assert.equal(maskName('이서'), '이*');
  assert.equal(maskPhone('010-1234-5678'), '010-****-5678');
  assert.equal(maskPhone('1010-7781-3321'), '1010-****-3321');
});

test('이메일은 첫 글자와 도메인만, 생년월일은 앞 4자리만 보인다', () => {
  assert.equal(maskEmail('minjun@example.com'), 'm*****@example.com');
  assert.equal(maskEmail('a@b'), 'a**@b');
  assert.equal(maskBirth('1990-03-15'), '1990-**-**');
  assert.equal(maskBirth('19900315'), '1990****');
});

test('의미 타입을 알면 그것으로 가린다(형식이 틀린 값도)', () => {
  assert.equal(maskValue('minjun@@example', { semanticType: 'EMAIL' }), 'm******@example');
  assert.equal(maskValue('010-1234-5', { semanticType: 'PHONE' }), '010-****-5');
  assert.equal(maskValue('1990-13-45', { semanticType: 'DATE_OF_BIRTH' }), '1990-**-**');
});

test('의미 타입을 모르면 컬럼 이름과 값 모양으로 짐작한다', () => {
  assert.equal(maskValue('a@b.com', {}), 'a**@b.com');
  assert.equal(maskValue('02-555-1234', {}), '02-****-1234');
  assert.equal(maskValue('김민준', { column: '고객명' }), '김*준');
  assert.equal(maskValue('1990-03-15', { column: 'BIRTH_DT' }), '1990-**-**');
  assert.equal(maskValue('상담 완료', { column: '메모' }), '상담 완료');
  assert.equal(maskValue('12345', { column: '고객ID' }), '12345');
});

test('빈 값과 null은 그대로', () => {
  assert.equal(maskValue('', { semanticType: 'EMAIL' }), '');
  assert.equal(maskValue(null, { semanticType: 'EMAIL' }), null);
});
