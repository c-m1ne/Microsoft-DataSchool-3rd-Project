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

## 프로파일링 · DQ 파이프라인 연결 (2026-11-19(목) [적재와 프로파일링 · DQ를 두 파이프라인으로 나눠서] 추가)
- 파이프라인이 둘이다: 적재용(`Fabric__PipelineId`, 개발계 `PL_BRONZE_Test_Min`)과 프로파일링 · DQ용(`Fabric__ProfilingPipelineId`, 개발계 `PL_Profiling_Test_min`). 관리자가 `적재 확인 · 다음 단계로`를 누르면 서버가 두 번째 파이프라인을 파일마다 순서대로 시작한다. 매개 변수는 `ingest_date` · `batch_id` · `customer_id` · `customer_name` · `file_ids`(JSON 배열 문자열)다.
- `file_ids`는 Bronze 테이블 이름 `bronze_file_<hex32>`의 hex를 하이픈 UUID로 바꾼 값이다(노트북의 `__maps_meta_file_id` 형식과 같다고 읽었다). 노트북이 이 형식을 그대로 받는지는 첫 실행의 Fabric 모니터링에서 확인한다(확인 안 됨).
- `GET /api/batches/{id}/profiling/run`이 실행 상태를, `POST .../profiling/retry`(관리자)가 실패한 실행의 재시작을 준다. 마이그레이션 `AddBatchProfilingRunId`가 `Batches.ProfilingRunId`를 추가한다(`dotnet ef migrations script AddCompanyEntraLink AddBatchProfilingRunId --idempotent`로 T-SQL을 뽑을 수 있다).
- 결과 읽기: `Fabric:MetaDatabase`(예: `LH_MAPS_META`)가 있으면 `GET /api/batches/{id}/profiling` · `/dq` · `/dq-review`가 META 레이크하우스를 읽는다. 서버 주소는 `Fabric:MetaSqlEndpoint`가 없으면 `Fabric:SqlEndpoint`를 쓴다(같은 작업 영역이면 같은 주소인지는 확인 안 됨). `GET /api/batches/{id}/quarantine`(관리자만, 30행씩)은 META 연결로 Silver 격리 행을, Bronze 설정(`Fabric:SqlEndpoint` · `Fabric:BronzeDatabase`)으로 원본 값을 읽는다. DQ 격리 행 수 대조와 이 조회에 쓰는 Silver 레이크하우스 이름은 `Fabric:SilverDatabase`(기본 `LH_MAPS_SILVER`)이고, 읽지 못하면 대조만 건너뛴다. 새 행이 늦게 보일 때 `Fabric:MetaSqlEndpointId`가 있으면 메타데이터 새로고침을 호출한다(30초에 한 번).
- 읽는 테이블: `profiling.column_profile`, `dbo.dq_run_history`, `dbo.dq_rule_result` (모두 `batch_id` · `source_batch_id`가 배치 ID와 같은 행, 같은 파일을 다시 돌렸으면 가장 최근 것).
- 격리(정상 · 격리 건수, 격리 행)는 2026-11-20 회의에서 정하므로 읽지 않고 null · 빈 값으로 둔다. 개인정보 컬럼 표시, 형식 일치율, 대표값, 범주형 컬럼 수도 읽을 곳이 없어 비워 둔다.
- 알려진 위험(확인 안 됨): 노트북 002 · 003 · technical_dq가 META · SILVER 공유 테이블을 파일 단위가 아니라 테이블 전체로 덮어쓰거나 지우는지. 첫 실행 전에 데이터 팀에 확인한다.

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

## 회원사 계정 연결 (2026-11-18(수) [회원사 계정으로 로그인하면 회원사를 자동으로 정하려고] 추가)
- 관리자가 회원사 관리(ADM-001)에서 회원사에 Entra 로그인 계정(UPN)을 입력하면, 저장할 때 서버가 Microsoft Graph(`GET /v1.0/users/{upn}`)로 계정을 찾아 `Companies.EntraObjectId`(object id)와 `EntraUpn`을 저장한다. 계정은 관리자가 Entra에서 직접 만들고 앱 역할 `requester`도 Entra에서 준다. 웹은 연결만 한다. 같은 계정은 한 회원사에만 연결된다(고유 인덱스).
- 요청사가 로그인하면 토큰의 `oid`로 회원사를 찾는다. 연결이 없으면 403 `NO_COMPANY`, 회원사가 활성이 아니거나 보관 중이면 403 `COMPANY_INACTIVE`. 요청사는 연결된 회원사로만 배치를 만들 수 있고(`OTHER_COMPANY`), 경로에 `batchId`가 있는 요청은 다른 회원사의 건이면 404다. `mine/latest` · `active` · Teams 알림도 회원사 기준이다. 관리자 · 조회자는 해당 없다.
- 토큰에 `oid`가 없는 개발용 가짜 로그인(`X-Dev-Role`)은 예전처럼 회원사를 화면에서 고르고 `CreatedBy`(표시 이름)로 찾는다. 연결 흐름을 개발용 로그인으로 시험하려면 `X-Dev-Oid: <GUID>` 헤더를 더하면 된다(회원사에 저장된 object id와 같아야 한다).
- Entra 설정(`Entra:TenantId` · `Entra:ClientId`)이 없으면 계정을 확인할 수 없어서 회원사 저장 때 계정을 입력하면 502(`ENTRA_UNAVAILABLE`)를 돌려준다. 확인하지 못한 계정을 연결된 것으로 저장하지 않는다. 계정 칸을 비우면 설정 없이도 저장된다.
- **서버가 Graph를 읽으려면 권한이 필요하다(사용자가 해야 하는 일, 개발계 · 운영계 각각)**: App Service의 관리 ID에 Microsoft Graph 애플리케이션 권한 `User.Read.All`을 부여해야 한다. 이 권한은 테넌트의 모든 사용자를 읽을 수 있어서 범위가 넓다(Microsoft Learn의 최소 권한 안내). 포털의 Entra 관리 센터에서는 관리 ID에 Graph 권한을 줄 수 없어 스크립트로 한다. 아래는 Microsoft Graph PowerShell 예시이며 이 세션에서 실행하지 못했다(확인 안 됨).
  ```powershell
  Connect-MgGraph -Scopes "Application.Read.All","AppRoleAssignment.ReadWrite.All"
  $mi    = "<App Service > ID > 시스템 할당 관리 ID의 개체(주체) ID>"
  $graph = Get-MgServicePrincipal -Filter "appId eq '00000003-0000-0000-c000-000000000000'"
  $role  = $graph.AppRoles | Where-Object { $_.Value -eq "User.Read.All" -and $_.AllowedMemberTypes -contains "Application" }
  New-MgServicePrincipalAppRoleAssignment -ServicePrincipalId $mi -PrincipalId $mi -ResourceId $graph.Id -AppRoleId $role.Id
  ```
  실행하는 사람에게는 권한 부여가 가능한 역할(예: 권한 있는 역할 관리자)이 필요하다. 권한이 없으면 회원사 저장 때 502(`ENTRA_PERMISSION`)와 "서버에 Entra 계정을 읽을 권한이 없어요" 문구가 나온다.
- 마이그레이션 `AddCompanyEntraLink`은 `Companies.EntraUpn`(nvarchar(256))과 `EntraObjectId`(uniqueidentifier, 값이 있을 때만 고유)를 추가한다. 개발 DB에는 쿼리 편집기에서 다음 T-SQL로 반영한다(`dotnet ef migrations script AddBatchRejectedAt AddCompanyEntraLink`의 결과).
  ```sql
  BEGIN TRANSACTION;
  IF COL_LENGTH('Companies', 'EntraObjectId') IS NULL ALTER TABLE [Companies] ADD [EntraObjectId] uniqueidentifier NULL;
  IF COL_LENGTH('Companies', 'EntraUpn') IS NULL ALTER TABLE [Companies] ADD [EntraUpn] nvarchar(256) NULL;
  IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Companies_EntraObjectId' AND object_id = OBJECT_ID('Companies'))
      EXEC(N'CREATE UNIQUE INDEX [IX_Companies_EntraObjectId] ON [Companies] ([EntraObjectId]) WHERE [EntraObjectId] IS NOT NULL');
  IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20261118071520_AddCompanyEntraLink')
      INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20261118071520_AddCompanyEntraLink', N'8.0.11');
  COMMIT;
  ```
  쿼리 편집기는 `GO`로 나누지 않고 한 묶음으로 실행하므로, 컬럼을 만든 같은 묶음에서 그 컬럼을 쓰는 인덱스는 `EXEC`로 감싸야 한다(안 감싸면 `Invalid column name`). 이 스크립트는 다시 실행해도 안전하다(2026-11-18(수) [처음 스크립트가 같은 묶음 안에서 새 컬럼을 참조해 실패해서] 수정). 개발 DB에서 실행해 확인하지는 못했다(확인 안 됨).
- 2026-11-24(Tue) [AI 추천 결과 등록·조회 API 추가]로 마이그레이션 `AddMappingResultRecords`(표 `MappingResultRecords`)가 생겼다. 배포 워크플로는 마이그레이션을 적용하지 않는다. 이 표는 새 엔드포인트(`GET /api/batches/{id}/mapping`, `POST /api/batches/{id}/mapping/results`)만 쓰므로 반영 전에는 이 두 엔드포인트만 실패하고 나머지는 영향이 없다. 개발 DB에는 쿼리 편집기에서 다음 T-SQL로 반영한다(마이그레이션 코드를 보고 손으로 옮긴 것이며 `dotnet ef`로 만들지 않았고, 개발 DB에서 실행해 확인하지 못했다(확인 안 됨)).
  ```sql
  BEGIN TRANSACTION;
  IF OBJECT_ID(N'[MappingResultRecords]') IS NULL
  BEGIN
      CREATE TABLE [MappingResultRecords] (
          [Id] uniqueidentifier NOT NULL,
          [BatchId] uniqueidentifier NOT NULL,
          [Sequence] int NOT NULL,
          [ResultVersion] varchar(64) NOT NULL,
          [ResultFingerprint] varchar(64) NOT NULL,
          [RequestId] varchar(64) NOT NULL,
          [PipelineBatchId] varchar(64) NOT NULL,
          [ObjectKey] varchar(512) NOT NULL,
          [TargetVersion] varchar(64) NOT NULL,
          [TargetFingerprint] varchar(64) NOT NULL,
          [StructureFingerprint] varchar(64) NOT NULL,
          [RegisteredBy] nvarchar(256) NOT NULL,
          [RegisteredAt] datetime2 NOT NULL,
          CONSTRAINT [PK_MappingResultRecords] PRIMARY KEY ([Id])
      );
      CREATE UNIQUE INDEX [IX_MappingResultRecords_BatchId_Sequence] ON [MappingResultRecords] ([BatchId], [Sequence]);
      CREATE UNIQUE INDEX [IX_MappingResultRecords_BatchId_ResultVersion] ON [MappingResultRecords] ([BatchId], [ResultVersion]);
      CREATE UNIQUE INDEX [IX_MappingResultRecords_BatchId_RequestId] ON [MappingResultRecords] ([BatchId], [RequestId]);
  END;
  IF NOT EXISTS (SELECT 1 FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20261124120000_AddMappingResultRecords')
      INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion]) VALUES (N'20261124120000_AddMappingResultRecords', N'8.0.11');
  COMMIT;
  ```
  설정은 `MappingResultStore:Container` · `MappingResultStore:Prefix`(선택)이고 `Storage:AccountName` · `TargetStore:*`를 함께 쓴다. 설정이 없으면 두 엔드포인트는 503을 돌려준다. 실제 OneLake(META) 읽기는 확인하지 못했다(확인 안 됨).
- 2026-11-24(Tue) [Python StoredResultStore가 OneLake META Files에 쓰므로] AI 추천 결과 읽기 설정 `MappingResultStore:Backend`를 추가했다. 비우거나 `adls`면 기존처럼 `Storage:AccountName` + `MappingResultStore:Container` + `MappingResultStore:Prefix`(Blob)를 쓴다. `onelake`면 `MappingResultStore:OneLake:WorkspaceId` · `LakehouseId`(GUID 둘 다 필수), 선택 `MappingResultStore:OneLake:BlobEndpoint`(기본 `https://onelake.blob.fabric.microsoft.com`, `*.fabric.microsoft.com`의 https만 허용)와 `MappingResultStore:Prefix`(Files 아래 하위 경로)를 쓴다. 읽는 위치는 컨테이너 = 워크스페이스 GUID, Blob 이름 = `<레이크하우스 GUID>/Files/<Prefix>/ai/runs/...`이다. 인증은 기존 App Service 관리 ID(`DefaultAzureCredential`)이며 이 ID에 해당 워크스페이스 읽기 권한이 필요하다. 설정이 비었거나 값이 잘못되면 503(`MAPPING_RESULT_STORE_NOT_CONFIGURED`)이다. 실제 OneLake에서 읽어 확인하지 못했다(확인 안 됨). Python이 저장하는 실제 Files 하위 경로(Prefix)도 확인 중이다.
- 2026-11-24(Tue) [웹의 실제 AI 추천 결과(규칙 기반 미리보기와 Azure OpenAI 제안)에 ResultVersion · ResultFingerprint를 붙이려고] 배치에 연결된 Bronze 분석(`POST /api/ai-validation/bronze-sources/analysis`, 타겟 draft가 있을 때)과 `POST /api/ai-validation/source-csv/mapping-suggestions`가 서버 안에서 최종 결과를 저장하고 `MappingResultRecords`에 등록한 뒤 응답에 `resultVersion` 등을 더한다(기존 필드는 그대로, 직접 CSV 결과는 등록하지 않는다). 저장 위치는 읽기와 같은 `MappingResultStore:*` 설정이며 쓰기는 `MappingResultStore:AllowWrites=true`일 때만 한다(기본 꺼짐, 꺼져 있으면 `registration.state=skipped`). 쓰기 prefix가 비어 있는 ADLS 설정은 쓰기를 하지 않는다. 확정 Target과 이름 · 타입 · 용어를 엄격히 대조해 다르면 등록하지 않는다. 새 DB 변경은 없다(`PipelineBatchId`에는 웹 배치 ID를 넣는다. 근거: `BatchEndpoints`가 `b.Id.ToString()`을 `PipelineStartRequest.BatchId`로 넘기고 `FabricGateway`가 이를 파이프라인 매개 변수 `batch_id`로 보내며, `SourceSchemaReader`가 META `schema_registry.file_type_inference.batch_id`를 같은 값으로 조회한다. Fabric 안에서 이 값이 그대로 저장되는지와 Python 워커의 `web_batch_id`(하이픈 없는 32자리)와 표기가 같은지는 확인하지 못했다(확인 안 됨)). `requestId`로 다시 호출하면 확정 Target 문서 지문과 현재 Source 판본을 다시 검증하고, 입력이 다르면 409(`MAPPING_RESULT_REQUEST_CONFLICT`)를 돌려준다. OneLake 쓰기(조건부 생성)는 실제로 확인하지 못했다(확인 안 됨).

## 서비스 문의 접수 (2026-11-24(화) [랜딩의 서비스 문의 · 회원사 가입 신청 접수]를 위해 추가)
- `POST /api/inquiries`는 로그인 없이 받는다(`kind`: `join` 또는 `ask`). 받은 내용은 DB에 저장하지 않고 `Teams__AdminWebhookUrl` 채널로만 보낸다. 동의(`consent`)가 `true`가 아니면 400.
- 스팸 방지: 접속 주소별 횟수 제한(기본 10분에 5번, 설정 `Inquiry__RateLimit__Permit` · `Inquiry__RateLimit__WindowMinutes`, 넘으면 429), 숨김 칸(`website`)에 값이 있으면 보내지 않고 200, 요청 크기 32KB 제한, 필드 길이 제한.
- 응답: 400(검증 문구), 503(Teams 미설정), 502(Teams 전송 실패, 접수 내용은 남지 않으므로 다시 보내야 함).
- 확인함(2026-11-24): .NET 10 SDK를 이 환경에 설치해 빌드와 전체 테스트 356개(`InquiryTests` 18개 포함)가 통과했다. 확인 안 됨: App Service 앞단에서 접속 주소가 실제 방문자 주소로 보이는지(아니면 모두 한 묶음으로 제한됨), 요청 크기 제한이 이 엔드포인트에서 적용되는지, Teams 카드가 글 속 주소를 링크로 바꾸는지.
- Teams 채널의 접근 범위와 보관 기간은 정해지지 않았다(동의 안내는 "문의 처리 후 1개월").
