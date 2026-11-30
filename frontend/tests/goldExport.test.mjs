// 2026-11-29(일) [PostgreSQL · MySQL을 막고 Azure SQL만 여는 규칙이 맞는지 확인하려고] 내보내기 엔진 판단 테스트 추가
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync(new URL('../src/data/goldExport.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
new Function('exports', 'require', 'module', code)(mod.exports, () => null, mod);
const { engineStates, isValidExportTable, exportErrorMessage, checkExportSchema } = mod.exports;

const azure = { id: 'a', name: '개발 Azure SQL', service: 'Azure SQL', engine: 'sqlserver', databaseName: 'SQLDB-Maps-Targets' };

test('등록된 연결이 있는 엔진만 열린다', () => {
  const open = Object.fromEntries(engineStates([azure], true).map((e) => [e.engine, e.open]));
  assert.deepEqual(open, { sqlserver: true, postgresql: false, mysql: false });
});

test('연결이 하나도 없으면 셋 다 막힌다', () => {
  assert.ok(engineStates([], true).every((e) => !e.open));
});

test('PostgreSQL 연결이 등록되면 그 엔진이 열린다', () => {
  const pg = { ...azure, id: 'p', engine: 'postgresql' };
  assert.equal(engineStates([azure, pg], true).find((e) => e.engine === 'postgresql').open, true);
});

test('Gold 적재 전에는 연결이 있어도 셋 다 잠긴다', () => {
  const states = engineStates([azure], false);
  assert.ok(states.every((e) => e.locked && !e.open));
});

test('Gold 적재 뒤에는 잠금이 풀리고 연결이 있는 엔진만 열린다', () => {
  const states = engineStates([azure], true);
  assert.ok(states.every((e) => !e.locked));
  assert.deepEqual(states.map((e) => e.open), [true, false, false]);
});

test('테이블 이름은 식별자 문자만 허용한다', () => {
  assert.ok(isValidExportTable('gold_sales'));
  for (const bad of ['', '1abc', 'a.b', 'a]; DROP', 'a'.repeat(65)]) assert.ok(!isValidExportTable(bad));
});

test('서버 오류 문구를 그대로 보여 주고 본문이 없으면 기본 문구를 쓴다', () => {
  assert.equal(exportErrorMessage(new Error(JSON.stringify({ message: '이미 내보낸 배치예요. 다시 내보낼 수 없어요.' }))), '이미 내보낸 배치예요. 다시 내보낼 수 없어요.');
  assert.match(exportErrorMessage(new Error('boom')), /다시 시도/);
});

// 2026-11-30(월) [대상 DB 테이블 구조 입력 요청]으로 스키마 검사 시험 추가
const ddl = 'CREATE TABLE CONSULTATION_EVENT (\n  CONSULTATION_EVENT_NO VARCHAR(64) NOT NULL PRIMARY KEY,\n  CONSULTATION_CONTENT VARCHAR(4000),\n  CONSULTATION_EVENT_DTM DATETIME\n);';

test('CREATE TABLE 하나이고 테이블 이름이 같으면 통과한다(대소문자 무시, 끝 세미콜론 허용)', () => {
  assert.equal(checkExportSchema(ddl, 'consultation_event'), null);
  assert.equal(checkExportSchema('', 'x'), null);
});

test('다른 문장 · 주석 · 다른 테이블 이름은 막는다', () => {
  assert.ok(checkExportSchema(ddl, 'OTHER'));
  assert.ok(checkExportSchema('DROP TABLE A', 'A'));
  assert.ok(checkExportSchema('CREATE TABLE A (X INT); DROP TABLE B', 'A'));
  assert.ok(checkExportSchema('CREATE TABLE A (X INT) -- x', 'A'));
});

// 2026-11-30(월) [내보낸 시각 컬럼을 서버가 붙이려고] EXPORTED_AT을 직접 넣으면 막는 시험 추가
test('EXPORTED_AT 컬럼을 직접 넣으면 막는다', () => {
  assert.ok(checkExportSchema('CREATE TABLE t (A INT, exported_at DATETIME)', 't'));
  assert.equal(checkExportSchema('CREATE TABLE t (A INT, B INT)', 't'), null);
});

// 2026-11-30(월) [Gold 테이블을 CSV로 내려받으려고] CSV 내려받기 연결 시험 추가
test('CSV 내려받기는 서버 csv 주소로 테이블 이름을 보내고 관리자 화면에 버튼이 있다', () => {
  const api = readFileSync(new URL('../src/data/goldExport.ts', import.meta.url), 'utf8');
  const panel = readFileSync(new URL('../src/pages/gold/GoldExportPanel.tsx', import.meta.url), 'utf8');
  assert.ok(api.includes('/csv?table=${encodeURIComponent(tableName)}'));
  assert.ok(panel.includes('CSV로 내려받기'));
  assert.ok(panel.includes('개인정보를 가리지 않은 원본'));
});

// 2026-11-30(월) [내보내기 화면 배치 · 안내 · 상태 바 · 예시 DDL 요청]으로 시험 추가
test('내보내기 패널: DB는 왼쪽 · DDL은 오른쪽 두 칸, 사용 불가 DB 빨간 칸 없음, 상태 바와 예시 DDL 버튼', () => {
  const panel = readFileSync(new URL('../src/pages/gold/GoldExportPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /gridTemplateColumns: 'repeat\(auto-fit, minmax\(320px, 1fr\)\)'/);
  assert.doesNotMatch(panel, /사용할 수 없어요/);
  assert.match(panel, /aria-label="내보내기 상태"/);
  assert.match(panel, /내보내기에 성공했어요/);
  assert.match(panel, /예시 DDL 확인하기/);
  assert.match(panel, /CREATE TABLE CONSULTATION_EVENT \(/);
  assert.match(panel, /주의\(!\) 비워 두면 대상 테이블에서 자동으로 만들어요<br \/>/);
});
