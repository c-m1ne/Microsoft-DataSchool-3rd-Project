# Public standards used by the direct CSV preview

The API embeds the **13,159 eligible active public terms** from catalog
`public-standard-2025-11` and reference edition `maps-conversion-2026-11-11`.
The resource includes a reference ID, display label and aliases for each term.
Its SHA-256 is `06a90070a809a71791461aed5de78aa99db3919db34526a3d0084f8039bf00e4`.

Public Data Portal sources (licensing shown as unrestricted in the verified
source records, inspected 2026-11-19):

- [Public standards data 15156439](https://www.data.go.kr/data/15156439/fileData.do)
- [Public standards data 15156379](https://www.data.go.kr/data/15156379/fileData.do)
- [Public standards data 15156442](https://www.data.go.kr/data/15156442/fileData.do)

The direct CSV analysis feature uses this packaged edition, so the feature can
run without Azure AI Search, OpenAI or Fabric access. The API publishes the
edition in its response. This data does not grant project or customer approval.
