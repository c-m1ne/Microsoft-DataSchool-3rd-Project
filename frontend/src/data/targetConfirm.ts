// 2026-11-23(월) [관리자가 검토한 타겟 초안을 서버에 확정하려고] 확정 요청 본문 만들기와 오류 문구 추가
import type { DirectSourceCsvResult } from './directSourceCsv';

export type TargetDraftInput = {
  preview: DirectSourceCsvResult;
  workspace: { physicalName: string; fields: Record<string, { candidateId: string }> };
  reviewedAll?: boolean;
};
export type TargetConfirmBody = {
  requestId: string;
  customerProvided: boolean;
  tables: Array<{ tableId: string; name: string; columns: Array<{
    columnId: string; name: string; dataType: string; candidateId: string | null; dictionaryVersion: string | null; reviewed: boolean }> }>;
};
export type TargetState = { state: 'none' } | { state: 'confirmed'; revision: string; structureFingerprint: string; confirmedAt: string; confirmedBy: string };

export function targetTables(drafts: ReadonlyArray<TargetDraftInput>): TargetConfirmBody['tables'] {
  return drafts.map(draft => ({
    tableId: draft.preview.previewId,
    name: draft.workspace.physicalName.trim(),
    columns: (draft.preview.targetDraft?.columns ?? []).map(column => {
      const field = column.sourceId ? draft.workspace.fields[column.sourceId] : undefined;
      const source = draft.preview.standardization.find(item => item.id === column.sourceId);
      const chosen = field?.candidateId ? source?.candidates.find(item => item.id === field.candidateId) : undefined;
      return { columnId: column.id, name: column.name, dataType: column.type,
        candidateId: chosen ? chosen.id : null, dictionaryVersion: chosen ? chosen.version : null,
        reviewed: draft.reviewedAll === true };
    }),
  }));
}

// 같은 내용이면 같은 requestId가 되어서, 저장 도중 실패해 다시 눌러도 서버가 같은 요청으로 이어서 처리한다.
export async function buildTargetConfirmBody(drafts: ReadonlyArray<TargetDraftInput>): Promise<TargetConfirmBody> {
  const tables = targetTables(drafts);
  const bytes = new TextEncoder().encode(JSON.stringify(tables));
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
    .map(value => value.toString(16).padStart(2, '0')).join('');
  return { requestId: `c-${hash.slice(0, 40)}`, customerProvided: false, tables };
}

const messages: Record<string, string> = {
  TARGET_UNREVIEWED_COLUMNS: '검토하지 않은 컬럼이 있어요. 모든 컬럼을 검토해 주세요.',
  TARGET_UNREGISTERED_TERM: '표준용어에 연결되지 않은 컬럼이 있어요. 용어를 연결하거나 그 컬럼을 빼고 다시 확정해 주세요.',
  TARGET_ALREADY_CONFIRMED: '이미 확정한 타겟이 있어요. 확정을 취소한 뒤 다시 확정해 주세요.',
  TARGET_REQUEST_CONFLICT: '같은 요청에 다른 내용이 들어갔어요. 화면을 새로 고친 뒤 다시 시도해 주세요.',
  TARGET_STORE_NOT_CONFIGURED: '타겟 저장소가 아직 연결되지 않았어요. 설정을 확인해 주세요.',
  TARGET_STORE_FAILED: '타겟을 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.',
  INVALID_TARGET: '타겟 테이블이나 컬럼 이름, 자료형, 표준용어를 확인해 주세요.',
};

export function targetConfirmMessage(code: string | undefined, status: number | undefined, serverMessage?: string): string {
  if (code && Object.prototype.hasOwnProperty.call(messages, code)) return messages[code];
  if (status === 403) return '타겟을 확정할 권한이 없어요.';
  if (status === 404) return '진행 중인 작업을 찾지 못했어요.';
  return serverMessage ?? '타겟을 확정하지 못했어요.';
}
