# DEV 공개 표준사전 API

관리자와 조회자는 `GET /api/ai/public-standards?query=...`로 공개 사전을 검색하고 `POST /api/ai/public-standards/explain`에 `{"query":"..."}`를 보내 공개 용어 설명을 요청할 수 있습니다.

앞 답변의 용어로 대화를 이어가려면 `POST /api/ai/public-standards/follow-up`에 `kind`(`summarize` 또는 `compare`)와 답변 출처의 `id`, `version` 쌍을 최대 다섯 개 보냅니다. 서버는 같은 판본의 공개 항목 전체를 다시 확인해 답변에 사용합니다. 항목을 재확인할 수 없으면 빈 답변을 반환하고 모델을 호출하지 않습니다. 후속 질문의 지시문은 서버에서 정하며 이전 모델 답변과 대화 원문은 모델에 전달하지 않습니다.

DEV 백엔드의 App Service 환경 설정에서 아래 키를 구성합니다. 값은 승인된 환경 인벤토리에서 가져옵니다. 앱 서비스의 관리 ID에는 지정 인덱스 범위의 Search Index Data Reader와 지정 OpenAI 리소스 범위의 Cognitive Services OpenAI User 권한이 필요합니다.

| App Service 설정 | 입력 형식 |
|---|---|
| `Ai__SearchEndpoint` | `https://<search-service>.search.windows.net/` |
| `Ai__SearchIndex` | 승인된 공개 표준 인덱스 이름 |
| `Ai__OpenAiEndpoint` | `https://<openai-resource>.openai.azure.com/` |
| `Ai__OpenAiDeployment` | 해당 리소스의 Responses 지원 배포 이름 |

호스트, 인덱스 및 배포 식별자는 환경 설정에서 관리합니다. 인증은 Microsoft Entra ID와 관리 ID를 사용합니다.

DEV 적용 승인 후 기존 관리 ID와 역할 할당을 유지하고 네 키를 App Service 환경 설정에 입력합니다.
공개사전 API는 App Service에서 시스템 할당 관리 ID를 사용합니다. 개발 PC는 로컬 Entra 자격 증명으로 검색을 검증할 수 있습니다.
DEV에서 기존 로그인으로 공개 용어 검색을 검증한 뒤, 승인된 최소 모델 요청으로 Responses 응답과 근거를 확인합니다.
검증 기록에는 HTTP 상태와 성공 여부만 남깁니다.

Azure AI Search의 라이선스 확인이 끝난 활성 공개 항목만 조회합니다. OpenAI에는 선택된 공개 사전 항목만 전달하고, 검색어 및 회원사 배치 데이터는 전달에서 제외합니다. 모델 설명은 검토 참고용입니다.
