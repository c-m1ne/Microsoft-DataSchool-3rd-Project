import type { CompletedTarget } from './completedTargetModel';
import { canPublishMapping, validateOperationalReview, type OperationalReview } from '../../data/operationalMappingReview';
import { buildLinks, sourceColumnInventory } from './targetAgentModel';
import { targetPrimaryKeyPreview } from './flowModel';

/** Dependency-free OOXML workbooks for preview and authoritative review results. */
const xmlEscape = (value: unknown) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const textEncoder = new TextEncoder();
const tablePalette = (i: number) => i % 2 === 0 ? 2 : 3;
const excelColumn = (number: number): string => number > 26 ? excelColumn(Math.floor((number - 1) / 26)) + excelColumn((number - 1) % 26 + 1) : String.fromCharCode(64 + number);

function sheetXml(rows: Array<{ values: Array<string | number>; style?: number }>, widths: number[]): string {
  const content = rows.map((row, index) => `<row r="${index + 1}">${row.values.map((value, col) => {
    const ref = `${excelColumn(col + 1)}${index + 1}`;
    const style = row.style ? ` s="${row.style}"` : '';
    return typeof value === 'number' ? `<c r="${ref}"${style}><v>${value}</v></c>` : `<c r="${ref}" t="inlineStr"${style}><is><t>${xmlEscape(value)}</t></is></c>`;
  }).join('')}</row>`).join('');
  const cols = widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${content}</sheetData></worksheet>`;
}

function u16(n: number) { return [n & 255, (n >>> 8) & 255]; }
function u32(n: number) { return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]; }
function crc32(data: Uint8Array): number {
  let crc = -1;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}

/** ZIP STORE container: no compression or external package, valid XLSX format. */
function zipXml(files: Array<{ name: string; content: string }>): Uint8Array {
  const blocks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  let centralLength = 0;
  for (const file of files) {
    const name = textEncoder.encode(file.name);
    const bytes = textEncoder.encode(file.content);
    const crc = crc32(bytes);
    const local = new Uint8Array([80, 75, 3, 4, ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(bytes.length), ...u32(bytes.length), ...u16(name.length), ...u16(0)]);
    const directory = new Uint8Array([80, 75, 1, 2, ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(bytes.length), ...u32(bytes.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]);
    blocks.push(local, name, bytes);
    central.push(directory, name);
    offset += local.length + name.length + bytes.length;
    centralLength += directory.length + name.length;
  }
  const end = new Uint8Array([80, 75, 5, 6, ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(centralLength), ...u32(offset), ...u16(0)]);
  const output = new Uint8Array(offset + centralLength + end.length);
  let cursor = 0;
  for (const block of [...blocks, ...central, end]) { output.set(block, cursor); cursor += block.length; }
  return output;
}

export function targetModelWorkbook(tasks: CompletedTarget[]): Uint8Array {
  const targetRows: Array<{ values: Array<string | number>; style?: number }> = [
    { values: ['Target Logical', 'Target Physical', 'Column Logical', 'Column Physical', 'Data Type', 'Mapped Sources', 'Gold Base Name', 'Status', 'KEY', 'NULLABLE', 'PHYSICAL_POLICY'], style: 1 },
  ];
  const linkRows: Array<{ values: Array<string | number>; style?: number }> = [
    { values: ['Source File', 'Source Table', 'Source Column', 'Target Table', 'Target Column', 'Decision'], style: 1 },
  ];
  const summaryRows: Array<{ values: Array<string | number>; style?: number }> = [
    { values: ['MAPS Target Model Preview', 'In-memory demo only; Gold export not connected'], style: 1 },
    { values: ['Preview Target Count', tasks.length] },
    { values: ['Review Status', 'Mapped = preview approved; Pending = not reviewed; Rejected = rejected; Unmapped = no candidate. Not a persisted approval.'] },
    { values: ['Key Policy', 'User-selected preview only; GENERATE_ID execution not connected. Blank nullability is unspecified.'] },
    { values: ['Target Physical', 'Gold Base Name'], style: 1 },
  ];
  const sourceRows: Array<{ values: Array<string | number>; style?: number }> = [{ values: ['Source File', 'Source Origin', 'Source Table', 'Source Column', 'Source Type', 'Target Table', 'Approved Targets', 'Pending Targets', 'Rejected Targets', 'Status'], style: 1 }];
  tasks.forEach((task, index) => {
    const tables = task.sources;
    const links = tables.flatMap(table => buildLinks(table, task.columns, task.overrides)
      .filter(link => link.source !== null && link.decision === 'approved')
      .map(link => ({ table, link })));
    for (const column of task.columns) {
      const count = links.filter(({ link }) => link.targetId === column.id).length;
      const pk = targetPrimaryKeyPreview(column);
      targetRows.push({ values: [task.targetLogical, task.targetPhysical, column.logicalName, column.physicalName, column.type, count, task.targetPhysical, count ? 'Mapped' : 'Unmapped', pk.keyRole ?? '', pk.nullable === false ? 'N' : '', pk.physicalPolicy ?? ''], style: tablePalette(index) });
    }
    for (const { table, link } of links) {
      const target = task.columns.find(column => column.id === link.targetId);
      linkRows.push({ values: [table.fileName ?? table.label, table.physicalTableName ?? '', link.source ?? '', task.targetPhysical, target?.physicalName ?? '', 'Preview approved'], style: tablePalette(index) });
    }
    for (const table of tables) for (const column of sourceColumnInventory(table, task.columns, task.overrides)) {
      sourceRows.push({ values: [table.fileName ?? table.label, table.origin, table.physicalTableName ?? '', column.name, column.dataType, task.targetPhysical, column.targetColumns.join(', '), column.pendingTargetColumns.join(', '), column.rejectedTargetColumns.join(', '), column.status], style: tablePalette(index) });
    }
    summaryRows.push({ values: [task.targetPhysical, task.targetPhysical], style: tablePalette(index) });
  });
  return packageModelWorkbook(summaryRows, targetRows, linkRows, sourceRows);
}

/** Use only current server decisions. Candidate lists and browser overrides are never approvals. */
export function operationalModelWorkbook(snapshot: OperationalReview, sourceFileName: string): Uint8Array {
  const current = validateOperationalReview(snapshot, snapshot.batchId);
  if (!canPublishMapping(current) || !sourceFileName.trim())
    throw new Error('현재 서버의 원본 검토 결과와 파일명을 모두 확인해 주세요.');
  const { scope, binding } = current;
  const summaryRows: WorkbookRow[] = [
    { values: ['MAPS Confirmed Mapping Review', 'Server review ledger; Gold execution and delivery are not asserted'], style: 1 },
    { values: ['Source File', sourceFileName] },
    { values: ['Source File ID', scope.tableId] },
    { values: ['Source Table', scope.sourceTable] },
    { values: ['Source System', scope.systemId] },
    { values: ['Batch ID', current.batchId] },
    { values: ['Result Version', binding.resultVersion] },
    { values: ['Result Fingerprint', binding.resultFingerprint] },
    { values: ['Target Version', binding.targetVersion] },
    { values: ['Target Fingerprint', binding.targetFingerprint] },
    { values: ['Mapped', current.decisions.filter(d => d.status === 'approved').length] },
    { values: ['Excluded', current.decisions.filter(d => d.status === 'excluded').length] },
    { values: ['Rejected', current.decisions.filter(d => d.status === 'rejected').length] },
    { values: ['Review Status', 'All current Source columns have an explicit server decision. Unmapped Target columns are not approved links.'] },
  ];
  const targetRows: WorkbookRow[] = [{ values: ['Target Table', 'Target Column ID', 'Target Column', 'Data Type', 'KEY', 'Status'], style: 1 }];
  const linkRows: WorkbookRow[] = [{ values: ['Source File', 'Source File ID', 'Source Table', 'Source Column', 'Target Table', 'Target Column', 'Process Type', 'Decision ID', 'Status'], style: 1 }];
  const sourceRows: WorkbookRow[] = [{ values: ['Source File', 'Source File ID', 'Source System', 'Source Table', 'Source Column', 'Source Type', 'Target Table', 'Target Column', 'Process Type', 'Decision ID', 'Status'], style: 1 }];
  const tableIds = [...new Set(scope.targets.map(t => t.tableId))];
  for (const target of scope.targets) {
    const approved = current.decisions.filter(d => d.status === 'approved' && d.targetTableId === target.tableId && d.targetColumnId === target.columnId);
    if (approved.length > 1) throw new Error('중복 승인된 Target 컬럼을 확인해 주세요.');
    targetRows.push({ values: [target.tableId, target.columnId, target.name, target.dataType, target.isPrimaryKey ? 'PK' : '', approved.length ? 'Mapped' : 'Unmapped'], style: tablePalette(tableIds.indexOf(target.tableId)) });
  }
  for (const source of scope.sources) {
    const decision = current.decisions.find(d => d.sourceColumnId === source.columnId)!;
    const target = decision.status === 'approved' ? scope.targets.find(t => t.tableId === decision.targetTableId && t.columnId === decision.targetColumnId) : undefined;
    if (decision.status === 'approved' && !target) throw new Error('승인된 Target을 확인할 수 없어요.');
    const status = decision.status === 'approved' ? 'Mapped' : decision.status === 'excluded' ? 'Excluded' : 'Rejected';
    const style = target ? tablePalette(tableIds.indexOf(target.tableId)) : undefined;
    sourceRows.push({ values: [sourceFileName, scope.tableId, scope.systemId, scope.sourceTable, source.name, source.sourceDataType, target?.tableId ?? '', target?.name ?? '', decision.processType ?? '', decision.decisionId, status], style });
    if (target) linkRows.push({ values: [sourceFileName, scope.tableId, scope.sourceTable, source.name, target.tableId, target.name, decision.processType ?? '', decision.decisionId, 'Approved'], style });
  }
  return packageModelWorkbook(summaryRows, targetRows, linkRows, sourceRows, true);
}

type WorkbookRow = { values: Array<string | number>; style?: number };
function packageModelWorkbook(summaryRows: WorkbookRow[], targetRows: WorkbookRow[], linkRows: WorkbookRow[], sourceRows: WorkbookRow[], operational = false): Uint8Array {
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet4.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Summary" sheetId="1" r:id="rId1"/><sheet name="Target Models" sheetId="2" r:id="rId2"/><sheet name="Approved Links" sheetId="3" r:id="rId3"/><sheet name="Source Columns" sheetId="4" r:id="rId5"/></sheets></workbook>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/></Relationships>`;
  const packageRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Aptos"/></font><font><b/><sz val="11"/><name val="Aptos"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCEAFB"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDF4E3"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/></cellXfs></styleSheet>`;
  return zipXml([
    { name: '[Content_Types].xml', content: contentTypes },
    { name: '_rels/.rels', content: packageRels },
    { name: 'xl/workbook.xml', content: workbook },
    { name: 'xl/_rels/workbook.xml.rels', content: rels },
    { name: 'xl/styles.xml', content: styles },
    { name: 'xl/worksheets/sheet1.xml', content: sheetXml(summaryRows, [30, 100]) },
    { name: 'xl/worksheets/sheet2.xml', content: sheetXml(targetRows, operational ? [30, 30, 30, 22, 12, 18] : [24, 28, 24, 28, 20, 18, 28, 22, 12, 14, 22]) },
    { name: 'xl/worksheets/sheet3.xml', content: sheetXml(linkRows, operational ? [38, 40, 36, 30, 30, 30, 20, 40, 18] : [38, 30, 30, 28, 30, 22]) },
    { name: 'xl/worksheets/sheet4.xml', content: sheetXml(sourceRows, operational ? [38, 40, 24, 36, 30, 20, 30, 30, 20, 40, 18] : [38, 22, 30, 30, 18, 28, 35, 35, 35, 18]) },
  ]);
}

export function downloadTargetModelWorkbook(tasks: CompletedTarget[]): void {
  if (!tasks.length) return;
  downloadWorkbook(targetModelWorkbook(tasks), 'MAPS_Target_Model_Preview.xlsx');
}

export function downloadOperationalModelWorkbook(snapshot: OperationalReview, sourceFileName: string): void {
  downloadWorkbook(operationalModelWorkbook(snapshot, sourceFileName), 'MAPS_Confirmed_Mapping_Review.xlsx');
}

function downloadWorkbook(bytes: Uint8Array, fileName: string): void {
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
