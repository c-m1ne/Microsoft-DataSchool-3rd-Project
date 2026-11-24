# Stage 12 mapping export adapter

## Scope

The adapter projects the DEV backend's existing confirmed Target, versioned result and active approval ledger into the keyword arguments of the AI pipeline's `prepare_mapping_export` function. It is not a new page, a public endpoint, a storage writer or an execution gate. The Excel producer remains in the AI package. Existing recommendation and approval endpoints are unchanged.

## Server-side invocation

`Stage12MappingInputBuilder.ReadAsync` checks the current `IMappingAuthority`, reads the active Target and the registered result through the existing verifiers, then reads non-reverted mapping decisions from the database. If the authority is not configured, it fails closed. It accepts a complete pinned Source inventory and persisted physical review from a trusted server provider. The present Target document alone does not contain these physical fields. Do not bind these parameters to arbitrary browser requests.

The returned dictionary has the exact keyword names consumed by the AI exporter: `source_columns`, `physical_target_rows`, `reviewed_mapping_rows`, `generation_rules`, `execution_order`, `manifest`, `mapping_version`, `target_approval_decision_id`, `id_generation_strategy`. Serialize it without changing dictionary key casing. Pass it to the AI function in the approved existing worker/call path; the web integration owns invocation, download, storage and delivery. No transport process or deployment configuration is added by this adapter.

- Stable Source/Target IDs are resolved to physical names using trusted metadata rather than guessed from display labels.
- Physical rows must cover the entire confirmed Target, with one non-nullable PK per table. The saved user order is preserved without relationship dependency checks. Legacy relationship flags and references are omitted from the AI input projection; ordinary columns are retained.
- Approved mappings and rule strings are preserved. Explicit approved exclusion is distinct from rejection or a missing decision, which is held.
- A reviewed CUSTOMER_MATCH operation is passed only to the AI preparation function, which omits it from its delivered mapping rows and reports unresolved coverage. Do not treat the intermediate dictionary as the engine package.
- The existing AI exporter recognizes an unmapped, user-selected _ID PK as GENERATE_ID. A missing agreed engine ID policy remains HOLD. A constant requires a source-table binding and an approved actual scalar value from the physical review; never invent a source column or business value.
- The current DEV authority provides one result binding. Approvals for other result revisions are rejected; a verified multi-result authority is required before supporting a mixed-result snapshot.
- The adapter never creates Silver, DQ, registry or approval snapshot references. The exporter marks absent references and execution authority as blockers.

## Outstanding integration

The server still needs to persist and read the physical Target review (including PK, constants and load order) with its own integrity and authorization checks. A trusted caller must verify the completeness and revision of the Source inventory and physical snapshot. The adapter checks their identity and structural consistency, not their storage provenance. The existing logical Target confirmation schema is deliberately unchanged. The caller must obtain an immutable approval snapshot and re-check authority at publication; this read-only adapter is not a transactional release.

No actual ID, constant, Gold row or engine execution is produced by this DEV adapter. The AI package outputs Excel review bytes and a blocked-by-default machine package. Consumer agreement on source-free generation, ID retry stability, rule semantics and DQ/Silver pinning remains necessary.

## Verification

Run `dotnet test backend --configuration Release --filter FullyQualifiedName~Stage12MappingInputBuilderTests`, followed by the full backend regression suite, before enabling any caller. Then exercise the server-to-AI serialization and the existing Python export tests using synthetic data. No Azure calls are required for the unit tests. Do not enable storage writes or merge backend changes into an auto-deploying branch without deployment authorization.
