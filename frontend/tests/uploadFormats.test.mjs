// 2026-11-28(토) [파이프라인이 csv · txt · xlsx · json을 받게 돼서] 업로드 형식 규칙 · JSON 모양 · XLSX 시트 개수 검사 시험 추가
import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';
import { MIB, UPLOAD_EXTENSIONS, extOf, sizeProblem } from '../src/pages/registration/uploadRules.mjs';
import { jsonShapeProblem } from '../src/pages/registration/jsonCheck.mjs';
import { inspectXlsx } from '../src/pages/registration/xlsxCheck.mjs';

test('허용 확장자는 파이프라인과 같다 (ZIP 없음)', () => {
  assert.deepEqual(UPLOAD_EXTENSIONS, ['csv', 'txt', 'xlsx', 'json']);
  assert.equal(extOf('A.CSV'), 'csv');
  assert.equal(extOf('noext'), '');
});

test('용량 한도: XLSX · JSON만 50 MiB, CSV · TXT는 한도 없음', () => {
  assert.equal(sizeProblem('xlsx', 50 * MIB), null);
  assert.match(sizeProblem('xlsx', 50 * MIB + 1), /50 MiB/);
  assert.match(sizeProblem('json', 51 * MIB), /JSON/);
  assert.equal(sizeProblem('csv', 900 * MIB), null);
  assert.equal(sizeProblem('txt', 900 * MIB), null);
});

test('JSON: 평면 객체 배열만 받는다', () => {
  assert.equal(jsonShapeProblem([{ a: 1, b: 'x', c: null, d: true }, { a: 2 }]), null);
  assert.match(jsonShapeProblem({ data: [] }), /최상위/);
  assert.match(jsonShapeProblem([]), /데이터가 없어요/);
  assert.match(jsonShapeProblem([{ a: 1 }, 3]), /2번째 항목/);
  assert.match(jsonShapeProblem([{ a: { b: 1 } }]), /중첩/);
  assert.match(jsonShapeProblem([{ a: [1] }]), /중첩/);
  assert.match(jsonShapeProblem([{ '': 1 }]), /비어 있는 키/);
  assert.match(jsonShapeProblem([{}, {}]), /모든 객체가 비어/);
});

test('JSON: 대소문자만 다른 키는 겹친 것으로 본다 (객체 안 · 객체 사이 모두)', () => {
  assert.match(jsonShapeProblem([{ id: 1, ID: 2 }]), /대소문자/);
  assert.match(jsonShapeProblem([{ id: 1 }, { ID: 2 }]), /대소문자/);
  assert.equal(jsonShapeProblem([{ id: 1 }, { id: 2 }]), null);
});

// 시험용 최소 ZIP(xlsx 껍데기): xl/workbook.xml 하나만 담는다
function zipWithWorkbook(xml, method = 8) {
  const name = Buffer.from('xl/workbook.xml');
  const data = method === 8 ? zlib.deflateRawSync(Buffer.from(xml)) : Buffer.from(xml);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(method, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(xml.length, 22);
  local.writeUInt16LE(name.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(method, 10);
  cd.writeUInt32LE(data.length, 20);
  cd.writeUInt32LE(xml.length, 24);
  cd.writeUInt16LE(name.length, 28);
  cd.writeUInt32LE(0, 42);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  const localPart = Buffer.concat([local, name, data]);
  const cdPart = Buffer.concat([cd, name]);
  eocd.writeUInt32LE(cdPart.length, 12);
  eocd.writeUInt32LE(localPart.length, 16);
  return Buffer.concat([localPart, cdPart, eocd]);
}
const reader = (buf) => async (s, e) => new Uint8Array(buf.subarray(s, Math.min(e, buf.length)));

test('XLSX: 시트가 하나면 통과, 여러 개면 개수와 함께 반려', async () => {
  const one = zipWithWorkbook('<workbook><sheets><sheet name="a" sheetId="1" r:id="rId1"/></sheets></workbook>');
  assert.deepEqual(await inspectXlsx(reader(one), one.length), { sheets: 1 });
  const stored = zipWithWorkbook('<workbook><sheets><sheet name="a" sheetId="1"/></sheets></workbook>', 0);
  assert.deepEqual(await inspectXlsx(reader(stored), stored.length), { sheets: 1 });
  const two = zipWithWorkbook('<workbook><sheets><sheet name="a" sheetId="1"/><sheet name="b" sheetId="2" state="hidden"/></sheets></workbook>');
  const r = await inspectXlsx(reader(two), two.length);
  assert.match(r.problem, /시트가 2개/);
});

test('XLSX: 암호 파일 · 엑셀이 아닌 파일 · 손상 파일', async () => {
  const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.alloc(100)]);
  assert.match((await inspectXlsx(reader(ole), ole.length)).problem, /암호/);
  const txt = Buffer.from('hello world, this is not a spreadsheet at all');
  assert.match((await inspectXlsx(reader(txt), txt.length)).problem, /엑셀/);
  assert.match((await inspectXlsx(reader(Buffer.alloc(3)), 3)).problem, /엑셀/);
  const noWorkbook = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(60)]);
  assert.match((await inspectXlsx(reader(noWorkbook), noWorkbook.length)).problem, /엑셀/);
});
