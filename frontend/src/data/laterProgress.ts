// 2026-11-29(일) [하단바가 타겟 모델 설계 · AI 매핑 · 골드 적재 단계의 할 일을 보이게 해 달라는 요청]으로 실버 적재 이후 단계의 서버 상태를 읽는 함수 추가
import { mergeGold, mergeMapping, type LaterInput } from './laterStages.mjs';
import { createMappingExecutionApi, executionDisplay, executionTone, goldLoadDisplay, isCandidateReady, type MappingExecutionRelease } from './mappingExecution';

type ApiCall = <T>(path: string, init?: RequestInit) => Promise<T>;

function mappingInput(release?: MappingExecutionRelease): NonNullable<LaterInput['mapping']> {
  return { tone: executionTone(release), text: release ? executionDisplay(release).text : '' };
}

/**
 * 실버 적재가 끝난 건의 타겟 확정 · 매핑엔진 실행 · 골드 적재 상태를 읽는다.
 * 타겟 확정은 조회자도 읽지만 실행 · 골드 상태는 관리자 전용이라 조회자는 확정 여부까지만 읽는다.
 * 읽지 못한 값은 비워 둔다.
 */
export async function readLaterInput(call: ApiCall, batchId: string, role: string, companyId?: string,
  sharedApi?: ReturnType<typeof createMappingExecutionApi>): Promise<LaterInput | undefined> {
  const target = await call<{ state: string; revision?: string }>(`/api/batches/${encodeURIComponent(batchId)}/target`, { cache: 'no-store' }).catch(() => null);
  if (!target) return undefined;
  if (target.state !== 'confirmed' || !target.revision) return { target: 'none' };
  if (role !== 'admin') return { target: 'confirmed' };
  const revision = target.revision;

  const api = sharedApi ?? createMappingExecutionApi(call);
  // 원본 파일별로 따로 매핑한 타겟은 파일마다 실행 기록이 따로 있어서 파일 목록을 먼저 확인한다
  const fileIds = await independentFiles(call, batchId, revision, companyId);
  const scopes: Array<string | undefined> = fileIds.length === 2 ? fileIds : [undefined];

  const releases: Array<MappingExecutionRelease | undefined> = [];
  try {
    for (const fileId of scopes) releases.push(await api.currentForDisplay(batchId, revision, fileId));
  } catch {
    return { target: 'confirmed' };
  }
  const mapping = mergeMapping(releases.map(mappingInput));
  if (!mapping || mapping.tone !== 'done') return { target: 'confirmed', mapping };

  try {
    const golds = await Promise.all(releases.map(async (release): Promise<LaterInput['gold']> => {
      if (!release) return undefined;
      const load = await api.goldLoad.current(batchId, release.releaseId);
      if (!load || load.status === null) return isCandidateReady(release) ? { phase: 'ready', text: '' } : undefined;
      const view = goldLoadDisplay(load.status, load.fabricStatus);
      return { phase: view.failed ? 'err' : view.polling ? 'run' : 'done', text: view.text };
    }));
    return { target: 'confirmed', mapping, gold: mergeGold(golds) };
  } catch {
    return { target: 'confirmed', mapping };
  }
}

async function independentFiles(call: ApiCall, batchId: string, revision: string, companyId?: string): Promise<string[]> {
  if (!companyId) return [];
  const inventory = await call<{ tables: Array<{ batchId: string; revision: string; mappingMode?: string; sourceScope: string; sourceFiles: Array<{ fileId: string }> }> }>(
    `/api/companies/${encodeURIComponent(companyId)}/target-tables`).catch(() => undefined);
  const row = inventory?.tables.find(item => item.batchId === batchId && item.revision === revision &&
    item.mappingMode === 'independent' && item.sourceScope === 'table' && item.sourceFiles.length === 2);
  return row?.sourceFiles.map(file => file.fileId) ?? [];
}
