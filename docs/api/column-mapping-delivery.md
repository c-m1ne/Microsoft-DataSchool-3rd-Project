# Column mapping delivery contract

The additional `maps-column-mapping-delivery-1` object projects the current server-verified review snapshot without changing the existing Target artifacts. It is not a Stage 13 execution release. Existing single-file scope, Source schema, Target, review and DQ checks remain in effect.

| Field | Contract |
| --- | --- |
| customerId, batchId | Application database company and batch IDs; match trusted execution scope. |
| targetRef | Exact Target version, decision ID, both logical fingerprints, combined Target object key and byte SHA-256. targetModelId remains null until agreed. |
| mappingRef | mappingRevision is SHA-256 of the exact UTF-8 web review snapshot serialization; mappingResultVersion/Fingerprint identify the verified result. mappingReleaseId is null until separately activated. |
| source | Source system/table, file ID, exact registry schema ID/hash and revision. sourceFile is null. |
| linkKey / linkScope | Composite targetTableId and targetColumnId within targetVersion; cross-version ID stability is not guaranteed. Names must also match the referenced Target. |
| mappings | Non-excluded links; mappingId identifies the persisted rule row, not a release. Exclusions and rejected review coverage remain in the existing combined artifact. |
| transform | Explicit COPY can project identity; structured FORMAT can project parse_date/parse_timestamp and sourceFormat. Unknown or unsupported arguments remain unresolved, never defaulted to identity. |
| executionAllowed | Always false; only separate trusted release activation and independent engine checks permit execution. |

Code mappings, entity integration, key policy, type inference fingerprint, domain rules, constant formats and FK/relationships are out of scope. Consumers must reject unresolved transforms and independently check required Target coverage, physical types, Silver/DQ and authorization.

## Fingerprints and vocabulary

- structureFingerprint: lowercase SHA-256 of the UTF-8 canonical logical Target structure, including version, ordered tables/columns, table ID/name, column ID/name/logical type/term ID. Sorted keys, compact JSON, Unicode not ASCII escaped, array order preserved.
- targetFingerprint: SHA-256 of the canonical confirmed Target document, including scope, version, status, structure, structure fingerprint, parent and decision ID. Neither is the hash of the physical delivery JSON; targetModelSha256 pins its exact bytes.
- Current design validation accepts STRING, TEXT, VARCHAR(n/MAX), NVARCHAR(n/MAX), CHAR(n), NCHAR(n), INT, INTEGER, BIGINT, SMALLINT, TINYINT, LONG, DECIMAL(p,s), DOUBLE, FLOAT, REAL, DATE, DATETIME, DATETIME2, DATETIME2(p), TIMESTAMP, BIT, BOOLEAN, BOOL. NUMERIC/NUMBER decimal spellings normalize to DECIMAL. Length limits: 8000 for CHAR/VARCHAR, 4000 for NCHAR/NVARCHAR; precision 1–38, scale 0–precision; DATETIME2 precision 0–7. Engine compatibility is separate.
- Delivered key values: PK or empty string, one selected PK per table; nullable N for PK, Y otherwise. Physical names match ASCII [A-Za-z_][A-Za-z0-9_]{0,127} and are unique ignoring case. termId identifies a registered standard term; empty means no registered binding, not necessarily Source-free.

## Storage

Under the configured existing OneLake Files prefix:

- `customers/{customerId}/projects/{batchId}/target_model/{targetVersion}/{targetDecisionId}/mapping-{mappingRevision}.json`
- `customers/{customerId}/projects/{batchId}/column_mapping/{targetVersion}/{targetDecisionId}/mapping-{mappingRevision}.json`
- `customers/{customerId}/projects/{batchId}/column_mapping_receipt/{targetVersion}/{targetDecisionId}/mapping-{mappingRevision}.json`

Immutable bytes and the receipt are reread, with current review/Target authority checks between writes. The receipt pins both object keys and byte digests. Consumers must use an exact trusted receipt, validate both hashes, scope, Target revision, decision, IDs and names. Do not select a latest folder or treat a receipt as approval. The existing mapped-delivery endpoint and post-mapping decision hook publish the projection after complete review. No Fabric run, release activation or Gold write is triggered.
