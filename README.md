# MAPS 프론트엔드

Data Migration Workflow 화면 (React + TypeScript + Vite). 백엔드 · AI는 미구현이며 화면만 개발한다.

| 환경 | 브랜치 | 빌드 | 배포 |
|---|---|---|---|
| 개발계 | `develop` | `npm run build:dev` | Static Web Apps (DEV) |
| 운영계 | `main` | `npm run build:prod` | Static Web Apps (PROD) |

- 기준 화면: `reference/MAPS_mockup_v0.9.html` (화면설계서 v0.9)
- 환경 값: `.env.development` / `.env.production`
- 배포 시크릿: `AZURE_SWA_TOKEN_DEV`, `AZURE_SWA_TOKEN_PROD`

```bash
npm install
npm run dev
```
