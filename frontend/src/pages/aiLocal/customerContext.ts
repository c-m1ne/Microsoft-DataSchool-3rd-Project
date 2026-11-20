/** Session-scoped customer context; never persists original files or sends raw rows to the model. */
export type CustomerContextKind = 'customer_metadata' | 'business_concept';
export interface CustomerContextUpload {
  name: string;
  notes: Record<string, string>;
  linked: number;
  unmatched: number;
  ambiguous: number;
  total: number;
}

const MAX_BYTES = 256 * 1024;
const MAX_ROWS = 512;
const MAX_DESCRIPTION = 240;
const COLUMN_KEYS = ['columnname', 'sourcecolumn', 'sourcefield', 'fieldname', 'column', '컬럼명', '항목명'];
const METADATA_KEYS = ['description', 'columndescription', 'definition', '설명', '컬럼설명', '업무설명'];
const BUSINESS_KEYS = ['businessdefinition', 'businessdescription', 'definition', 'description', 'meaning', '업무정의', '업무설명', '설명', '의미'];
const TYPE_KEYS = ['datatype', 'type', '자료형'];

export function normalizeContextColumn(value: string): string {
  return value.normalize('NFKC').trim().toUpperCase();
}
function normalizeKey(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/[\s_\-()]/g, '');
}
function normalizedValue(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : '';
}
function field(row: Record<string, unknown>, candidates: string[]): string {
  const found = Object.entries(row).find(([key]) => candidates.includes(normalizeKey(key)));
  return found ? normalizedValue(found[1]) : '';
}
function parseCsv(text: string): Array<Record<string, unknown>> {
  const rows: string[][] = [];
  let line: string[] = [], cell = '', quoted = false;
  for (let index = 0; index < text.length; index++) {
    const ch = text[index];
    if (ch === '"') {
      if (quoted && text[index + 1] === '"') { cell += '"'; index++; }
      else if (quoted) quoted = false;
      else if (cell.length === 0) quoted = true;
      else throw new Error('Invalid CSV quote structure.');
    } else if (ch === ',' && !quoted) { line.push(cell); cell = ''; }
    else if ((ch === '\n' || ch === '\r') && !quoted) {
      if (ch === '\r' && text[index + 1] === '\n') index++;
      line.push(cell); cell = '';
      if (line.some(value => value.length > 0)) rows.push(line);
      line = [];
      if (rows.length > MAX_ROWS + 1) throw new Error('Too many reference rows.');
    } else cell += ch;
  }
  if (quoted) throw new Error('Unclosed CSV quote.');
  line.push(cell);
  if (line.some(value => value.length > 0)) rows.push(line);
  if (!rows.length || rows.length > MAX_ROWS + 1) throw new Error('Invalid reference row count.');
  const headers = rows[0].map(key => key.trim());
  if (!headers.length || headers.length > 32 || headers.some(key => !key || key.length > 80) ||
      new Set(headers.map(normalizeKey)).size !== headers.length) throw new Error('Invalid or duplicate reference headers.');
  return rows.slice(1).map(values => {
    if (values.length !== headers.length) throw new Error('Reference CSV columns do not match the header.');
    return Object.fromEntries(headers.map((key, index) => [key, values[index]]));
  });
}

/** Accepts only explicit column-description records, not arbitrary uploaded source rows. */
export async function parseCustomerContext(file: Pick<File, 'name' | 'size' | 'arrayBuffer'>,
  kind: CustomerContextKind, sourceColumns: string[]): Promise<CustomerContextUpload> {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (!['csv', 'json'].includes(extension ?? '') || file.size < 1 || file.size > MAX_BYTES)
    throw new Error('CSV/JSON reference files must be 1–262144 bytes.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).replace(/^\uFEFF/, '');
  let rows: Array<Record<string, unknown>>;
  try {
    if (extension === 'csv') rows = parseCsv(text);
    else {
      const parsed: unknown = JSON.parse(text);
      const entries = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' &&
        'columns' in parsed ? (parsed as { columns: unknown }).columns : undefined;
      if (!Array.isArray(entries)) throw new Error('Reference JSON must contain a columns array.');
      rows = entries as Array<Record<string, unknown>>;
    }
  } catch (error) { throw new Error(error instanceof Error ? error.message : 'Invalid reference file.'); }
  if (!rows.length || rows.length > MAX_ROWS) throw new Error('Reference file must contain 1–512 rows.');
  const names = new Set(sourceColumns.map(normalizeContextColumn));
  const found = new Map<string, string[]>();
  let unmatched = 0;
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid reference row.');
    const column = normalizeContextColumn(field(row, COLUMN_KEYS));
    const description = field(row, kind === 'customer_metadata' ? METADATA_KEYS : BUSINESS_KEYS);
    const type = kind === 'customer_metadata' ? field(row, TYPE_KEYS) : '';
    if (!column || column.length > 128 || !/^[\p{L}\p{N}_-]+$/u.test(column) ||
      (!description && !type) || description.length > MAX_DESCRIPTION || type.length > 50)
      throw new Error('Each reference row needs a column name and a bounded description or type.');
    if (!names.has(column)) { unmatched++; continue; }
    const note = [description, type ? `Declared type: ${type}` : ''].filter(Boolean).join(' | ');
    found.set(column, [...(found.get(column) ?? []), note]);
  }
  const notes: Record<string, string> = Object.create(null);
  let ambiguous = 0;
  for (const [column, entries] of found) {
    if (entries.length !== 1) ambiguous++;
    else notes[column] = entries[0];
  }
  return { name: file.name, notes, linked: Object.keys(notes).length,
    unmatched, ambiguous, total: rows.length };
}
