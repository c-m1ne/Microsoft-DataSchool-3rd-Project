# MAPS DB 스키마 초안 v0.1

> 기준일: 2026-11-04 · 기준 자료: 화면설계서 v0.9, 프론트 `frontend/src/data/types.ts`

## 목차
1. 개요
2. 관계도
3. 테이블 정의
4. 데이터 보관 위치
5. 미정 사항
6. 다음 작업

## 1. 개요
웹 서비스가 직접 저장하는 **운영 데이터**(회원사 · 배치 · 파일 · 단계 상태 · 결정 이력 · 알림 등)의 테이블 초안이다. 원본 데이터와 Bronze · Silver · Gold 테이블은 Fabric(OneLake)에 있고 이 DB에 넣지 않는다.

| 항목 | 내용 |
|---|---|
| DB 종류 | 미정. 개발 중에는 **Azure SQL Database**로 가정하고 아래 자료형을 쓴다 (설계서 미결: 운영 DB 종류) |
| 키 | 문자열 대신 `UNIQUEIDENTIFIER`(GUID) 기본 키 |
| 시각 | `DATETIME2` UTC로 저장, 화면에서 한국 시각으로 표시 |
| 삭제 | 회원사 삭제는 실제 삭제, 그 밖의 기록(결정 이력 · 알림)은 삭제하지 않는다 |
| 비밀번호 | 원문은 저장하지 않고 PBKDF2 해시 + salt만 저장 |

## 2. 관계도
```mermaid
erDiagram
  Company ||--o{ CompanyContact : has
  Company ||--o{ CompanyTeam : has
  Company ||--o| CompanyPassword : has
  CompanyTeam ||--o{ Batch : "uploads"
  Batch ||--o{ BatchFile : contains
  Batch ||--o{ BatchStage : "7 stages"
  Batch ||--o{ Decision : records
  Batch ||--o{ Notification : notifies
  Batch ||--o{ Task : runs
  Batch ||--o{ MappingDecision : maps
  Batch ||--o{ DqReviewDecision : reviews
```

## 3. 테이블 정의

### 3.1. 회원사 (ADM-001)
| 테이블 | 컬럼 | 형식 | 설명 |
|---|---|---|---|
| `Company` | `Id` | GUID PK | |
| | `Name` | NVARCHAR(100) UNIQUE | 회사명 (중복 불가) |
| | `BizNo` | VARCHAR(12) NULL | 사업자번호 `000-00-00000` |
| | `Industry` | NVARCHAR(20) | 금융 · 보험 · 의료 · 교육 · 유통 · 화장품 · 공공 · 기타 |
| | `Status` | NVARCHAR(10) | 활성 · 계약 대기 · 중지 · 종료 |
| | `Memo` | NVARCHAR(500) | |
| | `Archived` | BIT | 보관함 여부 |
| | `ContractStart` · `ContractEnd` | DATE NULL | 종료일은 시작일 이후 |
| | `Retention` | NVARCHAR(20) | 마이그레이션 직후 삭제 · 완료 후 30일 · 완료 후 90일 · 계약 종료 시 |
| | `Consent` | BIT | 개인정보 처리 위탁 동의 |
| | `UpdatedAt` | DATETIME2 | |
| `CompanyContact` | `Id` · `CompanyId` FK | | 담당자 |
| | `Name` · `Role` · `Email` · `Tel` | NVARCHAR | 이름 필수, 이메일 형식 검사 |
| `CompanyTeam` | `Id` · `CompanyId` FK | | 팀 및 브랜드 (데이터 등록에서 고르는 단위) |
| | `Name` · `Owner` · `Description` | NVARCHAR | |
| `CompanyPassword` | `CompanyId` PK/FK | | 내려받기 비밀번호 |
| | `Hash` · `Salt` | VARBINARY | PBKDF2 |
| | `Iterations` | INT | |
| | `SetAt` | DATETIME2 | 설정 · 변경일 |
| | `FailedCount` | INT | 5회 틀리면 잠금 |
| | `LockedUntil` | DATETIME2 NULL | 잠금 해제 절차는 미정 |

### 3.2. 배치와 파일 (SCR-004 · 005)
| 테이블 | 컬럼 | 형식 | 설명 |
|---|---|---|---|
| `Batch` | `Id` | GUID PK | |
| | `RunId` | VARCHAR(30) UNIQUE | 예: `MIG-20261104-001` |
| | `CompanyTeamId` | GUID FK | 선택한 회원사 › 팀 |
| | `CreatedBy` | NVARCHAR(100) | 요청사 사용자 |
| | `CreatedAt` · `StartedAt` | DATETIME2 | |
| | `SubmittedAt` | DATETIME2 NULL | 요청사 제출 |
| | `ReviewedAt` | DATETIME2 NULL | 관리자 적재 확인 |
| | `FinishedAt` | DATETIME2 NULL | 마이그레이션 종료 |
| | `Domain` | NVARCHAR(20) NULL | 분야별 에이전트 (금융 등) |
| `BatchFile` | `Id` · `BatchId` FK | | |
| | `Name` | NVARCHAR(260) | |
| | `Format` | VARCHAR(10) | CSV · XLSX · JSON · TXT · ZIP |
| | `SizeBytes` | BIGINT | |
| | `BlobPath` | NVARCHAR(500) | 업로드 위치 |
| | `Status` | NVARCHAR(10) | 확인 완료 · 오류 |
| | `ErrorNote` | NVARCHAR(300) NULL | 오류 문구 |
| `BatchStage` | `BatchId` FK · `Stage` (1~7) | PK | 7단계 상태 |
| | `State` | NVARCHAR(10) | done · now · run · err · next |
| | `CompletedAt` | DATETIME2 NULL | |
| | `FabricRunId` | VARCHAR(100) NULL | Fabric 작업 ID (자동 단계) |
| | `Summary` | NVARCHAR(MAX) | 타일에 보이는 값(JSON) |

### 3.3. 결정과 이력 (SCR-008 · 009 · 010 · 011)
| 테이블 | 컬럼 | 형식 | 설명 |
|---|---|---|---|
| `Decision` | `Id` · `BatchId` FK | | **결정 이력** (누가 · 언제 · 무엇) |
| | `At` | DATETIME2 | |
| | `Stage` | NVARCHAR(20) | 데이터 등록 · Bronze 적재 · DQ 리뷰 · AI 매핑 · Gold 등 |
| | `Action` | NVARCHAR(30) | 승인 · 반려 · 되돌림 · 적재 확인 · 제출 · 내보내기 · 내려받기 · Teams 알림 등 |
| | `Target` | NVARCHAR(300) | |
| | `Actor` | NVARCHAR(100) | 결정자 |
| | `Note` | NVARCHAR(300) NULL | |
| | `RevertedByDecisionId` | GUID NULL | 되돌린 결정은 지우지 않고 연결 |
| `DqReviewDecision` | `BatchId` · `FileId` | PK | 파일별 Silver 반영 · 반려 |
| | `Decision` | NVARCHAR(10) | silver · reject |
| | `DecisionId` | GUID FK | 결정 이력과 연결 |
| `MappingDecision` | `BatchId` · `TargetId` | PK | 컬럼별 승인 · 반려 |
| | `SourceColumn` | NVARCHAR(128) NULL | 원본에 맞는 컬럼 없으면 NULL(비워 둠) |
| | `Decision` | NVARCHAR(10) | approve · reject |
| | `Confidence` | DECIMAL(3,2) | 추천 신뢰도 (기준 · 가중치는 설정값) |
| | `DecisionId` | GUID FK | 일괄 승인도 되돌릴 수 있게 연결 |

### 3.4. 작업과 알림 (CMN-007 · SCR-012 · 013)
| 테이블 | 컬럼 | 형식 | 설명 |
|---|---|---|---|
| `Task` | `Id` · `BatchId` FK | | 3초 넘는 작업 |
| | `Kind` | NVARCHAR(30) | Bronze 적재 · 프로파일링 · DQ 검사 · Gold 반영 · 내보내기 · 내려받기 · 삭제 |
| | `State` | NVARCHAR(10) | 대기 · 진행 · 완료 · 오류 |
| | `Percent` | TINYINT | 끝나기 전까지 최대 99 |
| | `Detail` | NVARCHAR(MAX) | 항목별 진행(JSON) |
| | `StartedAt` · `FinishedAt` | DATETIME2 | |
| `Notification` | `Id` · `BatchId` FK NULL | | 알림 기록 |
| | `Kind` | NVARCHAR(20) | 화면 알림 · Teams |
| | `Target` | NVARCHAR(20) | admin · requester |
| | `Title` · `Detail` · `Path` | NVARCHAR | 헤더 알림에 보이는 값 |
| | `SentAt` · `ReadAt` | DATETIME2 | |
| `RoleRequest` | `Id` · `UserId` · `RequestedAt` · `Status` | | 조회자의 권한 요청 |

## 4. 데이터 보관 위치
| 데이터 | 위치 | 이유 |
|---|---|---|
| 회원사 · 배치 · 결정 이력 · 작업 · 알림 | 위 SQL Database | 웹 서비스 운영 데이터 |
| 업로드 원본 파일 | Blob Storage | SAS URL로 브라우저가 직접 업로드 |
| Bronze · Silver · Gold · 격리 데이터 | Fabric Lakehouse(OneLake) | 데이터 팀 영역 (미구현) |
| 비밀 값(연결 문자열 등) | Key Vault | 코드에 두지 않는다 |

## 5. 미정 사항
| 항목 | 현재 가정 | 결정이 필요한 곳 |
|---|---|---|
| 운영 DB 종류 | Azure SQL Database | PM팀 · 데이터 팀 |
| 비밀번호 잠금 해제 절차 | 관리자가 회원사 관리에서 확인 (화면 문구 기준) | PM팀 |
| 삭제 후 보관 기간 | 미정 (회원사별 `Retention`만 저장) | PM팀 · 데이터 팀 |
| 가림 해제를 결정 이력에 남길지 | 남기지 않음 | PM팀 |
| 신뢰도 기준 0.85 · 가중치 50/30/20 | 설정 테이블로 분리 예정 (`Setting`) | 실제 데이터로 조정 |
| 격리 데이터 보관 · 삭제 | 미정 (설계서 미결 22번) | 회원사 협의 |

## 6. 다음 작업
| 순서 | 작업 |
|---|---|
| 1 | 이 초안과 `docs/api/openapi.yaml` 확인 후 수정 |
| 2 | `backend/`에 ASP.NET Core 골격 · EF Core 모델 · 권한 정책 작성 |
| 3 | Fabric · AI 인터페이스의 모의 구현(개발계 전용) |
| 4 | 프론트 `DataProvider`를 API 호출 구현으로 교체 |
