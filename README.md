# MAPS (Data Migration Workflow) — DEV 레포

개발은 이 레포에서만 한다. 운영 레포는 릴리스 태그로 자동 생성되는 복사본이다.

```
개발 → push(develop) → 개발계 자동 배포
        └ 릴리스 태그 v* → 운영 레포(main)로 자동 복사 → 운영계 자동 배포
```

| 폴더 | 내용 | 상태 |
|---|---|---|
| `frontend/` | React + TS + Vite 화면 | 진행 중 |
| `backend/` | .NET API | 미구현 |
| `data/` | Microsoft Fabric | 미구현 |
| `ai/` | Azure OpenAI · AI Search | 미구현 |
| `infra/` | Azure 리소스 정의 (dev/prod) | 예정 |
| `release/` | 운영 레포로 복사되는 배포 워크플로 · README | |
| `reference/` | 기준 목업 · 아키텍처 (v0.9) | |
| `obsidian/` | 개발 정리 노트 | |

| 환경 | 시크릿 | 위치 |
|---|---|---|
| 개발계 배포 | `AZURE_FRONT_TOKEN_DEV` | DEV 레포 |
| 운영 레포 푸시 | `PROD_REPO_TOKEN` | DEV 레포 |
| 운영계 배포 | `AZURE_FRONT_TOKEN_PROD` | PROD 레포 |

프론트 실행: `cd frontend && npm install && npm run dev`

## Contribution workflow

Create a feature branch for each change, open a pull request targeting `develop`, and request review before merging.
