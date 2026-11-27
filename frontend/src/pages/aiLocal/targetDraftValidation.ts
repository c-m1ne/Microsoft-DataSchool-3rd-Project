import type { DirectSourceCsvResult, DirectTargetSelection } from '../../data/directSourceCsv';
import { validTargetType } from './designBatchModel';
import { codePhysicalName, physicalSqlIdentifier, type TargetColumn } from './flowModel';

export type TargetDraftIssue = { columnId: string | null; label: string; reason: string };
export type TargetDraftValidation = { issues: TargetDraftIssue[]; selections: DirectTargetSelection[] };

function serverType(type: string): string | null {
  const value = type.trim().toUpperCase();
  if (!validTargetType(value)) return null;
  if (value === 'TEXT' || /^(?:VARCHAR2?|CHAR)\(/.test(value)) return 'string';
  if (/^(?:DECIMAL|NUMERIC|NUMBER)\(/.test(value)) return 'decimal';
  if (value === 'BIGINT' || value === 'INTEGER' || value === 'INT') return 'integer';
  if (value === 'DATE') return 'date';
  if (value === 'DATETIME' || value === 'TIMESTAMP') return 'datetime';
  if (value === 'BOOLEAN') return 'boolean';
  return null;
}

/** Validate one immutable Source preview against user-reviewed Target proposals. */
export function validateTargetDraft(input: {
  tableName: string;
  physicalName: string;
  columns: readonly TargetColumn[];
  standardization: DirectSourceCsvResult['standardization'];
}): TargetDraftValidation {
  const { tableName, physicalName, columns, standardization } = input;
  const issues: TargetDraftIssue[] = [];
  const selections: DirectTargetSelection[] = [];
  const issue = (columnId: string | null, label: string, reason: string) => {
    issues.push({ columnId, label, reason });
  };
  if (!tableName.trim()) issue(null, 'Target 테이블', '논리명을 입력하세요.');
  if (!physicalSqlIdentifier(physicalName)) issue(null, 'Target 테이블', '물리명을 SQL 식별자 규칙에 맞게 입력하세요.');
  if (columns.length === 0 || columns.length > 64)
    issue(null, 'Target 컬럼', '1~64개 컬럼을 선택하세요.');

  const sources = new Map(standardization.map(row => [row.id, row]));
  const seenNames = new Set<string>();
  const seenSources = new Set<string>();
  for (const row of columns) {
    const label = row.logicalName.trim() || row.physicalName || row.id;
    const name = physicalSqlIdentifier(row.physicalName);
    const type = serverType(row.type);
    let allowed = true;
    const fail = (reason: string) => { issue(row.id, label, reason); allowed = false; };
    if (!name) fail('물리명이 비어 있거나 SQL 식별자 규칙에 맞지 않습니다.');
    const search = row.searchPreviewId !== undefined;
    if (name && codePhysicalName(row.logicalName, name) !== name &&
        !(search && row.standard?.physicalName === name) &&
        !(row.dictionary === 'public' && row.candidateId && sources.get(row.sourceId ?? '')?.candidates.some(c => c.id === row.candidateId && c.basis === 'public' && c.standard?.physicalName === name)))
      fail('코드 용어의 물리명은 _CD로 끝나야 합니다.');
    if (name && seenNames.has(name)) fail('같은 Target 안에서 물리명이 중복됩니다.');
    if (name) seenNames.add(name);
    if (row.needsPhysicalNameReview) fail('자동 생성된 임시 물리명을 수정해야 합니다.');
    if (!type) fail('지원되는 자료형과 길이를 입력하세요.');
    if (row.decision !== 'approved-preview') fail('이 컬럼의 검토 버튼을 눌러 확인하세요.');

    const source = row.sourceId ? sources.get(row.sourceId) : undefined;
    const unbound = row.sourceUnbound === true && !row.sourceId;
    if (!source && !unbound) fail('현재 Source 스키마에 연결된 검증용 컬럼이 없습니다.');
    if (unbound && !search && (row.dictionary !== 'unregistered' || row.candidateId))
      fail('원본 미연결 Target은 기존 사전 후보 승인으로 표시할 수 없습니다.');
    if (row.sourceId && seenSources.has(row.sourceId)) fail('같은 Source 컬럼을 두 번 선택했습니다.');
    if (row.sourceId) seenSources.add(row.sourceId);

    const candidate = row.candidateId ? source?.candidates.find(c => c.id === row.candidateId) : undefined;
    if (search) {
      if (row.dictionary !== 'public' || !row.candidateId?.startsWith('search-public-') || !row.searchVersion ||
          !row.standard || row.standard.physicalName !== name || row.standard.sqlType !== row.type || !row.logicalName.trim())
        fail('검색으로 확인한 표준 물리명·자료형과 후보 정보를 유지해 주세요.');
    } else if (row.candidateId) {
      if (!candidate || candidate.basis !== row.dictionary) fail('현재 서버 사전 후보와 컬럼 선택이 일치하지 않습니다.');
    } else if (row.dictionary !== 'unregistered') {
      fail('표준사전 후보 선택 근거를 다시 확인하세요.');
    } else if (row.logicalName.trim().length < 2 || row.logicalName.trim().length > 40) {
      fail('GPT 신규 후보의 논리명은 2~40자로 확인하세요.');
    }
    if (!allowed || !name || !type) continue;
    if (search && row.candidateId && row.searchPreviewId && row.searchVersion) {
      selections.push({ sourceId: source?.id ?? null, candidateId: row.candidateId, version: row.searchVersion,
        name, type, searchPreviewId: row.searchPreviewId, physicalDataType: row.type,
        logicalLabel: row.logicalName.trim(), reviewAcknowledged: true });
      continue;
    }
    if (unbound) {
      selections.push({ sourceId: null, candidateId: null, name, type, version: null,
        aiTerm: row.logicalName.trim(), reviewAcknowledged: true });
      continue;
    }
    if (!source) continue;
    if (candidate) {
      selections.push({ sourceId: source.id, candidateId: candidate.id, name, type, version: candidate.version });
    } else {
      selections.push({ sourceId: source.id, candidateId: null, name, type, version: null,
        aiTerm: row.logicalName.trim(), reviewAcknowledged: true });
    }
  }
  return { issues, selections };
}
