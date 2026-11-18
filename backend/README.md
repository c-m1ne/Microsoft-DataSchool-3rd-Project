<!-- 2026-11-04(수) [백엔드 골격 시작]으로 실행 · 구조 안내 수정 -->
# backend

ASP.NET Core (.NET 10) Web API. 현재는 골격 단계다.

## 구조
| 경로 | 내용 |
|---|---|
| `src/Maps.Api/Auth` | 역할(요청사 · 관리자 · 조회자) 정책, 개발계 가짜 로그인(`X-Dev-Role` 헤더) |
| `src/Maps.Api/Domain`, `Data` | 회원사 엔터티, EF Core DbContext (`docs/db/schema.md` 기준) |
| `src/Maps.Api/Endpoints` | 회원사 CRUD · 보관 · 복원 (`docs/api/openapi.yaml` 기준) |
| `src/Maps.Api/Security` | 내려받기 비밀번호 PBKDF2 해시 |
| `src/Maps.Api/Integrations` | Fabric · AI 연동 인터페이스 (빈 구현, 미정) |
| `tests/Maps.Api.Tests` | 권한 · 검증 테스트 (InMemory DB) |

## 실행
```bash
cd backend
dotnet test
dotnet run --project src/Maps.Api
```
연결 문자열이 없으면 개발 환경에서는 메모리 DB로 실행한다.

## 개발계 Azure SQL 연결 (2026-11-05(목) [Azure SQL 개발계 생성]으로 추가)
서버 `sql-maps-dev.database.windows.net`, DB `SQLDB-Maps-Dev`, 인증은 Microsoft Entra 전용(비밀번호 없음). 아래는 확인 안 됨(이 세션에서 Azure SQL에 접속하지 못함).
```bash
az login
cd backend/src/Maps.Api
dotnet user-secrets set "ConnectionStrings:Maps" "Server=tcp:sql-maps-dev.database.windows.net,1433;Database=SQLDB-Maps-Dev;Authentication=Active Directory Default;Encrypt=True;"
dotnet tool install --global dotnet-ef --version 8.0.11
ConnectionStrings__Maps="Server=tcp:sql-maps-dev.database.windows.net,1433;Database=SQLDB-Maps-Dev;Authentication=Active Directory Default;Encrypt=True;" dotnet ef database update
dotnet run
```
- 마이그레이션 `Initial`은 표 7개(회원사 · 담당자 · 팀 · 비밀번호 · 배치 · 파일 · 결정 이력)를 만든다.
- 접속이 막히면 Azure 포털 → SQL 서버 → 네트워킹에서 현재 IP를 추가한다.

## Fabric 파이프라인 연결 (2026-11-16(월) [적재 시작을 Fabric 실행으로 연결]하려고 추가)
`Fabric:WorkspaceId`와 `Fabric:PipelineId`가 모두 있으면 `적재 시작`이 Fabric 파이프라인을 실행하고, 없으면 지금처럼 빈 구현으로 접수만 한다. 인증은 `DefaultAzureCredential`(App Service는 관리 ID, 로컬은 `az login`)이고, 관리 ID는 작업 영역에 기여자로 추가돼 있어야 한다.
```bash
dotnet user-secrets set "Fabric:WorkspaceId" "<작업 영역 ID>"
dotnet user-secrets set "Fabric:PipelineId" "<파이프라인 ID>"
```
- 파이프라인 매개 변수는 `ingest_date` · `batch_id` · `customer_id` · `customer_name`이며 ADLS 경로 값과 같다.
- `GET /api/batches/{id}/run`이 상태(`notStarted` · `running` · `succeeded` · `failed` · `unknown`)와 단계 목록을 준다. Fabric 오류 원문은 화면에 주지 않고 서버 로그에만 남긴다.
- 2026-11-16(월) 개발계 시험에서 실행 매개 변수 전달(`executionData.parameters`)과 단계 조회(`Bronze_Load`)가 동작하는 것을 확인했다.
- 관리 ID로 실행하려면 파이프라인의 마지막 수정자가 그 ID여야 한다. 사람이 Fabric에서 파이프라인을 저장하면 `unable to acquire user token`으로 시작이 실패할 수 있어(확인 안 됨), 저장한 뒤에는 관리 ID로 설명을 한 번 수정(PATCH `dataPipelines/{id}`)해 소유자를 되돌린다.
- 마이그레이션 `AddBatchFabricRunId`는 `Batches.FabricRunId`를 추가한다. 개발 DB에는 `dotnet ef database update`로 반영한다.

## Bronze 적재 결과 읽기 (2026-11-16(월) [적재 결과 화면에 실제 데이터를 보여주려고] 추가)
`Fabric:SqlEndpoint`(레이크하우스 SQL 분석 엔드포인트 서버 주소)와 `Fabric:BronzeDatabase`(레이크하우스 이름, 예: `LH_MAPS_Bronze`)가 모두 있으면 `GET /api/batches/{id}/bronze`가 실제 값을 주고, 없으면 404(빈 구현)다. 인증은 `Active Directory Default`(App Service는 관리 ID, 로컬은 `az login`)다.
- 테이블 이름의 해시를 웹이 계산할 수 없어, `__maps_meta_batch_id` 열이 이 배치 ID와 같은 `bronze_file_*` 테이블을 찾는다. 테이블 이름은 `bronze_file_` + 영숫자 32자만 쿼리에 쓴다.
- 적재 실행이 `succeeded`일 때만 준다. 엔드포인트에 테이블이 아직 안 보이면 404다.
- 적재 오류 건수는 읽을 곳이 없어 0으로 준다(가정값).
- 관리 ID가 SQL 분석 엔드포인트에 접속할 수 있는지는 개발계에서 확인해야 한다(확인 안 됨).

## Teams 알림 (2026-11-16(월) [제출 완료 화면의 Teams 알림(SCR-012)]을 보내려고 추가)
- 채널마다 Teams Workflows("웹후크 요청을 받으면 채널에 게시") 주소를 App Service 설정에 넣는다. 주소는 비밀 값이라 코드와 로그에 남기지 않는다.

| 설정 이름 | 채널 |
|---|---|
| `Teams__AdminWebhookUrl` | 개발계 관리자 |
| `Teams__RequesterWebhookUrl` | 개발계 요청사 |
| `Teams__SiteUrl` (선택) | 카드의 "관리자 페이지 열기" · "요청사 페이지 열기" 버튼이 여는 사이트 주소(https). 없으면 버튼 없이 보낸다 |

- 둘 다 없으면 `POST /api/notifications/teams`는 503을 돌려주고 화면은 안내 문구를 보여준다.
- 대상(관리자 · 요청사)마다 배치당 한 번만 보내고, 보낸 기록은 결정 이력(단계 "알림")에 남는다. 전송에 실패하면 기록하지 않아 다시 보낼 수 있다.
- 본문은 Adaptive Card 메시지(`type: message` + `attachments`)다. `{"text": ...}`만 보내면 웹후크는 받아도 채널에 글이 올라오지 않는 것을 개발계에서 확인했다. Adaptive Card로 바꾼 뒤 실제 표시는 확인 안 됨.
- 대기 시간: 파이프라인이 끝나도 SQL 엔드포인트에 새 테이블이 늦게 보일 수 있다. 서버는 안 보이면 `Fabric__SqlEndpointId`가 있을 때 메타데이터 새로고침 API를 호출하고 다시 읽는다(없으면 건너뜀). 화면은 최대 2분 동안 다시 조회한다. 앱 관리 ID가 이 API를 호출할 수 있는지(워크스페이스 기여자 이상 필요)는 확인 안 됨.

## 회원사 선택 · 반려 · 종료 (2026-11-18(수) [관리자가 처리할 회원사를 고르고 반려 · 종료하는 흐름]을 구현하려고 추가)
- 마이그레이션 `AddBatchRejectedAt`은 `Batches.RejectedAt`을 추가한다(손으로 쓴 파일이라 개발 DB 반영 전에 `dotnet ef migrations list`로 인식되는지 확인한다). 반영은 `dotnet ef database update`다.
- 회원사마다 "제출을 시작했지만 끝나지 않은 건"은 1건만 둔다. `POST /api/batches`와 `POST /api/batches/{id}/start`가 409(`BATCH_IN_PROGRESS`)를 돌려준다. 업로드만 하고 제출을 시작하지 않은 건은 막지 않는다.
- 새 경로: `GET /api/batches/queue`(관리자 · 조회자, 제출 완료 / 제출 전 목록), `GET /api/batches/{id}/summary`, `POST /api/batches/{id}/reject`(관리자, 사유 필수), `POST /api/batches/{id}/finish`(관리자, Bronze 확인 이후), `GET /api/batches/mine/latest`(요청사, 최근 제출이 반려된 경우만), `POST /api/notifications/teams/rejection`(관리자, 반려 후 배치당 한 번).
- 반려는 결정 이력(단계 "제출" · 동작 "반려" · 메모 = 사유)을 먼저 남기고 배치를 종료 처리한 뒤, 저장소의 `_landing/[접두어/]ingest_date=YYYY-MM-DD/batch_id={id}` 폴더를 재귀 삭제한다(`Azure.Storage.Files.DataLake`). 삭제가 실패해도 반려는 유지하고 응답의 `files`를 `failed`로 준다.
- 적재가 `running`인 건은 Fabric 실행을 멈출 수 없어 반려하지 못한다(409 `LOADING`).
- 2026-11-18(수) 포털에서 확인: 앱 관리 ID(`Backend-Maps-Dev`)에 Storage Blob 데이터 Contributor가 있고, `stmapspoc01`의 Blob · 컨테이너 일시 삭제가 7일로 켜져 있다(지운 파일은 7일 동안 복구할 수 있다). 개발계에서 반려를 실행해 실제로 지워지는지는 확인 안 됨. Bronze 테이블에 이미 들어간 행은 지우지 않는다(데이터 팀 영역).
- 회원사 반려 알림은 기존 `Teams__RequesterWebhookUrl`로 보낸다(설정 이름 그대로). 담당자별 전송은 합의 후.
