import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/pages/aiLocal/customerContext.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const module = { exports: {} };
new Function('exports', 'require', 'module', compiled)(module.exports, () => { throw Error('Unexpected import'); }, module);
const { parseCustomerContext } = module.exports;
const file = (text, name = 'synthetic.csv') => new File([text], name);

test('customer metadata links only exact source columns', async () => {
  const result = await parseCustomerContext(file('column_name,description,data_type\nCONSULTATION_ID,"Unique consultation, not a customer ID",VARCHAR\nNOT_IN_SOURCE,Not linked,TEXT\n'),
    'customer_metadata', ['consultation_id', 'CHNL_CD']);
  assert.equal(result.linked, 1);
  assert.equal(result.unmatched, 1);
  assert.equal(result.notes.CONSULTATION_ID, 'Unique consultation, not a customer ID | Declared type: VARCHAR');
});
test('business context supports JSON and never infers missing columns', async () => {
  const value = await parseCustomerContext(file(JSON.stringify({ columns: [
    { column_name: 'CHNL_CD', business_definition: 'Inbound channel, WEB or APP' },
  ] }), 'synthetic.json'), 'business_concept', ['CHNL_CD', 'TRY_CNT']);
  assert.equal(value.linked, 1);
  assert.equal(value.notes.CHNL_CD, 'Inbound channel, WEB or APP');
  assert.equal(value.notes.TRY_CNT, undefined);
});
test('duplicate same-named records are held as ambiguous', async () => {
  const value = await parseCustomerContext(file('column_name,description\nCONSULTATION_ID,One meaning\nCONSULTATION_ID,Another meaning\n'),
    'customer_metadata', ['CONSULTATION_ID']);
  assert.equal(value.linked, 0);
  assert.equal(value.ambiguous, 1);
});
test('rejects incompatible rows and oversize files', async () => {
  await assert.rejects(parseCustomerContext(file('column_name,description\nA,Hello\nB'), 'business_concept', ['A']), /columns/);
  await assert.rejects(parseCustomerContext(file('NOT_A_SOURCE,PRIVATE_DATA\nA,x\n'), 'business_concept', ['A']), /column name/);
  await assert.rejects(parseCustomerContext(file('a'.repeat(300000)), 'customer_metadata', ['A']), /bytes/);
});
