// 2026-11-29(일) [하단바가 타겟 모델 설계 · AI 매핑 · 골드 적재 단계의 할 일을 보이게 해 달라는 요청]으로 실버 적재 이후 단계 상태 계산 추가
const idle = (state, caption) => ({ state, big: '—', unit: '', caption });

/**
 * 실버 테이블 적재가 끝난 건의 뒤 단계(타겟 모델 설계 → AI 매핑 → 골드 적재)를 stages 5 · 6에 채우고 지금 할 일을 돌려준다.
 * 앞 단계가 끝나기 전에는 부르지 않는다. 읽지 못한 값이 있으면 건너뛰지 않고 undefined를 돌려준다(기본 문구가 보인다).
 * input.target: none(타겟 미확정) | confirmed, input.mapping: 매핑엔진 실행 상태, input.gold: 골드 적재 상태.
 */
export function applyLaterStages(stages, input, targetRoute) {
  if (!input) return undefined;
  if (input.target === 'none') {
    return { title: '타겟 모델 설계를 진행해 주세요', description: '실버 테이블 적재가 끝났어요. 타겟 테이블을 설계해 확정해요', ctaLabel: '타겟 모델 설계 열기', targetRoute };
  }
  if (input.target !== 'confirmed' || !input.mapping) return undefined;

  const m = input.mapping;
  if (m.tone === 'next') {
    stages[5] = idle('now', 'AI 매핑을 진행해 주세요');
    return { title: 'AI 매핑을 진행해 주세요', description: '컬럼 연결을 검토하고 매핑엔진을 실행해요', ctaLabel: 'AI 매핑 열기', targetStage: 5 };
  }
  if (m.tone === 'now') {
    stages[5] = idle('now', m.text);
    return { title: 'AI 매핑을 진행해 주세요', description: m.text, ctaLabel: 'AI 매핑 열기', targetStage: 5 };
  }
  if (m.tone === 'run') {
    stages[5] = idle('run', m.text);
    return { title: 'AI 매핑 실행 중이에요', description: m.text, ctaLabel: '진행 보기', targetStage: 5 };
  }
  if (m.tone === 'err') {
    stages[5] = idle('err', m.text);
    return { title: 'AI 매핑에서 문제가 생겼어요', description: m.text, ctaLabel: 'AI 매핑 열기', targetStage: 5 };
  }

  stages[5] = idle('done', 'AI 매핑을 마쳤어요');
  const g = input.gold;
  if (!g) return undefined;
  if (g.phase === 'ready') {
    stages[6] = idle('now', '골드 적재를 시작해 주세요');
    return { title: '골드 적재를 시작해 주세요', description: '매핑엔진 결과가 준비됐어요', ctaLabel: '골드 테이블 적재 열기', targetStage: 6 };
  }
  if (g.phase === 'run') {
    stages[6] = idle('run', g.text);
    return { title: '골드 적재 실행 중이에요', description: g.text, ctaLabel: '진행 보기', targetStage: 6 };
  }
  if (g.phase === 'err') {
    stages[6] = idle('err', g.text);
    return { title: '골드 적재에서 문제가 생겼어요', description: g.text, ctaLabel: '골드 테이블 적재 열기', targetStage: 6 };
  }
  stages[6] = idle('done', g.text);
  return { title: '골드 적재를 마쳤어요', description: '결과를 확인하고 내보내기를 진행해요', ctaLabel: '골드 테이블 적재 열기', targetStage: 6 };
}

// 2026-11-29(일) [원본 파일별로 따로 매핑한 건은 파일마다 실행 기록이 따로 있어서] 파일별 상태를 한 건의 상태로 합치는 함수 추가
/** 파일별 매핑엔진 상태를 하나로 합친다. 오류 → 실행 중 → 진행 필요(일부만 끝난 경우 포함) → 모두 끝남 순으로 우선한다 */
export function mergeMapping(list) {
  if (list.length === 0) return undefined;
  const pick = (tone) => list.find((item) => item.tone === tone);
  const err = pick('err');
  if (err) return err;
  const running = pick('run');
  if (running) return running;
  if (list.every((item) => item.tone === 'done')) return list[0];
  const waiting = list.find((item) => item.tone === 'now') ?? list.find((item) => item.tone === 'next');
  return { tone: waiting.tone, text: waiting.text };
}

/** 파일별 골드 적재 상태를 하나로 합친다. 읽지 못한 파일이 있으면 undefined */
export function mergeGold(list) {
  if (list.length === 0 || list.some((item) => !item)) return undefined;
  const pick = (phase) => list.find((item) => item.phase === phase);
  const err = pick('err');
  if (err) return err;
  const running = pick('run');
  if (running) return running;
  const ready = pick('ready');
  if (ready) return ready;
  return list[0];
}
