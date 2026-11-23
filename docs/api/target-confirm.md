# 타겟 설계 확정 API 계약안 (초안)

> 기준일: 2026-11-23(월) · 상태: **제안. 구현 전, 아래 "정해야 할 것"에 답이 와야 확정**
> 기준 자료: AI 저장소 `maps-ai-pipeline`(`main` `9bb9375`)의 `target.py` · `storage.py`, 유리님 답변(2026-11-23) Q3 · Q6, `docs/db/mapping-approval-ledger.md`, 백엔드 `MappingReadinessEndpoints.cs`, 프론트 `TargetFinalReviewPage.tsx` · `TargetDesignPage.tsx`
> 2026-11-23(월) [3번 작업의 두 번째 단계로 타겟 확정 저장을 만들기 전에 계약이 필요해서] 초안 작성

## 목차
1. 개요
2. 지금 확인된 것
3. 제안
4. API
5. 저장 순서와 실패 처리
6. 정해야 할 것
7. 구현 순서

## 1. 개요
관리자가 타겟 설계를 검토하고 "전체 타겟 설계 완료"를 누르면 그 타겟을 확정으로 기록한다. 유리님 답변(Q3)에 따라 이 한 번의 동작이 **타겟 확정과 표준화 검토 완료를 함께** 처리하며, 표준화 확정을 위한 별도 DB 필드는 두지 않는다. 확정된 타겟 판본은 ADLS에 JSON으로 저장하고, 누가 언제 확정했는지는 SQL의 `Decision` 이력에 남긴다.

## 2. 지금 확인된 것
| 대상 | 내용 |
|---|---|
| AI 타겟 판본 형식 | `version`, `scope`(`customer_id`, `project_id`), `customer_provided`, `status`(`draft` → `review` → `confirmed`), `structure`, `structure_fingerprint`, `parent`, `decision_id`. 확정본은 `decision_id`(호출한 서비스의 결정 ID)와 `parent`(검토본)가 반드시 있어야 한다 |
| 구조(`structure`) | `version`과 `tables[]`. 테이블은 `table_id`, `name`, `columns[]`. 컬럼은 `column_id`, `name`, `data_type`(string, integer, decimal, date, datetime, boolean 중 하나), `term_id` 뿐이다. **KEY, NULLABLE, DESCRIPTION은 없다** |
| 불변성 | 구조를 바꾸면 새 draft가 필요하다. 판본 ID는 `[A-Za-z0-9][A-Za-z0-9_-]{0,63}` |
| 저장 경로 | `customers/{customer_id}/projects/{project_id}/target_{status}/{version}.json` |
| 지문 | 구조를 키 정렬, 공백 없는 JSON(UTF-8, 비ASCII 그대로)으로 만든 SHA-256 |
| 우리 쪽 | `ai-mapping-readiness`의 표준화 상태는 항상 `unknown`이다. 프론트의 "전체 Target 설계 완료" 버튼은 비활성(미연동)이고, 타겟 초안은 서버가 아니라 브라우저 세션에 있다 |

## 3. 제안
1. **확정 상태는 `Decision` 한 줄로 둔다.** Stage `타겟 설계`, Action `확정`, Target = 판본 ID, Note = 구조 지문. 되돌리지 않은 확정 한 줄이 "확정됨"이다. 별도 필드는 없다(유리님 Q3).
2. **표준화 상태는 확정 여부에서 읽는다.** `ai-mapping-readiness`의 `standardization`이 확정 `Decision`이 있으면 `complete`, 없으면 `incomplete`가 된다.
3. **`IMappingAuthority`**: 확정된 판본이 있으면 그 판본 ID와 지문을 `MappingBinding`의 `TargetVersion`, `TargetFingerprint`로 돌려준다.
4. **확정 권한자는 관리자만**, 조회자와 회원사는 불가.
5. **취소(확정 되돌림)는 유효한 매핑 승인이 0건일 때만 허용**한다. 승인이 하나라도 있으면 409로 막고, 먼저 승인을 되돌리게 한다. ADLS 판본은 지우지 않는다(불변). 취소 뒤 다시 확정하면 새 판본이다.
6. **미검토 컬럼은 자동 승인하지 않는다.** 확정 요청에 미검토 컬럼이 있으면 서버가 거부한다. 제외하려면 화면에서 컬럼을 빼고 다시 요청한다. 기존 "미검토 컬럼을 포함하시겠습니까?" 확인 창은 이 규칙에 맞게 바꿔야 한다.

## 4. API
모두 `/api/batches/{batchId}` 아래이며 `no-store`.

| 용도 | 요청 | 권한 |
|---|---|---|
| 확정 상태 조회 | `GET /target` | 관리자, 조회자 |
| 타겟 확정 | `POST /target/confirm` | 관리자 |
| 확정 취소 | `POST /target/revoke` | 관리자 |

### GET /target
응답 200: `{ "state": "none" | "confirmed", "revision": "...", "structureFingerprint": "...", "confirmedAt": "...", "confirmedBy": "...", "tableCount": 2, "columnCount": 14 }`. `state`가 `none`이면 나머지는 없다.

### POST /target/confirm
요청:
```json
{
  "requestId": "…(1~64자)",
  "tables": [
    { "tableId": "…", "name": "…", "columns": [
      { "columnId": "…", "name": "…", "dataType": "string", "termId": "…" } ] }
  ]
}
```
응답 200: `{ "revision": "…", "structureFingerprint": "…", "decisionId": "…" }`. 같은 `requestId`로 같은 내용을 다시 보내면 같은 응답을 돌려준다.

| 코드 | 의미 |
|---|---|
| 400 | 형식 오류(식별자, 자료형, 중복 이름, 빈 테이블, 길이) |
| 403 | 관리자가 아님 |
| 404 | 배치 없음, 종료 또는 반려됨 |
| 409 `TARGET_ALREADY_CONFIRMED` | 이미 확정됨(취소 후 다시) |
| 409 `TARGET_UNREVIEWED_COLUMNS` | 미검토 컬럼 포함 |
| 409 `TARGET_REQUEST_CONFLICT` | 같은 `requestId`에 다른 내용 |
| 503 `TARGET_STORE_NOT_CONFIGURED` | 저장소 설정 없음. 기본 상태이며 아무것도 저장하지 않는다 |

### POST /target/revoke
응답 204. 확정이 없으면 404, 유효한 매핑 승인이 있으면 409 `TARGET_HAS_APPROVALS`. `Decision`에 `되돌림` 한 줄을 추가하고 원래 확정 줄에 연결한다.

## 5. 저장 순서와 실패 처리
SQL이 기준이다. ADLS 파일만 있고 `Decision`이 없으면 확정이 아니다.

1. 서버가 결정 ID(`decisionId`)와 판본 ID를 정한다. 판본 ID는 `requestId`에서 결정적으로 만들어 재시도해도 같은 키에 저장되게 한다.
2. 구조를 검증하고 지문을 만든다.
3. ADLS에 `draft`, `review`, `confirmed` 판본을 차례로 저장한다. `confirmed`에는 1번의 `decisionId`와 `parent`를 넣는다.
4. `Decision` 한 줄을 저장한다(1번의 ID 사용).
5. 3번이 실패하면 `Decision`을 만들지 않는다. 4번이 실패하면 ADLS에 확정본만 남고 확정이 아니므로, 같은 요청을 다시 보내 이어서 끝낸다.

저장소는 인터페이스(`ITargetStore`) 뒤에 두고 기본 구현은 미연결(503)이다. 클라우드 쓰기는 별도 승인 후에만 한다.

## 6. 정해야 할 것
| # | 결정 | 제안 | 누가 |
|---|---|---|---|
| 1 | **타겟 초안의 출처.** 지금 타겟 초안은 서버가 아니라 브라우저 세션에 있고(CSV 분석 결과), 서버는 본문 형식만 검증할 수 있다. 본문을 그대로 믿어도 되는지, AI 쪽 판본(draft, review)을 거쳐야 하는지 | 확인 안 됨. 3장 제안은 본문을 형식만 검증하는 방식이다 | 유리님, 최민 |
| 2 | **필드 대응.** 웹의 `logicalName` · `physicalName` · `domain` · 표준사전 후보와 AI의 `table_id` · `column_id` · `name` · `term_id`를 어떻게 맞출지. 표준사전에 없는 컬럼은 `term_id`를 못 채운다 | 확인 안 됨, 제안 없음 | 유리님, 최민 |
| 3 | **저장 주체.** 지문 계산이 AI 코드와 바이트 단위로 같아야 한다. .NET이 같은 JSON 규칙으로 직접 쓸지, AI 코드를 호출할지 | 확인 안 됨. .NET이 쓰는 경우 AI 저장소 테스트 데이터와 지문을 대조하는 테스트가 필요하다 | 최민, 유리님 |
| 4 | **저장 위치와 설정값.** ADLS 컨테이너와 `customer_id`, `project_id`에 쓸 값 | 확인 안 됨 | 유리님, 사용자 |
| 5 | **취소 시점**(3장 5번) | 유효한 매핑 승인 0건일 때만 | 최민 |
| 6 | **KEY, NULLABLE, DESCRIPTION.** 확정 구조에 없어서 `target_model.csv`를 이 판본만으로 만들 수 없다 | 유리님 Q6, 전달 파일을 만들 때 다시 논의 | 유리님, 데이터팀, 최민 |
| 7 | **DQ 준비 상태.** 현재 `ai-mapping-readiness`의 DQ 확인은 끝에서 항상 `dq_source_revision_unverified`(unknown)를 돌려준다. 타겟 확정이 생겨도 이 값이 풀리지 않으면 매핑 승인은 계속 막힌다 | 확인 안 됨. DQ 판본 검증 근거를 누가 제공하는지 정해야 한다 | 데이터팀, 유리님, 최민 |

## 7. 구현 순서
| 단계 | 내용 | 선행 |
|---|---|---|
| 1 | 이 계약 검토, 6장 1 · 2 · 3번 답변 | 없음 |
| 2 | `ITargetStore`(미연결 기본값), `GET /target`, `POST /target/confirm`, `POST /target/revoke`, 형식 검증, `Decision` 저장, 테스트(가짜 저장소) | 1단계 |
| 3 | `ai-mapping-readiness` 표준화 상태와 `IMappingAuthority`를 확정 상태에 연결 | 2단계, 6장 7번 |
| 4 | 프론트 "전체 Target 설계 완료" 버튼 연결과 미검토 확인 창 정리 | 2단계 |
| 5 | ADLS 실제 저장 구현과 클라우드 합성 테스트 | 6장 3 · 4번, 쓰기 승인 |
