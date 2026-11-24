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
