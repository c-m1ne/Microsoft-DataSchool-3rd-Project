# Stage 12 physical review storage adapter

This is a backend-only sidecar and generation component for the existing logical Target confirmation. No existing Target document, API, storage configuration, or database schema is changed. The existing backend-only preparation endpoint invokes the adapter after verifying the current Target and mapping evidence. It does not initiate mapping execution. The physical document and receipt may be stored in the configured OneLake Files location; logical Target confirmation remains in ADLS.

## Storage and integrity

`Stage12PhysicalReviewStore` reuses the existing conditional `IJsonObjectStore` writer and `IJsonObjectReader`. Writes default to disabled. The optional `Create(IConfiguration)` factory uses `Storage:AccountName`, `TargetStore:Container`, and `TargetStore:Prefix`; both `TargetStore:AllowWrites` and the independent `Stage12PhysicalReview:AllowWrites` must be true before it permits a write. Missing or invalid location settings return null. The factory performs no storage I/O. For backward compatibility, ADLS remains the default when the physical review backend is not specified. To deliver only the physical Target model to Fabric, select `Stage12PhysicalReview:Backend=onelake`. The backend reuses the existing `MappingResultStore:Backend=onelake`, `MappingResultStore:OneLake:WorkspaceId`, `MappingResultStore:OneLake:LakehouseId`, optional `MappingResultStore:OneLake:BlobEndpoint`, and `MappingResultStore:Prefix` settings. No new resource is needed. The independent `Stage12PhysicalReview:AllowWrites` switch controls physical Target writes to OneLake; neither mapping-result writes nor ADLS Target writes are enabled by this option. Invalid OneLake configuration fails closed rather than falling back to ADLS.

The object key, relative to the configured storage prefix, is:

```
customers/{customerId}/projects/{batchId}/target_physical_review/{targetVersion}/{targetDecisionId}.json
```

The document binds the confirmed Target revision, structure/document fingerprints, confirmation decision, customer and batch IDs, and fingerprints of the verified Source inventory and reviewed source-free Target set. It includes the physical columns, explicit single non-null PK, nullability, description, constants and user-specified load order. Structured FK metadata is rejected. This separate document uses .NET JSON serialization and an exact-byte SHA-256, not the Python Target structure digest. The server retains the receipt (relative object key and byte digest); the browser must not supply authority or the receipt.

Identical retries are idempotent when the writer implements the existing conditional creation contract. Changes to the approved physical review require a new Target revision. On read, the adapter verifies the current scope, digest, exact document form, current Target and supplied Source evidence before returning a `Stage12PhysicalSnapshot`. The type checks are a conservative physical type profile, not complete SQL or engine validation. Source-free evidence and per-file coverage must be resolved by the web owner from trusted metadata; an empty term ID alone does not prove a column is source-free. The evidence must also cover every empty-term column under the current logical confirmation contract. A valid physical review still does not authorize execution.

For OneLake the full path is `<workspace GUID>/<lakehouse GUID>/Files/<configured prefix>/customers/<customer ID>/projects/<batch ID>/target_physical_review/<Target version>/<decision ID>.json` on the configured Fabric Blob endpoint. The receipt is stored under the sibling `target_physical_review_receipt` directory. The delivered document uses the existing `maps-stage12-physical-review-1` schema, not an executable Stage 13 mapping contract. It contains Target model metadata only (including reviewed constants and table order), not mapping rule rows or source data. The consumer must resolve the active confirmation and verify the receipt; the presence of a JSON object alone is not an execution release.

## Connection to the existing mapping adapter

`SaveForActiveTargetAsync` resolves the customer, active decision and confirmed Target from the server database and existing Target reader. It verifies the active decision and reads the physical document back before conditionally creating a separate immutable receipt at `customers/{customerId}/projects/{batchId}/target_physical_review_receipt/{targetVersion}/{targetDecisionId}.json`. It reads the receipt back and rechecks the active decision and batch before returning. An interrupted receipt write can be retried with the identical snapshot; a document without a receipt cannot be resumed. Concurrent revocation may leave orphan objects but downstream reads require the active confirmation. The receipt is a pin within trusted storage, not a signature or independent SQL audit anchor.

`PreparePinnedMappingInputAsync` resolves the current confirmed Target and retrieves the stored receipt without a browser-supplied path or hash, then delegates to `PrepareMappingInputAsync`, which revalidates the physical sidecar and calls `Stage12MappingInputBuilder.ReadAsync`. The latter still enforces the existing mapping authority, result and approval bindings. The current unconfigured authority remains fail-closed. No fabricated DQ evidence, ID strategy, or release is supplied. This method does not invoke a Python worker, publish a release, or write Gold.

## Backend-only generation

The physical document is an internal Stage 12-to-13 artifact, not a user-visible page, second review form, or new confirmation action. `Stage12PhysicalModelGenerator.Build` composes it from the confirmed logical Target and server-resolved facts from the existing design and mapping review. It uses confirmed names and IDs; explicit PK selection implies non-nullability, while missing physical type, description, constant, order or source-free evidence prevents generation. The existing preparation profile uses nullable Y for non-key columns when no explicit constraint is available; PK is non-null. It never infers a PK from a suffix or invents a constant. Blockers identify missing evidence without including constant values. An incomplete result has no snapshot and cannot write a sidecar. `Prepared` denotes a composed candidate only, not store validation or execution approval.

`GenerateAndSaveAsync` resolves the active confirmation and invokes the immutable storage adapter only for complete evidence; the adapter still validates physical types and Source bindings. No execution authority is granted. No frontend imports or UI changes are required by these components.

## Remaining web integration

The server caller must authenticate the reviewer, check current preview identity and approval, independently resolve Source inventory and source-free evidence, validate scalar constant semantics and per-file coverage, call the active-target save and re-check the active confirmation. If an independent SQL-backed audit anchor is required for release, it remains separate from this storage receipt. The web owner must agree the OneLake location and configuration with the receiving data pipeline before enabling writes. The existing admin-only `POST /api/batches/{batchId}/mapping/stage12/prepare-physical` preparation path returns 204 only after document and receipt storage and verification. Its configured authority and confirmed policy evidence are still required. The endpoint does not return the JSON to a browser, trigger the mapping engine, or write Gold.

## Verification

Run the backend unit tests with an in-memory object store, then the full backend regression suite:

```powershell
dotnet test backend --configuration Release --filter "FullyQualifiedName~Stage12PhysicalReviewStoreTests|FullyQualifiedName~Stage12PhysicalModelGeneratorTests"
dotnet test backend --configuration Release
```

No Azure calls are needed for these tests. Tests cover interrupted receipt creation, identical retry, resume with a new read-only store, invalid receipt, revocation, and an unchanged fail-closed mapping authority. The separate delivery-store integration test checks that physical Target JSON and receipt are written only to the selected delivery store, leaving logical Target and recommendation storage unchanged. Configuration tests verify the OneLake Files location and fail-closed write gate without calling Azure. Real OneLake authorization, conditional creation and read-back remain unverified until an approved live storage test. Consumer format compatibility and mapping/Gold execution belong to the receiving pipeline.

## Target-only delivery to OneLake

The Target-only handoff is separate from the mapping-review preparation above. When the optional `Stage12TargetDelivery:AllowWrites` switch is true, the existing Target confirmation calls the delivery service after saving the logical confirmation in SQL. A failure does not undo or misreport that confirmation: the additive response field `targetDelivery` reports `stored` or `hold` and a reason code. Identical confirmation retries repeat the delivery; an authorized backend operator can also retry `POST /api/batches/{batchId}/target/publish-model` with no request body. No new user screen or execution endpoint is introduced.

This service uses the explicitly configured OneLake location (the existing `Stage12PhysicalReview:Backend=onelake` and `MappingResultStore:Backend=onelake` location settings). Its write switch is independent of physical mapping-review writes and recommendation writes. Both default to their existing settings; enabling this feature does not enable either of them.

Relative to the configured Lakehouse Files prefix:

```text
customers/{customerId}/projects/{batchId}/target_model/{targetVersion}/{targetDecisionId}.json
customers/{customerId}/projects/{batchId}/target_model_receipt/{targetVersion}/{targetDecisionId}.json
```

The model schema `maps-target-model-delivery-1` contains verified confirmation identity and fingerprints, tables in confirmed design order, physical column names/types, PK, nullability, reviewed label as description, and term IDs. Explicit load order and constant choices are preserved if present. A single table has a unique order; unspecified multi-table load order and missing constants remain null. These are design metadata, not mapping approvals. The document and receipt both set `executionAllowed=false`.

The service verifies the active Target and its stored design selections, conditionally writes immutable JSON, compares the returned bytes, saves a SHA-256 receipt and verifies it, and rechecks the active confirmation. A missing or revoked confirmation cannot be published. Previously delivered objects are retained and must not be treated as current after revocation; the consumer must check current SQL confirmation identity. The receipt is not a release authorization. No mapping authority, source data, mapping rules, pipeline execution request, or Gold operation is used by this Target-only delivery.

The receiving team's JSON schema acceptance and live OneLake permissions/write/read-back are separate checks. The existing engine's executable package contract is not claimed to be compatible with this metadata document.
