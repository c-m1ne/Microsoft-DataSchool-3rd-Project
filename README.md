<!-- 2026-12-05(토) [GitHub에서 프로젝트를 소개하려고] README를 소개 중심으로 개편, [최종본으로 다듬어 달라는 요청]으로 제목 · 수상 배지 · 화면 · 문체 수정, [붓 영상 · 영역별 기술 스택 · 소개 문구 · 문서 표 삭제 요청]으로 수정, [랜딩 페이지와 관리자 화면을 먼저 보여 달라는 요청]으로 UI 프리뷰 추가, [줄바꿈 요청]으로 소개 문단 · 아키텍처 · 브랜치와 배포 문장 줄 나눔, [박스로 보이는 회원사 워크플로 화면을 찾아오는길 옆에 두라는 요청]으로 UI 프리뷰 마지막 화면 교체, 2026-12-06(일) [PPTX 다운로드 링크와 영상 안내를 넣으려고] 발표 자료 링크 아래에 PPTX 링크와 안내 문구 추가, [긴 문장 줄바꿈 요청]으로 여러 문장 문단 · 설명 줄 나눔, [내려받는 파일 이름에 이름을 넣어 달라는 요청]으로 PPTX 파일명을 MAPS_포트폴리오_영상포함_최민.pptx로 수정, [오탈자 확인]으로 "다른 한쪽", "요청사가" 수정 -->
<div align="center">

# MAPS - Microsoft Fabric과 Azure를 활용한 데이터 마이그레이션 웹사이트

<img src="docs/assets/award.svg" alt="Microsoft Data School 5기 최종 프로젝트 우수상" width="560">

Microsoft Data School 5기 4팀 · 2026.11.04 – 12.02

[발표 자료 보기 (PDF)](docs/MAPS_포트폴리오.pdf)

[발표 자료 다운로드 (PPTX, 시연 영상 포함)](docs/MAPS_포트폴리오_영상포함_최민.pptx?raw=true)

<sub>GitHub에서는 시연 영상을 재생할 수 없어요. 영상은 PPTX를 내려받아 슬라이드 쇼로 확인해 주세요.</sub>

<img src="docs/assets/landing.gif" alt="MAPS 랜딩 페이지 (서큘러 모드), 붓이 지나간 자리에 곡선 다발이 드러나는 모습" width="900">

<sub><a href="docs/assets/landing.mp4">영상으로 보기 (MP4)</a></sub>

</div>

![MAPS 기술 스택](docs/assets/techstack.svg)

실제 업무 현장에서 데이터 마이그레이션이 필요했고, 사람이 수작업으로 진행하여 많은 시간이 요구되던 일을 AI의 도움을 받고, 웹사이트에서 한 번에 해 보자는 취지로 이 프로젝트를 진행했습니다.<br>
회원사마다 컬럼 이름과 형식이 달라 사람이 일일이 맞추기는 어렵다고 생각해, 올린 파일을 Bronze, Silver, Gold 세 단계로 정제하고 AI가 추천한 컬럼 연결을 관리자가 승인하면 원하는 타겟 데이터베이스로 내보내게 했습니다.<br>
화면과 API는 이 레포에, 데이터 처리는 Microsoft Fabric 파이프라인에 두었고, 웹이 파이프라인을 직접 실행하고 결과를 읽어 진행 상황을 보여주게 설계했습니다.

## UI 프리뷰

랜딩 페이지 다섯 화면과, 회원사가 올린 파일의 처리 단계를 확인하는 화면입니다.

<table>
<tr>
<td width="50%"><img src="docs/assets/screens/ui-intro.jpg" alt="서비스 소개 페이지"><br><sub><b>서비스 소개</b><br>MAPS가 어떤 서비스인지 소개합니다.<br>검사, 설계, 검토, 실행을 하나로 연결한다는 점을 먼저 보여줍니다.</sub></td>
<td width="50%"><img src="docs/assets/screens/ui-types.jpg" alt="서비스 유형 페이지"><br><sub><b>서비스 유형</b><br>회원사를 일반회원사와 서비스 연동 회원사로 나누고, 데이터가 들어오는 방식의 차이를 비교해 보여줍니다.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/assets/screens/ui-features.jpg" alt="주요 기능 페이지"><br><sub><b>주요 기능</b><br>기능마다 작은 화면 예시를 붙여, 사용자가 어떤 결과를 보게 되는지 바로 알 수 있게 했습니다.</sub></td>
<td width="50%"><img src="docs/assets/screens/ui-inquiry.jpg" alt="서비스 문의 페이지"><br><sub><b>서비스 문의</b><br>회원사 가입 신청과 문의하기를 탭으로 나눠 받습니다.</sub></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/assets/screens/ui-directions.jpg" alt="찾아오는길 페이지"><br><sub><b>찾아오는길</b><br>회사 정보와 지도를 보여주고, 네이버 지도와 구글 지도로 바로 열 수 있게 했습니다.<br>연락처는 가렸습니다.</sub></td>
<td width="50%" valign="top"><img src="docs/assets/screens/ui-progress.jpg" alt="회원사 진행 상황 화면, 워크플로 단계별 박스"><br><sub><b>회원사 진행 상황</b><br>회원사가 올린 파일이 워크플로의 어느 단계에 있는지 단계별 박스로 보여줍니다.<br>업로드가 끝나면 관리자가 확인한 뒤 처리하므로, 회원사가 따로 할 일은 없다고 안내합니다.</sub></td>
</tr>
</table>

## 워크플로

![MAPS 전체 워크플로](docs/assets/workflow.svg)

요청사가 회원사를 고르고 파일을 올리면, 관리자가 이어받아 Bronze, Silver, Gold 순서로 적재한 뒤 원하는 타겟 데이터베이스로 내보냅니다.

- 검사에서 걸린 행은 지우지 않고 격리해 두고, 관리자가 승인한 것만 Silver에 반영하게 했습니다.
- 모든 단계는 웹이 발급한 `batch_id`와 `file_id`로 이어지게 했고, 파이프라인은 값을 매개변수로만 받게 했습니다.
- 같은 배치, 대상, 표는 한 번만 내보내게 했습니다.

## 화면

관리자 첫 화면과, 파일 하나가 업로드부터 내보내기까지 거치는 화면입니다.

<table>
<tr>
<td colspan="2" align="center"><img src="docs/assets/screens/admin-home.jpg" alt="관리자 진행 현황 화면, 전체 회원사의 워크플로 단계"><br><sub><b>관리자 첫 화면</b><br>전체 회원사가 워크플로의 어느 단계에 있는지 한눈에 보고, 회원사를 골라 이어서 처리합니다.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/assets/screens/upload.jpg" alt="데이터 업로드 화면"><br><sub><b>1. 업로드</b><br>요청사가 파일을 올리고 확인합니다.<br>파일은 브라우저가 저장소에 바로 올립니다.</sub></td>
<td width="50%"><img src="docs/assets/screens/bronze.jpg" alt="Bronze 테이블 적재 화면"><br><sub><b>2. 브론즈</b><br>관리자가 원본을 그대로 Bronze 테이블에 적재하고, 파일 수와 오류 건수를 확인합니다.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/assets/screens/profiling.jpg" alt="프로파일링 결과 화면"><br><sub><b>3. 프로파일링</b><br>컬럼마다 추론한 유형, 누락, 형식 불일치를 요약해 보여줍니다.</sub></td>
<td width="50%"><img src="docs/assets/screens/silver.jpg" alt="Silver 테이블 적재 DQ 검사 결과 화면"><br><sub><b>4. 실버</b><br>검사 결과를 보고 관리자가 승인한 행만 Silver에 반영합니다.<br>시연 데이터는 1,000행 중 991행이 후보가 되고 9행이 격리됐습니다.</sub></td>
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

- 화면은 거의 안 바뀌고 서버는 자주 바뀐다고 생각해, React 화면은 Azure Static Web Apps에, ASP.NET Core API는 App Service에 따로 배포했습니다.<br>
  ㄴ 한쪽에서 배포를 진행하더라도 다른 한쪽은 영향 받지 않게 설계하였습니다.
- 로그인은 Microsoft Entra ID로 하고, 화면만 막으면 우회된다고 생각해 권한 검사는 서버 한 곳에서 하게 했습니다.<br>
  ㄴ Entra 설정이 없는 개발 환경에서는 역할을 고르는 개발용 로그인으로 동작하게 했습니다.
- 파일은 브라우저가 ADLS Gen2에 바로 올리게 했습니다.<br>API는 파일마다 사용자 위임 SAS 주소만 발급합니다.
- Fabric은 REST로 실행하고 SQL 분석 엔드포인트로 읽게 했습니다.<br>서버는 관리 ID로 접근하고, Fabric 오류 원문은 화면에 보여주지 않고 서버 로그에만 남깁니다.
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

**서버 없이 화면만 보기**

```bash
cd frontend
npm ci
npm run dev        # http://localhost:5173
```

로그인 화면에서 회원사 또는 관리자 로그인을 누르면 개발용 계정으로 들어갑니다.<br>Entra 값(`VITE_ENTRA_CLIENT_ID`, `VITE_ENTRA_TENANT_ID`)이 없을 때만 이렇게 동작하고, API 주소가 없으면 서버 데이터는 비어 있습니다.

**서버와 함께 보기**

```bash
cd backend
dotnet run --project src/Maps.Api     # 출력되는 주소를 확인합니다
```

`frontend/.env.development.local`에 `VITE_API_BASE_URL=<dotnet run이 출력한 주소>`를 넣고 화면을 다시 실행합니다.<br>연결 문자열이 없으면 개발 환경에서는 메모리 DB로 실행하고 Swagger UI가 열립니다.<br>서버가 허용하는 화면 주소는 기본 `http://localhost:5173`입니다.

파일 업로드, Fabric 실행, Teams 알림은 Azure 연결 설정이 있어야 동작합니다.<br>설정 이름과 연결 방법은 [`backend/README.md`](backend/README.md)에 있습니다.

**테스트**

```bash
cd frontend && node --test tests/*.test.mjs && npm run build:dev
cd backend && dotnet test
```

**브랜치와 배포**

기능마다 브랜치를 만들고 `develop`으로 PR을 열었습니다.<br>
`develop`에 push하면 화면과 서버가 개발계에 자동 배포되고,<br>릴리스 태그(`v*`)를 만들면 운영 레포로 복사되어 운영계에 배포하는 워크플로를 생각하였으나,<br>비용 관계상 진행하지 않고 워크플로만 구현해놓았습니다.
