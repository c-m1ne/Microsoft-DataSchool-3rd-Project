// 2026-11-29(일) [타겟 모델 설계처럼 7단계에 없는 화면으로 가는 안내가 필요해서] 눌렀을 때 갈 경로(route) 추가
// 2026-11-29(일) [하단바의 "단계 카드를 눌러 이어서 진행해요" 안내를 빼 달라는 요청]으로 건 없이 고른 연동 회원사의 두 번째 줄 문구 삭제
// 2026-11-28(토) [하단바의 회원사 선택 안내에서 두 번째 줄 문구를 빼 달라는 요청]으로 회원사를 고르기 전 안내의 설명 문구 삭제
// 2026-11-28(토) [어느 화면에서든 지금 실행 중인 작업을 하단바에서 보게 해 달라는 요청]으로 하단바 상태 계산 추가
const PREP_FROM = 2;
const PREP_TO = 4;

/** 7단계 번호의 화면 이름. 프로파일링 · 프로파일링 리뷰 · 실버 테이블 적재는 데이터 준비 하나로 부른다 */
export function stageLabel(index, titles) {
  return index >= PREP_FROM && index <= PREP_TO ? '데이터 준비' : titles[index];
}

/**
 * 선택한 회원사 건의 진행 상태를 하단바 한 줄(kind · title · sub · target)로 줄인다.
 * linked는 시스템 연동 회원사처럼 건(batch) 없이 고른 경우. target은 눌렀을 때 갈 7단계 번호(없으면 null), pick은 회원사 선택 팝업을 여는 상태.
 */
export function processBarState({ company, snapshot, linked }, titles) {
  if (!company) {
    return { kind: 'idle', title: '처리할 회원사를 선택해 주세요', sub: '', target: null, route: null, pick: true };
  }
  if (!snapshot && linked) {
    return { kind: 'todo', title: `${company} 건을 처리하고 있어요`, sub: '', target: null, route: null, pick: false };
  }
  if (!snapshot) {
    return { kind: 'wait', title: `${company} 건의 진행 상태를 확인하고 있어요`, sub: '', target: null, route: null, pick: false };
  }
  const stages = snapshot.stages ?? [];
  const err = stages.findIndex((s) => s.state === 'err');
  if (snapshot.halted || err >= 0) {
    const sub = snapshot.halted?.description ?? (err >= 0 && stages[err].caption ? stages[err].caption : '내용을 확인해 주세요.');
    return { kind: 'err', title: snapshot.halted?.title ?? `${stageLabel(err, titles)} 중 문제가 생겼어요`, sub, target: err >= 0 ? err : null, route: null, pick: false };
  }
  const run = stages.findIndex((s) => s.state === 'run');
  if (run >= 0) {
    return { kind: 'run', title: `${stageLabel(run, titles)} 실행 중이에요`, sub: stages[run].caption || '', target: run, route: null, pick: false };
  }
  if (snapshot.allDone) {
    return { kind: 'done', title: '마이그레이션을 모두 마쳤어요', sub: snapshot.allDone.summary ?? '', target: null, route: null, pick: false };
  }
  const todo = snapshot.todo;
  if (todo?.title) {
    return { kind: 'todo', title: todo.title, sub: todo.description ?? '', target: typeof todo.targetStage === 'number' ? todo.targetStage : null, route: todo.targetRoute ?? null, pick: false };
  }
  return { kind: 'todo', title: `${company} 건을 처리하고 있어요`, sub: '', target: null, route: null, pick: false };
}
