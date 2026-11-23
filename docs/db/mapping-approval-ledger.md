# 매핑 승인 장부와 산출물 전달 설계 (초안)

> 기준일: 2026-11-22(일) · 상태: **장부, 개별 · 일괄 승인, 되돌림 구현됨(테스트 통과), 나머지는 미구현**
> 기준 자료: AI 팀 인수인계 문서(2026-11-20, `maps-ai-pipeline` `main` `9bb9375`), `MAPS_Source_Target_Mapping_v1.2.xlsx`, `docs/db/schema.md` v0.3, `docs/api/ai-mapping.md`, 백엔드 `DecisionEndpoints.cs` · `MappingReadinessEndpoints.cs`
> 2026-11-22(일) [3번 작업(타겟 설계 · AI 매핑 산출물 적재 연동) 시작]으로 설계 초안 작성
> 2026-11-22(일) [A안과 SQL DB로 구현을 시작해서] 구현 결과와 바뀐 결정을 반영해 수정
> 2026-11-23(월) [유리님과 데이터팀 답변이 와서] 확정된 결정(8장)을 반영해 수정

## 목차
1. 개요
2. 워크플로와 저장 위치
3. 현재 상태
4. 장부 설계안
5. 지켜야 할 제약
6. 진행 경과
7. 중단된 작업
8. 정해야 할 것
9. 향후 계획

## 1. 개요
AI가 만든 타겟 설계와 매핑 추천을, 사람이 승인한 결과로 기록하고 데이터팀이 받을 수 있게 전달하는 연동(뒷단 연결)을 정리한다. 이 작업은 데이터를 옮기지 않는다. **무엇을 어떻게 옮길지 승인한 기록을 남기고 전달**하는 데까지가 범위이며, 실제 변환과 Gold 적재는 데이터팀 영역이다.

| 항목 | 내용 |
|---|---|
| 우리 소유 | 승인 · 반려 · 철회 기록(SQL 장부), 타겟 확정 상태, 전달 트리거 |
| AI 팀 소유 | 추천 생성, 타겟 판본 JSON, Stage 12 패키지 생성 코드 |
| 데이터팀 소유 | Stage 13 수신, 변환, Gold 적재 |
| 현재 상태 | 장부 표, 승인 · 반려 · 일괄 승인 · 되돌림 API 구현(기본 설정은 계속 409). 타겟 확정 저장, 패키지 준비는 미구현. 클라우드 실환경 검증 0건 (AI 문서 기준, 직접 확인 안 됨) |

## 2. 워크플로와 저장 위치

```
타겟 설계(AI 초안 → 관리자 확정)       ADLS 판본 JSON (draft → review → confirmed)
   ↓
AI 매핑 추천 → 관리자 승인/반려/철회    SQL 승인 장부 (우리 소유)
   ↓
Stage 12 패키지 준비                    OneLake META Files, ai/handoff/... (준비만, 게시 안 함)
   ↓
데이터팀 Stage 13 수신 → Gold          데이터팀 영역
```

상태는 다섯 개로 나눠서 다룬다.

| 상태 | 의미 | 실행 권한 |
|---|---|---|
| 추천 | AI가 만든 후보 | 없음 |
| 승인 | 관리자가 장부에 남긴 결정 | 없음 |
| 준비 패키지 | 승인 결과를 묶은 `prepared_not_published` | 없음 |
| 게시 | 데이터팀이 읽을 수 있는 위치에 둠 | 별도 합의 필요 |
| 실행 | Stage 13 · 14 | 데이터팀 승인 필요 |

CSV 안의 `APPROVED`, `Y` 값은 실행 권한이 아니다.

## 3. 현재 상태

| 대상 | 확인한 내용 |
|---|---|
| 매핑 승인 API 3개 | `mapping/{targetId}/decision`과 `decisions/{id}/undo`는 `IMappingAuthority` 검사를 통과하면 장부에 저장한다. 기본 구현(`NotConfiguredMappingAuthority`)은 항상 막아서 지금도 `AI_MAPPING_AUTHORITY_REQUIRED`(409)이다. `mapping/approve-sure`는 권한 검사를 통과하면 `IMappingCandidateSource`가 준 후보를 한 번에 저장한다. 기본 구현은 항상 막아서 지금도 409이고, 권한만 열고 후보가 없으면 503(`AI_MAPPING_NOT_CONNECTED`)이다. |
| 409 메시지의 전제 | 현재 배치의 표준화 확정, 타겟 전체 확정, DQ 판본을 검증한 뒤 변경할 수 있다고 적혀 있다. |
| 준비 상태 조회 | `MappingReadinessEndpoints`는 DQ만 계산한다. 표준화는 항상 `unknown`(`standardization_evidence_unavailable`)이라 현재 구현으로는 매핑 변경 전제가 완성되지 않는다. |
| `Decision` 표 | `Stage`, `Action`, `Target`(문자열), `Actor`, `Note`, `RevertedByDecisionId`. 구조화된 매핑 정보를 담을 컬럼이 없다. |
| DB | 연결 문자열이 없으면 InMemory, 있으면 SQL Server. **Azure SQL Database로 결정**(2026-11-22, 최민). |
| API 계약 | `docs/api/ai-mapping.md`가 결정 저장 규칙을 이미 정의한다. 승인은 `resultVersion` · `candidateId` 검증, 버전이 바뀌면 409, `requestId` 중복 방지, 쓰기는 admin만, 되돌림은 이력 보존. |
| 기존 설계 결정 | `schema.md` v0.3(2026-11-05): 매핑 결정은 별도 표 없이 `Decision` 한 표에 저장, `MappingDecision` 표는 만들지 않았다. |

## 4. 장부 설계안

### 4.1 문제
AI 쪽 승인 스냅샷의 결정 하나는 다음 정보를 갖는다: `decision_id`, 원본(`system_id`, `table_id`, `column_id`), 타겟(`target_table_id`, `target_column_id`), `status`, `selection_kind`(추천 그대로 또는 검토자 수정), `override_reason`, `mapping_type`, `process_type`, `transformation_rule`, `code_mapping_rule`, 그리고 결과 지문과 타겟 지문. 현재 `Decision` 표의 `Target` 문자열과 `Note`에는 이 구조를 담을 수 없다.

### 4.2 선택지
| 안 | 내용 | 장점 | 단점 |
|---|---|---|---|
| A | `Decision`은 이력(누가 언제 무엇을)으로 그대로 두고, 구조화된 내용은 1:1 부속 표에 저장 | v0.3의 "이력은 한 표" 원칙 유지, 되돌림 방식 재사용 | 표가 하나 늘어남 |
| B | 매핑 결정 전용 표를 새로 만들고 `Decision`과 분리 | 구조가 단순 | v0.3 결정을 뒤집는다 |
| C | `Decision.Note`에 JSON 저장 | 표 추가 없음 | 조회 · 무결성 · 인덱스 불가, 비권장 |

**A안으로 구현했다. 유리님 확인(2026-11-23): 별도 `MappingApproval` 표를 추가해도 된다.** `Decision`은 이력, `MappingApproval`은 현재 승인된 원본-타겟 관계를 담는다. `docs/api/ai-mapping.md`의 "새 저장 테이블을 임의로 전제하지 않는다"와 `schema.md` v0.3(표 목록)에 이 표를 반영한다.

### 4.3 A안 부속 표 초안 (`MappingApproval`, 이름은 가칭)
| 컬럼 | 설명 |
|---|---|
| `Id` | GUID PK |
| `DecisionId` | `Decision.Id` FK. 승인 · 반려 · 되돌림 이력과 연결 |
| `BatchId` | FK |
| `SourceSystemId` · `SourceTableId` · `SourceColumnId` | 원본 식별. 이름만으로 연결하지 않는다 |
| `TargetTableId` · `TargetColumnId` | 반려와 제외(EXCLUDE)는 NULL |
| `SelectionKind` · `OverrideReason` | 추천 그대로 / 검토자 수정, 수정이면 사유 필수 |
| `MappingType` · `ProcessType` · `TransformationRule` · `CodeMappingRule` | 매핑 방식 |
| `ResultVersion` · `ResultFingerprint` | 승인한 추천 결과 판본 (NOT NULL. 지문은 요청이 아니라 서버(`IMappingAuthority`)가 정한 값을 저장) |
| `TargetVersion` · `TargetFingerprint` | 승인 당시 확정 타겟 판본 |
| `RequestId` | 중복 요청 방지. `BatchId + RequestedBy + RequestId` 고유 인덱스 |
| `RequestedBy` | 요청한 관리자 |
| `BulkDecisionId` | 일괄 승인으로 저장된 행이면 일괄 승인 `Decision`의 ID, 개별 승인이면 NULL |

- 수정 없이 추가만 한다. 철회는 새 `Decision` 행(`되돌림`)을 만들고 원래 행의 `RevertedByDecisionId`로 연결한다(기존 방식).
- 승인 스냅샷(`approval_id`, `version`, `review_snapshot_id`)은 장부의 유효 승인 행을 한 시점에 묶은 것이다. 별도 스냅샷 표는 4단계(패키지 준비)에서 설계한다.

### 4.4 쓰기 규칙 (기존 API 계약 준수)
- admin만 쓰기, viewer는 조회만.
- 결과 판본이나 타겟 판본이 현재와 다르면 409, 덮어쓰지 않는다.
- 일괄 승인은 `Decision` 행 하나(`일괄 승인`)와 대상별 `승인` 행을 한 번의 저장으로 만든다. 일괄 행을 되돌리면 아직 유효한 대상별 행도 함께 되돌린다. 후보 중 하나라도 잘못되면 전체를 저장하지 않는다. 이미 결정한 컬럼은 건너뛴다. 입력으로 받은 ID 목록이나 점수는 쓰지 않고, 후보는 `IMappingCandidateSource`(AI 결과)에서만 받는다.
- 일괄 승인에는 requestId가 없다. 같은 요청을 다시 보내면 이미 결정한 컬럼이 건너뛰어져 0건이 된다.
- 계약(`BulkReply`)은 `decisionId`를 필수로 두지만, 승인할 대상이 0건이면 기록을 만들지 않아 `decisionId`가 null이다. **유리님 확인(2026-11-23): 0건이면 승인 이력 0건, 응답은 승인 0건, 빈 기록을 만들지 않고 요청 ID도 필요 없다.** 입력으로 받은 ID 목록이나 점수를 믿지 않는다. 일괄 결정도 되돌릴 수 있어야 한다(CLAUDE.md).
- 이미 게시된 패키지에 들어간 승인을 철회하면 자동 복구하지 않고 409와 후속 절차를 안내한다.

## 5. 지켜야 할 제약
AI 팀 인수인계 문서와 저장소 문서에서 추린 것이다.

| 구분 | 내용 |
|---|---|
| 클라우드 쓰기 | 별도 승인 없이 하지 않는다. `persist=True`나 `--allow-cloud-writes`만으로 승인된 것이 아니다. 테스트는 합성 데이터와 고유 접두사, 실제 경로는 읽기 전용 점검(T0)으로 확인한다. |
| 상태 구분 | 추천 · 승인 · 준비 · 게시 · 실행을 섞지 않는다. 해시와 ETag는 무결성이지 권한 증명이 아니다. |
| 타겟 | 고객 제공 타겟과 AI 초안을 구분하고 원본을 보존한다. 구조가 바뀌면 새 판본, 기존 승인과 패키지는 무효화 여부를 검사한다. 화면의 임시 저장 목록을 전체 승인으로 해석하지 않는다. |
| 저장 | 같은 키에 다른 내용을 덮어쓰지 않는다. JSON은 4 MiB 이하. `ai/prepared`와 `ai/handoff`를 같은 계약으로 취급하지 않는다. 규칙 `VERSION`(정수)과 승인 버전(문자열)을 분리한다. 여러 저장소를 원자적으로 묶는다고 가정하지 않는다. |
| 데이터팀 영역 | 데이터팀 실행 위치, 공유 노트북, 공유 Delta 테이블에 쓰지 않는다. `publish_execution()`은 막아 둔다. 최신 배치를 자동 선택하지 않는다. |
| 표현 | 준비 패키지를 확정 계약서라고 부르지 않는다. 확인하지 않은 것은 완료로 쓰지 않는다. |

## 6. 진행 경과
| 항목 | 내용 |
|---|---|
| 자료 분석 | AI 인수인계 문서, 매핑 엑셀 v1.2, AI 저장소(클론 후 읽음), 우리 백엔드 확인 |
| 테스트 | AI 저장소의 `test_stage13_handoff`, `test_storage`, `test_stage13_receiver` 51개 통과(로컬, 직접 실행) |
| 엑셀 확인 | 123행. 이행 대상 74, 제외 49. 이행 대상 중 11건(EXPLODE 7, CUSTOMER_MATCH 3, GENERATE_ID 1)은 AI 코드가 지원하지 않는 처리 방식 |
| 구현 | `MappingApproval` 엔터티, 마이그레이션 `AddMappingApproval`, `MappingLedger` 서비스(승인, 반려, 되돌림, 같은 요청 재전송 처리, 판본 불일치 409, 이미 결정한 컬럼 409), `IMappingAuthority`, decision와 undo API 연결 |
| 일괄 승인 | `BulkApproveAsync`, `IMappingCandidateSource`(기본 구현은 미연결), 일괄 되돌림, 마이그레이션에 `BulkDecisionId` 추가 |
| 테스트 | 새 테스트 28개와 기존 테스트를 합쳐 145개 통과(InMemory 기준, 직접 실행). 실제 SQL Server에 마이그레이션을 적용해 보는 것은 확인 안 됨 |
| 바뀐 결정 | 판본 열은 NULL 허용이 아니라 NOT NULL |

## 7. 중단된 작업
| 항목 | 마지막 진행 지점 | 중단 이유 | 재개 조건 |
|---|---|---|---|
| 실제 `IMappingAuthority` 구현 | 인터페이스와 항상 막는 기본 구현까지 | 다른 작업 대기 (타겟 확정 API가 먼저. 표준화 확정은 타겟 확정과 한 번에 처리하기로 정해짐) | 타겟 확정 API와 확정 상태 읽는 위치 |
| 일괄 승인의 후보 계산 | `IMappingCandidateSource` 인터페이스와 미연결 기본 구현까지 | 외부 의존 (AI 결과 연결, 확실한 항목 판정 정책은 별도 합의 사항) | AI 매핑 결과 연동, 판정 정책 합의 |
| 마이그레이션 SQL Server 적용 | 마이그레이션 파일 생성까지 | 외부 의존 (개발 DB 연결) | 개발 DB 연결 문자열 |
| 타겟 확정 저장(ADLS) | 미착수 | 결정 안 됨 (확정 주체와 철회 범위) | 8장 3번 결정 |
| 클라우드 합성 테스트(T0–T5) | 미착수 | 외부 의존 (쓰기 승인, 비용, 접두사) | 승인 확보. 브론즈 메타 Fabric 파이프라인이 실패 중이라 영향 가능 (AI 문서 기준) |

## 8. 정해야 할 것
| # | 결정 | 제안 | 누가 |
|---|---|---|---|
| 1 | 장부 저장 구조 (4.2) | A안으로 구현함, 유리님 확인 필요 | 최민 |
| 2 | **표준화 확정 근거의 출처.** 현재 `unknown`이라 매핑 변경 전제가 영원히 충족되지 않는다 | **유리님 확인(2026-11-23)**: 관리자가 "타겟 설계 완료"를 누르면 타겟 확정과 표준화 검토 완료를 한 번에 처리한다. 별도 DB 필드는 두지 않는다. 확정 상태를 어디서 읽을지는 타겟 확정 API 계약에서 정한다 | 확정 (읽는 위치는 계약에서) |
| 3 | 타겟 확정 주체와 철회 허용 범위 | 관리자만, 패키지 게시 전까지 | 최민 |
| 4 | 운영 DB 종류 | 결정됨: Azure SQL Database | 최민 |
| 5 | **제외(EXCLUDE) 컬럼 표현.** 엑셀은 49건이 타겟 없는 제외 | **유리님 확인(2026-11-23)**: 결과 엑셀에 제외 행이 반드시 보여야 한다(EXCLUDE/NONE, 적용 여부 N 보존). 승인 건수에는 넣지 않는다. AI 코드가 이 행을 그대로 받는지는 확인 안 됨 | 확정 (받는지는 3단계에서 확인) |
| 5-1 | 이행 대상 중 지원하지 않는 처리 방식 11건(EXPLODE 7, CUSTOMER_MATCH 3, GENERATE_ID 1) | **유리님 확인(2026-11-23)**: `MAPPING_TYPE` · `PROCESS_TYPE`은 엑셀 값 그대로 두고, 현재 거부되는 11건은 처리 대상으로 본다. 우리는 값을 바꾸지 않고 통과시킨다 | 확정 |
| 6 | 물리 타겟의 KEY · NULLABLE · DESCRIPTION 출처 | **유리님 답변(2026-11-23)**: AI가 만들지 않으며 미정이다. 안 A는 데이터팀이 프로파일링과 PK/FK 검증으로 채움, 안 B는 IT 담당자가 AI 타겟 설계 화면에서 확인. 구현 단계에서 다시 논의 | 유리님, 데이터팀, 최민 |
| 7 | 코드 매핑 규칙 전달 (엑셀은 `CODE_MAPPING_RULE` 0건, LOOKUP 24건) | **데이터팀 답변(2026-11-23)**: `target_model.csv`와 같은 형식, 같은 저장소(OneLake)로 저장하고, 웹에서 [매핑 실행] 전에 저장되어 있어야 한다. 파일 이름, 열, 내용을 누가 정하는지는 받지 못했다(확인 안 됨). 우리 저장소에서 [매핑 실행]에 해당하는 API나 화면은 찾지 못했다(확인 안 됨) | 데이터팀 |
| 7-1 | 타겟 전달 방식 | **데이터팀 답변(2026-11-23)**: `target_model.csv`를 Stage 13이 OneLake에서 직접 읽는 방식이 맞다 | 확정 |
| 8 | 클라우드 테스트 승인 (접두사, 권한, 비용) | 5단계 직전에 요청 | 최민, 승인권자 |

## 9. 향후 계획
| 단계 | 내용 | 선행 |
|---|---|---|
| 1 | 이 설계 검토, 8장 3번 결정 | 없음 |
| 2 | 완료: 장부 표, 마이그레이션, decision · undo API, xUnit 테스트. 일괄 승인도 완료(0건 처리 확정). 남음: 실제 `IMappingAuthority`(타겟 확정 API와 함께), 실제 `IMappingCandidateSource` | 3단계 |
| 3 | 타겟 확정 시 ADLS 판본 JSON 저장 연동(인터페이스 뒤, 설정 없으면 빈 구현) | 8장 3번 |
| 4 | 장부에서 승인 스냅샷을 만들어 Stage 12 패키지 준비(게시 안 함) | 2단계, 8장 5 · 6 · 7번 |
| 5 | 클라우드 합성 테스트 | 8장 8번 |
| 6 | 데이터팀 Stage 13 수신 확인 | 4 · 5단계 |
