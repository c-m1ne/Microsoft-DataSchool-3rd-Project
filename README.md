<!-- 2026-12-05(토) [GitHub에서 프로젝트를 소개하려고] README를 소개 중심으로 개편, [최종본으로 다듬어 달라는 요청]으로 제목 · 수상 배지 · 화면 7장 · 문체 수정 -->
<div align="center">

# MAPS - 흩어진 데이터를, 하나의 표준으로

<img src="docs/assets/award.svg" alt="Microsoft Data School 5기 최종 프로젝트 우수상" width="560">

Microsoft Data School 5기 4팀 · 2026.11.04 – 12.02

[발표 자료 보기 (PDF)](docs/MAPS_포트폴리오.pdf)

<img src="docs/assets/screens/landing.jpg" alt="MAPS 랜딩 페이지 (서큘러 모드)" width="900">

</div>

![MAPS 기술 스택](docs/assets/techstack.svg)

회원사마다 컬럼 이름과 형식이 달라 사람이 일일이 맞추기는 어렵다고 생각했습니다. 그래서 회원사가 올린 파일을 Bronze, Silver, Gold 세 단계로 정제하고, AI가 컬럼 연결을 추천하면 관리자가 승인한 뒤 대상 DB로 내보내는 서비스를 만들었습니다. 화면과 API는 이 레포에, 데이터 처리는 Microsoft Fabric 파이프라인에 두었고, 웹이 파이프라인을 직접 실행하고 결과를 읽어 진행 상황을 보여주게 설계했습니다.

4명이 함께 만들었고, 저는 웹 전체와 Fabric 파이프라인을 맡았습니다. AI 매핑 추천은 AI 팀이 만들었고, 웹은 그 결과를 검토하고 확정하는 화면과 API를 맡았습니다.

## 워크플로

![MAPS 전체 워크플로](docs/assets/workflow.svg)

요청사가 회원사를 고르고 파일을 올리면, 관리자가 이어받아 Bronze, Silver, Gold 순서로 쌓은 뒤 대상 DB로 내보냅니다. 조회자는 관리자 화면을 보기만 합니다.

- 검사에서 걸린 행은 지우지 않고 격리해 두고, 관리자가 승인한 것만 Silver에 반영하게 했습니다.
- 모든 단계는 웹이 발급한 `batch_id`와 `file_id`로 이어지게 했고, 파이프라인은 값을 매개변수로만 받게 했습니다.
- 같은 배치, 대상, 표는 한 번만 내보내게 했습니다.

## 화면

파일 하나가 업로드부터 내보내기까지 거치는 화면입니다. 시연용 회원사와 데이터로 촬영했습니다.

<table>
<tr>
<td width="50%"><img src="docs/assets/screens/upload.jpg" alt="데이터 업로드 화면"><br><sub><b>1. 업로드</b><br>요청사가 파일을 올리고 확인합니다. 파일은 브라우저가 저장소에 바로 올립니다.</sub></td>
<td width="50%"><img src="docs/assets/screens/bronze.jpg" alt="Bronze 테이블 적재 화면"><br><sub><b>2. 브론즈</b><br>관리자가 원본을 그대로 Bronze 테이블에 적재하고, 파일 수와 오류 건수를 확인합니다.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/assets/screens/profiling.jpg" alt="프로파일링 결과 화면"><br><sub><b>3. 프로파일링</b><br>컬럼마다 추론한 유형, 누락, 형식 불일치를 요약해 보여줍니다.</sub></td>
<td width="50%"><img src="docs/assets/screens/silver.jpg" alt="Silver 테이블 적재 DQ 검사 결과 화면"><br><sub><b>4. 실버</b><br>검사 결과를 보고 관리자가 승인한 행만 Silver에 반영합니다. 시연 데이터는 1,000행 중 991행이 후보가 되고 9행이 격리됐습니다.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/assets/screens/ai-mapping.jpg" alt="AI 매핑 컬럼 연결 검토 화면"><br><sub><b>5. AI 매핑</b><br>AI가 추천한 원본 컬럼과 표준 컬럼의 연결을 관리자가 검토하고 확정합니다.</sub></td>
<td width="50%"><img src="docs/assets/screens/gold.jpg" alt="Gold 테이블 적재 화면"><br><sub><b>6. 골드</b><br>승인된 규칙으로 Gold 표에 적재하고, 내보낼 대상 DB를 고릅니다.</sub></td>
</tr>
<tr>
<td colspan="2" align="center"><img src="docs/assets/screens/export.jpg" alt="대상 DB 내보내기 완료 화면" width="50%"><br><sub><b>7. 내보내기</b><br>Gold 표를 대상 Azure SQL로 내보냅니다.</sub></td>
</tr>
</table>

## 아키텍처

![MAPS 아키텍처](docs/assets/architecture.svg)

- 화면은 거의 안 바뀌고 서버는 자주 바뀐다고 생각해, React 화면은 Azure Static Web Apps에, ASP.NET Core API는 App Service에 따로 배포했습니다. 한쪽만 고쳐도 그쪽만 배포됩니다.
- 로그인은 Microsoft Entra ID로 하고, 화면만 막으면 우회된다고 생각해 권한 검사는 서버 한 곳에서 하게 했습니다. Entra 설정이 없는 개발 환경에서는 역할을 고르는 개발용 로그인으로 동작하게 했고, 운영에서는 쓰지 않습니다.
- 파일은 브라우저가 ADLS Gen2에 바로 올리게 했습니다. API는 파일마다 사용자 위임 SAS 주소만 발급합니다.
- Fabric은 REST로 실행하고 SQL 분석 엔드포인트로 읽게 했습니다. 서버는 관리 ID로 접근하고, Fabric 오류 원문은 화면에 보여주지 않고 서버 로그에만 남깁니다.
- 서비스 운영 기록은 Azure SQL에 EF Core로 저장했습니다.

## 폴더 구조

```text
.
├─ frontend/              React 18 + TypeScript + Vite 화면
│  ├─ src/                pages, components, session, theme, data(API 호출) 등
│  └─ tests/              화면 로직 테스트 (node --test)
├─ backend/               ASP.NET Core (.NET 10) API
│  ├─ src/Maps.Api/       Auth, Domain, Data, Endpoints, Integrations, Security
│  └─ tests/Maps.Api.Tests/
├─ docs/                  API 명세, DB 설계, 아키텍처, 작업 기록(인계 문서)
├─ reference/             기준 목업, 아키텍처 v0.9 (HTML)
├─ release/               운영 레포로 복사되는 배포 워크플로와 README
├─ data/  ai/  infra/     안내 파일만 있는 자리
└─ .github/workflows/     개발계 배포 2개, PR 검증 1개, 릴리스 복사 1개
```

Fabric 파이프라인과 노트북은 이 레포에 들어 있지 않고 Fabric 작업 영역에 있습니다.

## 실행 방법

준비물: Node.js 22, .NET 10 SDK

**화면만 보기** (서버 없이)

```bash
cd frontend
npm ci
npm run dev        # http://localhost:5173
```

로그인 화면에서 회원사 또는 관리자 로그인을 누르면 개발용 계정으로 들어갑니다. Entra 값(`VITE_ENTRA_CLIENT_ID`, `VITE_ENTRA_TENANT_ID`)이 없을 때만 이렇게 동작하고, API 주소가 없으면 서버 데이터는 비어 있습니다.

**서버와 함께 보기**

```bash
cd backend
dotnet run --project src/Maps.Api     # 출력되는 주소를 확인합니다
```

`frontend/.env.development.local`에 `VITE_API_BASE_URL=<dotnet run이 출력한 주소>`를 넣고 화면을 다시 실행합니다. 연결 문자열이 없으면 개발 환경에서는 메모리 DB로 실행하고 Swagger UI가 열립니다. 서버가 허용하는 화면 주소는 기본 `http://localhost:5173`입니다.

파일 업로드, Fabric 실행, Teams 알림은 Azure 연결 설정이 있어야 동작합니다. 설정 이름과 연결 방법은 [`backend/README.md`](backend/README.md)에 있습니다.

**테스트**

```bash
cd frontend && node --test tests/*.test.mjs && npm run build:dev
cd backend && dotnet test
```

**브랜치와 배포**

기능마다 브랜치를 만들고 `develop`으로 PR을 엽니다. `develop`에 push하면 화면과 서버가 개발계에 자동 배포되고, 릴리스 태그(`v*`)를 만들면 운영 레포로 복사되어 운영계에 배포됩니다. 운영 레포는 직접 수정하지 않습니다.

## 문서

| 문서 | 내용 |
|---|---|
| [`docs/MAPS_포트폴리오.pdf`](docs/MAPS_포트폴리오.pdf) | 포트폴리오 발표 자료 |
| [`docs/api/openapi.yaml`](docs/api/openapi.yaml) | API 명세 |
| [`docs/db/schema.md`](docs/db/schema.md) | DB 설계 |
| [`docs/architecture/MAPS_워크플로_아키텍처_v0.9.html`](docs/architecture/MAPS_워크플로_아키텍처_v0.9.html) | 워크플로 아키텍처 (HTML) |
| [`reference/MAPS_mockup_v0.9.html`](reference/MAPS_mockup_v0.9.html) | 기준 목업 (HTML) |
| [`backend/README.md`](backend/README.md) | 서버 실행, Fabric 연결, Teams 알림 |
| [`docs/인계_2026-12-01.md`](docs/인계_2026-12-01.md) | 가장 최근 작업 기록 |
| [`docs/화면설계서_v0.9_비교_2026-11-09.md`](docs/화면설계서_v0.9_비교_2026-11-09.md) | 화면설계서와 구현 비교 (2026-11-09 기준) |
| [`docs/`](docs/) | 날짜별 작업 기록 (`인계_YYYY-MM-DD.md`) |
