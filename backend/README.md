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
