# Target confirmation: internal key selection

The existing Target confirmation action optionally sends `primaryKeyColumnId` for each table. No extra user interface or review action is introduced. The field is the ID of a column in that exact reviewed table, not a guessed name or an ID suffix. The existing logical structure and Python-compatible structure fingerprint are unchanged.

The existing GET Target state advertises `supportsDesignSelection` only when the configured Target store supports writing the selection. Clients must keep the original PK confirmation guard if this capability is absent or false. A server that cannot persist the selection refuses a selected-key confirmation instead of discarding the key.

## Storage and retry

The backend conditionally creates an internal selection document in the existing Target store before the logical confirmation chain:

```text
customers/{customerId}/projects/{batchId}/target_design_selection/{targetVersion}.json
```

Its scope, revision, logical structure fingerprint and ordered table/column selections are bound to the confirmation decision ID. The decision ID for a selection-bound confirmation is a deterministic version-8 UUID derived from SHA-256 of the serialized selection document (with the UUID version and variant bits set). This distinguishes it from a legacy random confirmation ID and makes identical retries stable after an interrupted object write. Missing or changed selection documents for these decisions fail verification. Changing or dropping a selection on an already confirmed request is rejected. A legacy logical-only request retains its existing confirmation behavior and does not create a selection document.

The document does not carry a load-order decision, physical type length, constant value, DQ evidence, or execution permission. The existing Target store write configuration is unchanged. The new document and the physical review artifacts are not returned by the existing Target status API.

## Stage 12 consumption

The physical model generator reads the selection using the current confirmed Target and verifies its binding. If present, it supplies the persisted PK flag for each column and rejects conflicting key evidence. A table without a selected key still cannot produce a complete physical model. Legacy confirmed Targets without a stored selection require separately verified key evidence.

All other physical evidence, Source inventory, approved constants, explicit load order and the existing mapping authority remain required. This change does not invoke a worker automatically, enable the physical review write setting, or run Gold.

## Verification

The backend integration tests exercise the existing confirmation API with the real Target storage adapter and an in-memory object store, an interrupted confirmation write, stable retry, changed or omitted key, invalid selection, disabled writes, missing or changed selection bytes, and physical generator consumption. The frontend test checks capability gating, request serialization and stale key rejection. Actual Azure storage and deployment require separate verification.

## Physical design metadata

The existing reviewed design now also retains the physical type and logical label for each column, bound to the same preview column ID. The logical confirm structure remains unchanged. Clients send `physicalDataType` and `logicalLabel` only when the server advertises `supportsDesignMetadata`. The server validates complete coverage within each submitted table and type compatibility with the logical contract. Decimal synonyms are normalized to DECIMAL with their specified precision and scale (a one-argument decimal declaration has scale zero). Invalid sizes, incompatible types and partial metadata are rejected.

The selection document's optional column array is included in its existing decision binding. For PK-only documents the optional field is omitted, preserving their original serialization. An identical confirmation request retains its identity; changed or removed physical metadata changes that identity.

The physical model generator consumes the stored type, rejects a conflicting supplied type, and uses the reviewed logical label as DESCRIPTION when no separately verified description is supplied. A label is not a verified business definition. This does not infer Target nullability from Source nullability or convert the UI's required/display flags into database constraints. Non-PK nullability, reviewed constants, approved load order and verified Source evidence remain necessary. No new user interface, automatic worker invocation, or storage configuration change is introduced.

Regression coverage includes physical type/label serialization, capability gating, missing/invalid metadata, legacy PK-only documents, conflicting metadata on retries, type normalization, and blocking incomplete nullability before generation.
