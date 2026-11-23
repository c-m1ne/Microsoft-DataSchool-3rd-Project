# AI 매핑 API 연계

## 1 개요

SCR-009의 공공표준, 프로젝트표준 선택과 신규생성, 신뢰도 두 종류, 매핑 도우미의 고객 정의 입력을 연결하는 계약 초안이다. 실제 AI 호출과 서버 구현은 포함하지 않는다. 기존 메인 화면과 확실한 n개 승인 버튼을 유지한다. 별도 검토 탭이나 신규 등록 팝업을 필수로 추가하지 않는다.

기계 판독 명세는 [ai-mapping.openapi.yaml](ai-mapping.openapi.yaml)이다. 기존 [전체 API 명세](openapi.yaml)의 AI 경로를 구체화한 제안이며 전체 명세를 덮어쓰지 않는다. 두 명세를 한 서버의 완성된 구현으로 해석하지 않는다. 승인 후 전체 명세에 통합할 때 중복 경로를 제거한다.

### 1.1 화면과 호출

| 화면 동작 | API | 처리 |
|---|---|---|
| 공공표준 선택 | GET /api/batches/{batchId}/mapping?basis=public&sourceColumnId=… | 검증된 공공표준 카탈로그 범위에서 조회 |
| 프로젝트표준 선택 | GET /api/batches/{batchId}/mapping?basis=project&sourceColumnId=… | 해당 프로젝트에서 승인된 표준 범위만 조회 |
| 근거 열기 | GET /api/batches/{batchId}/mapping/{targetId}/evidence | candidateId와 resultVersion을 함께 전달 |
| 신규생성 | POST /api/batches/{batchId}/mapping/helper/ask | action=generate로 도우미를 열고 새 항목 생성 요청 |
| 고객 정의 보완 후 재생성 | 같은 helper/ask | action=refine, businessDefinition, previousProposalId 전달 |
| 일반 질문 | 같은 helper/ask | action=ask, 컬럼 또는 Target 문맥 전달 |
| 승인 또는 반려 | POST /api/batches/{batchId}/mapping/{targetId}/decision | 선택한 결과 버전과 후보를 검증한 뒤 결정 |
| 확실한 n개 승인 | POST /api/batches/{batchId}/mapping/approve-sure | 서버가 최신 버전에서 적격 대상만 계산 |
| 되돌림 | POST /api/batches/{batchId}/decisions/{decisionId}/undo | 기존 결정 보존, 새 되돌림 기록 생성 |

표의 …는 설명용 쿼리값이며 실행 예시는 YAML에 있다. 모든 ID는 서버가 발급한 현재 배치의 식별자를 사용한다. sourceColumnId는 배치, 원천 시스템, 원천 테이블, 컬럼을 구분하는 서버 식별자다. 이름만 같은 컬럼을 동일한 항목으로 취급하지 않는다. ID 매핑 방식은 메타데이터 연계 시 확정한다.

### 1.2 입력과 버전

프론트는 원본 행 전체가 아니라 batchId, sourceColumnId, targetId, 선택 기준, 고객 정의, 대화 ID, 현재 결과 버전을 전달한다. 백엔드 또는 AI 어댑터가 해당 배치의 컬럼명, 자료형, 설명, 허용된 프로파일링 요약, 카탈로그와 Target 버전을 확보한다. 메타데이터의 실제 조회 위치와 어댑터는 아직 확정하지 않는다. 경로를 임의로 전제하지 않는다. (2026-11-23(월) [유리님이 별도 표를 허용해서] 승인 내용은 `MappingApproval` 표에 저장한다. 일괄 승인 대상이 0건이면 승인 0건으로 응답하고 `decisionId`는 null이며 빈 기록을 만들지 않는다. 자세한 내용은 `docs/db/mapping-approval-ledger.md`.)

메타데이터가 없으면 422, AI 서비스가 연결되지 않았으면 503을 반환한다. 성공처럼 보이는 가짜 추천이나 시간 기반 진행률을 반환하지 않는다. 아직 결과가 없는 조회는 204이며 빈 결과와 실패를 구분한다. 컬럼 ID가 다른 배치에 속하면 404, 접근 권한이 없으면 403이다.

resultVersion, metadataVersion, catalogVersion, targetVersion은 실제 저장된 버전이다. 화면의 근거와 승인에는 같은 resultVersion을 사용한다. 상위 버전이 바뀌면 기존 승인을 덮어쓰지 않고 재검토가 필요함을 409로 알린다.

### 1.3 신뢰도

| 필드 | 뜻 | 미측정 |
|---|---|---|
| confidencePair.publicStandard | 공공표준의 정의와 형식에 부합하는 정도 | value=null, status=not_measured |
| confidencePair.businessConcept | 고객이 설명한 업무 의미와 문맥에 부합하는 정도 | value=null, status=not_measured |
| confidence | 기존 카드 정렬과 표시에 사용하던 대표 점수 | 산출 전략이 없으면 기존 카드용 성공 결과로 보내지 않음 |

두 신뢰도는 독립적으로 표시한다. 한 점수를 두 필드에 복사하거나 둘을 임의 평균하지 않는다. 계산된 점수는 정답 확률로 표현하지 않는다. measured는 value와 methodVersion이 필요하며, 그 외에는 value가 null이어야 한다. 해당하지 않는 평가는 not_applicable과 사유를 반환한다. 신뢰도 산식과 확실한 항목 판정 정책은 별도 합의 사항이다. 0.85나 고정 가중치를 새 계약의 확정값으로 채택하지 않는다.

기존 confidence와 components는 호환용으로 남긴다. 새 UI는 두 신뢰도를 표시하고 기존 components를 두 신뢰도의 합성 근거로 사용하지 않는다. 표본 검증은 sampleCount와 validationScope를 표시하며 전체 검증 통과로 표현하지 않는다.

### 1.4 매핑 도우미와 신규생성

신규생성은 별도 팝업 없이 기존 매핑 도우미에서 수행한다. generate는 원천 컬럼 문맥을 이용하고 고객 정의를 선택적으로 받을 수 있다. 문맥이 부족하면 422로 필요한 정의를 요청한다. refine은 고객 정의와 이전 생성안 ID가 필수다. ask도 대상 컬럼 또는 Target을 전달하며 문맥을 항상 null로 보내지 않는다.

응답은 기존 text, sources, proposals를 유지하면서 conversationId와 버전, 생성 항목을 추가한다. generated-item 제안은 이름, 영문명, 물리명, 정의와 신뢰도를 포함한다. 영어명 등이 미생성이면 null로 전달한다. 화면에 표준단어와 표준용어의 내부 유형 선택을 요구하지 않는다.

응답을 받았다는 이유로 매핑을 승인하거나 카탈로그에 등록하지 않는다. registrationStatus는 not_registered만 허용한다. 신규 항목의 등록과 관리 권한은 미확정이며 이번 명세에 등록 API를 추가하지 않는다. 생성된 candidateId는 등록 항목 ID가 아니라 배치 안에서 검토하는 추천 후보 ID다.

helper 요청의 basis는 선택한 기준을 전달하며 generate와 refine에는 generated를 사용한다. 생성안의 targetId가 null이면 아직 기존 Target에 연결되지 않은 검토 초안이다. 임의 targetId를 만들어 승인 API를 호출하지 않는다. 서버가 기존 Target과 후보를 연결하고 현재 resultVersion에 포함시킨 뒤에만 해당 경로로 승인할 수 있다. Target 스키마 신규 생성은 별도 범위다.

초안 계약은 200 동기 응답으로 시작한다. 대화별 결과가 준비되기 전 중복 생성 버튼을 잠근다. 응답 시간 한도는 운영 설정으로 합의하며 시간 초과는 504다. 장시간 비동기 작업이 필요하면 TaskRef 방식으로 바꾸는 별도 합의 후 명세를 개정한다. 이번 문서가 백그라운드 작업 구현을 의미하지 않는다.

### 1.5 결정 저장과 역할

조회와 질문, 생성은 admin과 viewer에 허용하되 viewer의 생성은 미적용 제안에 한정한다. 저장, 승인, 반려, 일괄 승인과 되돌림은 admin만 허용한다. 프로젝트 등록 권한을 여기서 새로 부여하지 않는다.

requestId는 쓰기 요청과 AI 호출의 중복 방지 키다. 사용자, 배치, 경로, requestId가 같고 본문도 같으면 이전 응답을 반환하며 본문이 다르면 409다. 보관 기간은 운영 계약으로 확정한다. 단순 해시 로그만으로 중복 실행 방지를 완료했다고 표현하지 않는다.

개별 승인은 resultVersion과 candidateId를 확인한다. 생성안은 proposalId의 현재 배치 소속과 검증 상태도 확인한다. 일괄 승인은 scope와 tableId를 받아 서버에서 needsReview=false이면서 pending인 실제 대상들을 원자적으로 결정하고 approvedTargetIds와 건수를 반환한다. 승인 가능한 대상이 없으면 빈 배열과 0을 반환한다. 입력에서 받은 임의 ID 목록이나 점수를 믿고 승인하지 않는다.

기존 결정 이력 저장은 유지하되, 단순 기록 생성과 실제 추천 상태 변경을 함께 처리해야 한다. 승인만으로 Gold 반영이나 이관 실행이 완료되는 것은 아니다. 되돌림은 이력을 삭제하지 않고 해당 결정이 만든 대상별 상태를 복구한다. 이미 Gold에 반영된 결과는 자동으로 되돌리지 않고 409와 후속 절차 안내를 반환한다. 상세 승인 효과와 Gold 스냅샷 연계는 후속 구현에서 합의한다.

현재 개발 코드의 인증 방식은 X-Dev-Role 헤더이므로 이 독립 명세에는 devRole을 사용한다. 전체 명세의 bearerAuth 설명과 실제 구현은 아직 일치하지 않으므로 합칠 때 함께 정리한다. 개발 헤더를 운영 인증으로 채택하는 문서가 아니다.

## 2 진행 경과

| 항목 | 코드 스냅샷에서 확인한 상태 | 이번 제공 범위 |
|---|---|---|
| 매핑 목록과 근거, 도우미 | 타입과 화면 호출 자리는 있으나 실제 AI 연결 없음 | 요청과 응답 확장안 |
| 승인과 반려 | 결정 기록 저장 API 존재 | 후보와 버전 검증 계약 |
| 일괄 승인 | 범위별 기록 저장 코드 존재 | 실제 대상별 승인 계약 |
| AI 서비스 | 미구성 서비스가 등록됨 | 어댑터 계약의 요구 항목 |

이번 변경은 문서 두 파일의 추가다. 프론트 화면, TypeScript 타입, 백엔드 라우트, 모델 호출과 배포 워크플로를 수정하지 않는다. YAML의 예시는 합성 데이터이며 실제 호출 결과가 아니다. 동작하는 기존 API를 이 문서로 대체하지 않는다.

## 3 중단된 작업과 미확정 사항

| 항목 | 진행 지점 | 재개 조건 |
|---|---|---|
| 메타데이터 조회 어댑터 | 필수 입력과 버전 정의 | 실제 조회 방식과 소유 역할 합의 |
| 신뢰도 계산과 일괄 승인 판정 | 출력 스키마 정의 | 산식과 평가 기준 합의 |
| 신규 항목 등록 | 등록 API 제외 | 적용 범위와 관리 프로세스 확정 |
| AI 실행 API | 동기 계약 초안 | 모델, 처리 시간과 비용 범위 확정 |
| 승인 반영 | 버전과 후보 ID 검증 계약 | 대상별 상태 저장과 후속 적용 계약 확정 |

## 4 향후 계획

계약 합의 후 기존 전체 명세와 타입을 함께 갱신한다. getMapping, getMappingEvidence, askMappingHelper를 실제 어댑터에 연결하고 HelperPanel에서 선택 컬럼 문맥을 전달한다. 새 proposals 종류와 confidencePair를 처리하도록 프론트 타입을 갱신한다. 현재 질문 UI는 proposals의 실제 적용을 구현하지 않으므로 버튼만 표시해 완료로 처리하지 않는다.

기존 승인 API의 요청 바인딩은 추가 필드를 검증하지 않을 수 있다. candidateId와 resultVersion 검증을 서버에 구현하기 전 새 화면을 활성화하지 않는다. 무시되는 추가 필드를 보냈다는 이유로 새 계약과 호환된다고 판단하지 않는다.

검증 시 기준 전환, 신규생성과 정의 보완, 미측정 점수, 권한 차이, 잘못된 컬럼 문맥, 버전 충돌, 중복 요청, 일괄 승인 대상과 되돌림을 확인한다. YAML 구문 검사는 API 실행 검사와 다르며 실제 동작 완료 표시는 후속 연동 검증 후에만 한다.
