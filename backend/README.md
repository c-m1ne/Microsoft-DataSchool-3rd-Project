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
- 실행 매개 변수 전달 형식(`executionData.parameters`)과 단계 조회 응답 형태는 문서로 확인하지 못해, 개발계 호출 시험으로 확인해야 한다(확인 안 됨).
- 마이그레이션 `AddBatchFabricRunId`는 `Batches.FabricRunId`를 추가한다. 개발 DB에는 `dotnet ef database update`로 반영한다.
