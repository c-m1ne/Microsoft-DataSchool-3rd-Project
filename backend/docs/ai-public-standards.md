# DEV 공개 표준사전 API

관리자와 조회자는 `GET /api/ai/public-standards?query=...`로 공개 사전을 검색하고 `POST /api/ai/public-standards/explain`에 `{"query":"..."}`를 보내 공개 용어 설명을 요청할 수 있습니다.

DEV 백엔드 앱 설정에는 아래 값을 사용합니다. 앱 서비스의 관리 ID는 해당 검색 인덱스의 Search Index Data Reader와 OpenAI 리소스의 Cognitive Services OpenAI User 권한이 필요합니다.

| App Service 설정 | DEV 값 |
|---|---|
| `Ai__SearchEndpoint` | `https://maps-ai-search-dev.search.windows.net/` |
| `Ai__SearchIndex` | `maps-standard-dictionary-v1` |
| `Ai__OpenAiEndpoint` | `https://maps-ai-openai-dev.openai.azure.com/` |
| `Ai__OpenAiDeployment` | `maps-standardization-dev` |

Azure AI Search의 라이선스 확인이 끝난 활성 공개 항목만 조회합니다. OpenAI에는 선택된 공개 사전 항목만 전달하고, 검색어 및 회원사 배치 데이터는 전달에서 제외합니다. 모델 설명은 검토 참고용입니다.
