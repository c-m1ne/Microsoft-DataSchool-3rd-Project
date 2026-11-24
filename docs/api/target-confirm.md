# 타겟 설계 확정 API 계약안 (초안)

> 기준일: 2026-11-23(월) · 상태: **제안. 유리님 답변(2026-11-23)을 6장에 반영함. 남은 항목이 정해지면 확정**
> 2026-11-23(월) [유리님이 term_id, customer_id, project_id 규칙을 답해서] 6장과 필드 대응, 저장 경로를 수정
> 기준 자료: AI 저장소 `maps-ai-pipeline`(`main` `9bb9375`)의 `target.py` · `storage.py`, 유리님 답변(2026-11-23) Q3 · Q6, `docs/db/mapping-approval-ledger.md`, 백엔드 `MappingReadinessEndpoints.cs`, 프론트 `TargetFinalReviewPage.tsx` · `TargetDesignPage.tsx`
> 2026-11-23(월) [3번 작업의 두 번째 단계로 타겟 확정 저장을 만들기 전에 계약이 필요해서] 초안 작성
> 2026-11-23(월) [AI 저장소 `target.py` · `storage.py`를 다시 읽고 판본 규칙이 달라서] 5장 저장 순서와 6장 4번을 수정 (draft · review · confirmed는 판본 ID가 서로 달라야 하고 `parent`는 고정 참조)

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
| 우리 쪽 | `ai-mapping-readiness`의 표준화 상태는 항상 `unknown`이다. 프론트의 "타겟설계 완료" 버튼은 비활성(미연동)이고, 타겟 초안은 서버가 아니라 브라우저 세션에 있다 |

## 3. 제안
1. **확정 상태는 `Decision` 한 줄로 둔다.** Stage `타겟 설계`, Action `확정`, Target = 판본 ID, Note = 구조 지문. 되돌리지 않은 확정 한 줄이 "확정됨"이다. 별도 필드는 없다(유리님 Q3).
2. **표준화 상태는 확정 여부에서 읽는다.** `ai-mapping-readiness`의 `standardization`이 확정 `Decision`이 있으면 `complete`, 없으면 `incomplete`가 된다.
3. **`IMappingAuthority`**: 확정된 판본이 있으면 그 판본 ID와 지문을 `MappingBinding`의 `TargetVersion`, `TargetFingerprint`로 돌려준다.
4. **확정 권한자는 관리자만**, 조회자와 회원사는 불가.
5. **취소(확정 되돌림)는 되돌리지 않은 매핑 승인과 반려가 0건일 때만 허용**한다(2026-11-23 사용자 결정, 제안대로). 하나라도 있으면 409로 막고, 먼저 되돌리게 한다. ADLS 판본은 지우지 않는다(불변). 취소 뒤 다시 확정하면 새 판본이다.
6. **미검토 컬럼은 자동 승인하지 않는다.** 확정 요청에 미검토 컬럼이 있으면 서버가 거부한다. 제외하려면 화면에서 컬럼을 빼고 다시 요청한다. 기존 "미검토 컬럼을 포함하시겠습니까?" 확인 창은 이 규칙에 맞게 바꿔야 한다.

## 4. API
모두 `/api/batches/{batchId}` 아래이며 `no-store`.

| 용도 | 요청 | 권한 |
|---|---|---|
| 확정 상태 조회 | `GET /target` | 관리자, 조회자 |
| 타겟 확정 | `POST /target/confirm` | 관리자 |
| 확정 취소 | `POST /target/revoke` | 관리자 |

### GET /target
응답 200: `{ "state": "none" | "confirmed", "revision": "...", "structureFingerprint": "...", "confirmedAt": "...", "confirmedBy": "..." }`. `state`가 `none`이면 나머지는 없다. 테이블 수와 컬럼 수는 DB에 따로 저장하지 않아서 돌려주지 않는다.

### POST /target/confirm
요청:
```json
{
  "requestId": "…(1~64자)",
  "customerProvided": false,
  "tables": [
    { "tableId": "…", "name": "…", "columns": [
      { "columnId": "…", "name": "…", "dataType": "string",
        "candidateId": "public-term-00001", "dictionaryVersion": "maps-conversion-2026-11-11", "reviewed": true } ] }
  ]
}
```
- 컬럼은 후보 ID(`candidateId`)와 사전 판본(`dictionaryVersion`)을 보낸다. **서버가 원본 표준용어 ID(`term.Id`, 예 `term-00001`)로 바꾼다.** 판본이 다르거나 카탈로그에 없으면 400이다. 접두사를 떼기만 하고 믿지 않으며 카탈로그에서 존재를 확인한다(유리님 계약 문서).
- 소스에서 온 컬럼에 `candidateId`가 없으면(프로젝트 표준, 미등록 용어) 확정할 수 없다. 409 `TARGET_UNREGISTERED_TERM`.
- **새 컬럼(2026-11-24, 유리님 답변)**: 소스 데이터에도 표준사전에도 없고 IT 부서가 타겟 설계에서 새로 만든 컬럼은 `isNew: true`로 보낸다. 서버는 `candidateId` 없이 받고 `term_id`를 빈 문자열로 저장한다(지문에도 빈 문자열로 들어간다). `isNew`인데 `candidateId`가 있으면 400이다. 새 컬럼은 12단계에서 13단계로 넘길 때 `GENERATE_ID`에 신규로 추가된다고 유리님이 답했다(웹 쪽 처리는 아직 없음, 확인 안 됨).
- 새 컬럼이 `term_id` 빈 값을 허용하는지 AI 저장소 `target.py` 검증으로는 확인하지 못했다(확인 안 됨).
- `reviewed`가 `true`가 아닌 컬럼이 있으면 409 `TARGET_UNREVIEWED_COLUMNS`.
- `tableId`, `columnId`는 `[A-Za-z0-9][A-Za-z0-9_-]{0,63}`(AI 식별자 규칙, `CON` 같은 예약어 제외). 이름은 1~256자, 공백만은 안 되고 제어문자 불가, 한 테이블 안에서 대소문자 무시하고 중복 불가. `dataType`은 string, integer, decimal, date, datetime, boolean.
- 저장 범위(`scope`)는 서버가 정한다: `customer_id` = 배치의 회원사 ID(`Batch.CompanyId`), `project_id` = `Batch.Id`(PoC는 배치 1개를 프로젝트 1개로 봄, 유리님). 요청 본문으로 받지 않는다.
- 판본 ID는 `requestId`와 배치 ID에서 만든 `t-`로 시작하는 26자다. 이 값이 확정본(confirmed)의 판본이고 `structure.version`도 같다. 검토 전 단계의 판본은 여기에 `-d`(draft), `-r`(review)를 붙인다.
응답 200: `{ "revision": "…", "structureFingerprint": "…", "decisionId": "…" }`. 같은 `requestId`로 같은 내용을 다시 보내면 같은 응답을 돌려준다.

| 코드 | 의미 |
|---|---|
| 400 | 형식 오류(식별자, 자료형, 중복 이름, 빈 테이블, 길이) |
| 403 | 관리자가 아님 |
| 404 | 배치 없음, 종료 또는 반려됨 |
| 409 `TARGET_ALREADY_CONFIRMED` | 이미 확정됨(취소 후 다시) |
| 409 `TARGET_UNREVIEWED_COLUMNS` | 미검토 컬럼 포함 |
| 409 `TARGET_REQUEST_CONFLICT` | 같은 `requestId`에 다른 내용 |
| 503 `TARGET_STORE_NOT_CONFIGURED` | 저장소 설정이 없거나 `TargetStore:AllowWrites`가 꺼져 있음. 기본 상태이며 아무것도 저장하지 않는다 |
| 503 `TARGET_STORE_FAILED` | ADLS 저장 실패(권한, 연결, 같은 위치에 다른 내용). `Decision`을 만들지 않으며 같은 요청을 다시 보내면 이어서 저장한다 |

### POST /target/revoke
응답 204. 확정이 없으면 404, 되돌리지 않은 매핑 승인이나 반려가 있으면 409 `TARGET_HAS_APPROVALS`. `Decision`에 `되돌림` 한 줄을 추가하고 원래 확정 줄에 연결한다.

## 5. 저장 순서와 실패 처리
SQL이 기준이다. ADLS 파일만 있고 `Decision`이 없으면 확정이 아니다.

1. 서버가 결정 ID(`decisionId`)와 판본 ID를 정한다. 판본 ID는 `requestId`에서 결정적으로 만들어 재시도해도 같은 키에 저장되게 한다.
2. 구조를 검증하고 지문을 만든다.
3. ADLS에 `draft`(`{판본}-d`), `review`(`{판본}-r`), `confirmed`(`{판본}`)를 차례로 저장한다. AI 규칙상 판본 ID가 단계마다 달라야 하고(`revision must advance`), `parent`는 앞 문서의 고정 참조 `{key, version, fingerprint}`다(fingerprint는 앞 문서 전체의 SHA-256). `confirmed`에는 1번의 `decisionId`를 넣는다. 각 문서는 이미 있으면 같은 내용일 때만 건너뛰고 다르면 실패한다(조건부 생성, 덮어쓰기 없음).
4. `Decision` 한 줄을 저장한다(1번의 ID 사용).
5. 3번이 실패하면 `Decision`을 만들지 않고 503 `TARGET_STORE_FAILED`를 돌려준다. 4번이 실패하면 ADLS에 확정본만 남고 확정이 아니므로, 같은 요청을 다시 보내 이어서 끝낸다.

저장소는 인터페이스(`ITargetStore`) 뒤에 두고 기본 구현은 미연결(503)이다. 클라우드 쓰기는 별도 승인 후에만 한다.

## 6. 정해야 할 것
| # | 결정 | 제안 | 누가 |
|---|---|---|---|
| 1 | **타겟 초안의 출처.** 지금 타겟 초안은 서버가 아니라 브라우저 세션에 있고(CSV 분석 결과), 서버는 본문을 형식만 검증할 수 있다 | **정함(우리 결정)**: AI 인수인계 문서와 아키텍처 문서는 화면이 저장소에 직접 쓰지 않고 백엔드가 형식, 판본, 범위를 검증한다고 한다. 서버가 본문을 엄격하게 검증한다(식별자, 자료형, 중복, 길이, `term_id` 존재) | 확정 |
| 2 | **필드 대응.** 웹의 표준사전 후보와 AI의 `term_id` | **유리님 확인(2026-11-23)**: 후보 ID(`candidateId`)를 쓰면 안 된다. `DirectCsvNative.cs`의 원본 표준용어 ID인 `term.Id`를 `term_id`에 연결한다. 공개 표준용어 스냅샷의 ID 13,159개를 직접 확인한 결과 모두 `term-00001` 형식으로 식별자 규칙을 만족하고 중복이 없다. `table_id`, `column_id`, `name`의 대응은 확인 안 됨 | `term_id` 확정. 나머지는 구현하며 정함 |
| 3 | **저장 주체.** 지문 계산이 AI 코드와 바이트 단위로 같아야 한다 | **정함(우리 결정)**: 웹 백엔드(.NET)가 저장한다. 유리님이 보내 준 샘플 지문(`maps_target_fingerprint_samples.zip`)으로 대조 테스트를 만들었다. 샘플 3개 모두 지문이 일치한다 | 완료 |
| 4 | **저장 위치와 설정값** | **유리님 확인(2026-11-23)**: `customer_id`는 회원사 ID(GUID 그대로 사용 가능), `project_id`는 `Batch.Id`(배치 1개를 프로젝트 1개로 보는 가정. 범용화는 e2e 검증 후 유리님이 수정). ADLS 계정과 컨테이너: 사용자가 보낸 Azure 포털 화면에서 스토리지 계정 `stmapspoc01`에 컨테이너 `data`와 `$logs`가 있는 것을 확인했다. 어느 컨테이너와 접두사에 타겟 판본을 둘지, 계층 구조 네임스페이스(HNS) 사용 여부는 확인 안 됨 | `customer_id`, `project_id` 확정. 컨테이너, 접두사, HNS는 읽기 전용 점검(T0)에서 확인 |
| 5 | **취소 시점**(3장 5번) | 유효한 매핑 승인 0건일 때만 | 최민 |
| 6 | **KEY, NULLABLE, DESCRIPTION.** 확정 구조에 없어서 `target_model.csv`를 이 판본만으로 만들 수 없다 | **유리님 답변(2026-11-24)**: `target_confirmed.structure.columns`의 정식 필드는 `column_id`, `name`, `data_type`, `term_id`뿐이고 세 값은 구조에 없다. 다만 데이터팀에 전달하는 물리 Target 모델에는 세 값이 모두 필수다. 입력 방식은 AI 초안 → 웹에서 사용자 검토 · 수정 → 최종 확정이고, AI 추천값은 초깃값으로 쓸 수 있지만 PK/FK와 NULLABLE은 사용자 검토가 필요하다. 형식(문자열): KEY는 `PK`, `FK`, `PK,FK`, 빈 문자열 / NULLABLE은 `Y`, `N` / DESCRIPTION은 자유 문자열 / DATA_TYPE은 `VARCHAR(100)`, `INTEGER`처럼 길이 · 정밀도 포함. 현재 AI 구현은 `target_confirmed`와 별개로 `physical_target_rows`를 받는다. `target_confirmed` 안에 합치려면 계약 변경이 필요하다. **웹에서 어디에 저장하고 어떻게 입력받을지는 결정 안 됨** (지금 웹에는 입력 화면과 저장 필드가 없고, `physical_target_rows`의 정확한 구조는 이 레포에서 확인 안 됨) | 최민(저장 방식 결정), 유리님(`physical_target_rows` 구조 확인) |
| 6-1 | **연결 없는 컬럼(표준사전에 연결되지 않은 컬럼)의 확정 허용 여부** | **사용자 결정 변경(2026-11-24, 유리님 답변 반영): 새 컬럼은 허용한다.** 소스에도 표준사전에도 없고 IT 부서가 새로 만든 컬럼은 `isNew`로 보내 `term_id` 빈 값으로 확정한다(PR #123). 소스에서 온 컬럼이 연결되지 않은 경우는 계속 409 `TARGET_UNREGISTERED_TERM`. 12→13에서 `GENERATE_ID`에 추가하는 처리와 데이터팀의 `unmapped` 처리(`term_id` 빈 컬럼은 골드로 가지 않고 격리)와의 관계는 확인 안 됨 | 구현 완료, 충돌은 유리님 · 데이터팀 확인 |
| 7 | **DQ 준비 상태.** 현재 `ai-mapping-readiness`의 DQ 확인은 끝에서 항상 `dq_source_revision_unverified`(unknown)를 돌려준다. 타겟 확정이 생겨도 이 값이 풀리지 않으면 매핑 승인은 계속 막힌다 | 확인 안 됨. DQ 판본 검증 근거를 누가 제공하는지 정해야 한다 | 데이터팀, 유리님, 최민 |

## 7. 구현 순서
| 단계 | 내용 | 선행 |
|---|---|---|
| 1 | 이 계약 검토(6장 1 · 2 · 3 · 4번은 답변 반영됨, 5번과 ADLS 계정 · 컨테이너가 남음) | 없음 |
| 2 | `ITargetStore`(미연결 기본값), `GET /target`, `POST /target/confirm`, `POST /target/revoke`, 형식 검증, 구조 지문, `Decision` 저장, 테스트(가짜 저장소, 유리님 샘플 지문 3개). **`dotnet test backend --configuration Release`: 187개 중 187개 성공, 실패 0(2026-11-23, 사용자 로컬 실행)** | 1단계 |
| 3 | `ai-mapping-readiness` 표준화 상태와 `IMappingAuthority`를 확정 상태에 연결. **표준화 상태는 연결함**(되돌리지 않은 확정 `Decision`이 있으면 `complete`/`target_confirmed`, 없으면 `incomplete`/`target_not_confirmed`, 2026-11-23, `dotnet test` 223개 통과, 사용자 로컬 실행). **`IMappingAuthority`는 아직 막힘**: 승인이 묶일 AI 추천 결과 판본(`ResultVersion`, `ResultFingerprint`)을 우리 쪽이 받는 경로가 없었다(2026-11-24 이후 8장의 PR로 생김. 승인 연결은 DQ 연동까지 대기). 유리님 답변(2026-11-24): `ResultVersion`은 승인 대상 AI 추천 결과의 버전 식별자(타겟 버전, 매핑 승인 버전과 구분), `ResultFingerprint`는 결과 전체의 SHA-256(현재 AI 코드는 `digest(envelope)`)이다. 흐름은 웹이 AI 추천 결과 조회 API에서 두 값을 받고, 승인 요청 때 두 값을 보내고, 백엔드가 저장된 결과와 일치하는지 검증하며, 불일치면 승인을 거부하고 최신 결과를 다시 조회한다. 역할은 AI가 추천과 지문 계산, 웹이 표시 · 검토 · 승인 요청, 백엔드가 결과 버전 관리 · 승인 이력 · 지문 검증이다. AI 결과를 저장 · 조회해 두 값을 돌려주는 백엔드를 누가 만드는지, 이 레포에 그 API 계약이 있는지는 확인 안 됨 (AI 저장소에는 지문 생성 · 검증 코드가 있다고 함) | 2단계, 6장 7번 |
| 4 | 프론트 "타겟설계 완료" 버튼 연결(`AiLocalScreens`의 `FinalReviewPage`, #95)과 미검토 확인 창 정리 | 2단계 |
| 5 | ADLS 실제 저장 구현(`AdlsTargetStore`, 코드와 단위 테스트까지. 클라우드 실행은 안 함)과 클라우드 합성 테스트 | 6장 3 · 4번, 쓰기 승인 |

설정값: `Storage:AccountName`(업로드와 같은 계정), `TargetStore:Container`, `TargetStore:Prefix`, `TargetStore:AllowWrites`(기본 false). 컨테이너와 접두사는 기본값이 없고(코드에 박지 않는다), 셋 중 하나라도 없으면 미연결(503)이다. `AllowWrites`를 켜야 실제로 쓴다. 2026-11-23 결정: 컨테이너는 기존 `data`, 접두사는 업로드 원본 영역 `_landing`과 겹치지 않는 별도 이름 `_targets`로 한다(이름은 임의로 정한 값이며 바꿀 수 있다). 이 값은 App Service 설정이라 사람이 넣는다.

## 8. AI 결과 판본(`ResultVersion` · `ResultFingerprint`) 연결 (2026-11-24)
> 아래 내용은 유리님 PR 설명에서 옮긴 것이다. 직접 실행해 확인한 것은 개발 DB에 표가 있다는 것뿐이다.
2026-11-24(화) [유리님이 두 값을 돌려주는 API를 구현해서] 현황과 대기 결정을 기록

| PR | 내용 |
|---|---|
| #124 | 표 `MappingResultRecords`(마이그레이션 `20261124120000_AddMappingResultRecords`), `POST /api/batches/{batchId}/mapping/results`(관리자, 결과 등록), `GET /api/batches/{batchId}/mapping`(관리자 · 조회자). 응답에 `resultVersion`(`result-001`…, 배치별 불변 순번), `resultFingerprint`(Python `digest(envelope)`와 같은 SHA-256), `targetVersion`, `targetFingerprint`(확정 Target 문서 전체), `structureFingerprint`(구조만). 확정 Target과 지문이 다르면 409 |
| #132 | 결과를 읽는 위치를 설정으로 고른다. `MappingResultStore:Backend`(비움 또는 `adls` 기본, `onelake`), OneLake는 `MappingResultStore:OneLake:WorkspaceId`, `LakehouseId`가 필요하다. 설정이 없으면 503 `MAPPING_RESULT_STORE_NOT_CONFIGURED` |
| #134 | 웹의 AI 추천(`bronze-sources/analysis`, `source-csv/mapping-suggestions`) 처리 안에서 결과를 저장하고 등록한다(`ai/web-results/`). 응답에 `registration.state`(`registered`·`skipped`·`rejected`·`failed`)와 위 필드가 붙는다. 저장 쓰기는 기본 꺼짐이라 병합 직후에는 `skipped` |

- 개발 DB에 `MappingResultRecords` 표가 있고 행은 0건이다(사용자 화면 확인, 2026-11-24 14:16). `__EFMigrationsHistory`에 행이 들어갔는지는 확인 안 됨.
- DB 표 생성과 App Service 설정은 유리님이 하는 것으로 가정한다(2026-11-24 사용자). 유리님 확인 답변은 받지 못했다(확인 안 됨).
- 확인 안 됨(PR 설명 기준): OneLake 실제 읽기와 쓰기, 실제 화면 초안과 확정 Target의 대조 일치, Fabric의 `batch_id` 표기 일치, 분석 미리보기의 서버 메모리 30분 · 단일 인스턴스 제약.
- 프론트 `ApiDataProvider`는 `GET /mapping`을 쓰지 않아 응답 형태 변경의 영향이 없다(코드 검색으로 확인).
- **`IMappingAuthority`는 계속 막는다(사용자 결정, 2026-11-24 14:22).** 세 PR 모두 승인 권한을 열지 않는다. DQ · Silver 판본 검증을 연동한 뒤에 최신 `MappingResultRecords`를 `MappingBinding`으로 돌려주고, 타겟이 그 뒤 바뀌었는지 다시 검증하는 구현을 붙인다. DQ 연동 책임자와 시기는 6장 7번에서 정한다.
