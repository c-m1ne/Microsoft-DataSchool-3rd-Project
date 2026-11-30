import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareAgentQuestion, maskAgentText, sanitizeAgentHistory } from '../src/pages/aiLocal/agentPrivacy.mjs';

const phone = ['010', '0000', '9873'].join('-');
const rrn = ['000000', '1000000'].join('-');
test('domestic phone formats are masked and converted into a column question', () => {
  for (const value of [phone, phone.replaceAll('-', ''), phone.replaceAll('-', ' '), phone.replaceAll('-', '.'), '010-****-9873']) {
    const result = prepareAgentQuestion(value);
    assert.equal(result.display, '010-****-9873');
    assert.equal(result.prompt, '휴대전화번호 컬럼 추천해줘');
    assert.ok(result.notice.includes(result.display));
  }
});
test('resident number format is fully masked without validating identity', () => {
  for (const value of [rrn, rrn.replaceAll('-', ''), '******-*******']) {
    const result = prepareAgentQuestion(value);
    assert.equal(result.display, '******-*******');
    assert.equal(result.prompt, '주민등록번호 컬럼 추천해줘');
  }
});
test('mixed types are masked and held for separate questions', () => {
  const result = prepareAgentQuestion(phone + ' ' + rrn);
  assert.equal(result.mixed, true);
  assert.equal(result.prompt, '');
  assert.equal(result.display, '010-****-9873 ******-*******');
});
test('ordinary questions are unchanged', () => {
  const value = '고객명 컬럼 추천해줘';
  assert.deepEqual(prepareAgentQuestion(value), { display: value, prompt: value, notice: '', mixed: false });
});
test('mapping agent uses a mapping evidence question', () => {
  assert.equal(prepareAgentQuestion(phone, 'mapping').prompt, '휴대전화번호 컬럼의 매핑 추천 근거를 알려줘');
});
test('raw and masked identifiers are removed from conversation context', () => {
  assert.equal(sanitizeAgentHistory(phone + ' ' + rrn + ' 010-****-9873 ******-*******'), '[휴대전화번호] [주민등록번호] [휴대전화번호] [주민등록번호]');
});
test('long numeric identifiers are not partially matched', () => {
  const value = '9' + phone.replaceAll('-', '') + '9';
  assert.equal(prepareAgentQuestion(value).display, value);
});
test('model output is masked and pasted identifiers are normalized', () => {
  assert.equal(maskAgentText('번호 ' + phone + ' / ' + rrn), '번호 010-****-9873 / ******-*******');
  const wide = phone.replace(/[0-9]/g, digit => String.fromCharCode(digit.charCodeAt(0) + 0xfee0));
  assert.equal(prepareAgentQuestion(wide).prompt, '휴대전화번호 컬럼 추천해줘');
});
