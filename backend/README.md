<!-- 2026-11-04(수) [백엔드 골격 시작]으로 실행 · 구조 안내 수정 -->
# backend

ASP.NET Core (.NET 8) Web API. 현재는 골격 단계다.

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
ConnectionStrings__Maps="<Azure SQL 연결 문자열>" dotnet run --project src/Maps.Api
```
DB 마이그레이션 · 실제 연결은 확인 안 됨(DB 종류 미정, Azure SQL 가정).
