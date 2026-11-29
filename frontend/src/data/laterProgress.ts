// 2026-11-29(일) [하단바가 타겟 모델 설계 · AI 매핑 · 골드 적재 단계의 할 일을 보이게 해 달라는 요청]으로 실버 적재 이후 단계의 서버 상태를 읽는 함수 추가
import type { LaterInput } from './laterStages.mjs';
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
export async function readLaterInput(call: ApiCall, batchId: string, role: string): Promise<LaterInput | undefined> {
  const target = await call<{ state: string; revision?: string }>(`/api/batches/${encodeURIComponent(batchId)}/target`, { cache: 'no-store' }).catch(() => null);
  if (!target) return undefined;
  if (target.state !== 'confirmed' || !target.revision) return { target: 'none' };
  if (role !== 'admin') return { target: 'confirmed' };

  const api = createMappingExecutionApi(call);
  let release: MappingExecutionRelease | undefined;
  try {
    release = await api.current(batchId, target.revision);
  } catch {
    return { target: 'confirmed' };
  }
  const mapping = mappingInput(release);
  if (!release || mapping.tone !== 'done') return { target: 'confirmed', mapping };

  try {
    const load = await api.goldLoad.current(batchId, release.releaseId);
    if (!load || load.status === null) return { target: 'confirmed', mapping, gold: isCandidateReady(release) ? { phase: 'ready', text: '' } : undefined };
    const view = goldLoadDisplay(load.status, load.fabricStatus);
    return { target: 'confirmed', mapping, gold: { phase: view.failed ? 'err' : view.polling ? 'run' : 'done', text: view.text } };
  } catch {
    return { target: 'confirmed', mapping };
  }
}
