# Stage 12 physical review storage adapter

This is a backend-only sidecar and generation component for the existing logical Target confirmation. No existing Target document, API, storage configuration, or database schema is changed. No HTTP endpoint, automatic write, DI registration, or execution permission is added. The web integration must agree on the store and supply authenticated design evidence before calling the adapter. The active-target save now retains the receipt in the same trusted Target storage.

## Storage and integrity

`Stage12PhysicalReviewStore` reuses the existing conditional `IJsonObjectStore` writer and `IJsonObjectReader`. Writes default to disabled. The optional `Create(IConfiguration)` factory uses `Storage:AccountName`, `TargetStore:Container`, and `TargetStore:Prefix`; both `TargetStore:AllowWrites` and the independent `Stage12PhysicalReview:AllowWrites` must be true before it permits a write. Missing or invalid location settings return null. The factory performs no storage I/O. The proposed object key, relative to the agreed storage prefix, is:

```
customers/{customerId}/projects/{batchId}/target_physical_review/{targetVersion}/{targetDecisionId}.json
```

The document binds the confirmed Target revision, structure/document fingerprints, confirmation decision, customer and batch IDs, and fingerprints of the verified Source inventory and reviewed source-free Target set. It includes the physical columns, explicit single non-null PK, nullability, description, constants and user-specified load order. Structured FK metadata is rejected. This separate document uses .NET JSON serialization and an exact-byte SHA-256, not the Python Target structure digest. The server retains the receipt (relative object key and byte digest); the browser must not supply authority or the receipt.

Identical retries are idempotent when the writer implements the existing conditional creation contract. Changes to the approved physical review require a new Target revision. On read, the adapter verifies the current scope, digest, exact document form, current Target and supplied Source evidence before returning a `Stage12PhysicalSnapshot`. The type checks are a conservative physical type profile, not complete SQL or engine validation. Source-free evidence and per-file coverage must be resolved by the web owner from trusted metadata; an empty term ID alone does not prove a column is source-free. The evidence must also cover every empty-term column under the current logical confirmation contract. A valid physical review still does not authorize execution.

## Connection to the existing mapping adapter

`SaveForActiveTargetAsync` resolves the customer, active decision and confirmed Target from the server database and existing Target reader. It verifies the active decision and reads the physical document back before conditionally creating a separate immutable receipt at `customers/{customerId}/projects/{batchId}/target_physical_review_receipt/{targetVersion}/{targetDecisionId}.json`. It reads the receipt back and rechecks the active decision and batch before returning. An interrupted receipt write can be retried with the identical snapshot; a document without a receipt cannot be resumed. Concurrent revocation may leave orphan objects but downstream reads require the active confirmation. The receipt is a pin within trusted storage, not a signature or independent SQL audit anchor.

`PreparePinnedMappingInputAsync` resolves the current confirmed Target and retrieves the stored receipt without a browser-supplied path or hash, then delegates to `PrepareMappingInputAsync`, which revalidates the physical sidecar and calls `Stage12MappingInputBuilder.ReadAsync`. The latter still enforces the existing mapping authority, result and approval bindings. The current unconfigured authority remains fail-closed. No fabricated DQ evidence, ID strategy, or release is supplied. This method does not invoke a Python worker, publish a release, or write Gold.

## Backend-only generation

The physical document is an internal Stage 12-to-13 artifact, not a user-visible page, second review form, or new confirmation action. `Stage12PhysicalModelGenerator.Build` composes it from the confirmed logical Target and server-resolved facts from the existing design and mapping review. It uses confirmed names and IDs; explicit PK selection implies non-nullability, while missing non-PK nullability, physical type, description, constant, order or source-free evidence prevents generation. It never infers a PK from a suffix or invents a constant. Blockers identify missing evidence without including constant values. An incomplete result has no snapshot and cannot write a sidecar. `Prepared` denotes a composed candidate only, not store validation or execution approval.

`GenerateAndSaveAsync` resolves the active confirmation and invokes the immutable storage adapter only for complete evidence; the adapter still validates physical types and Source bindings. No execution authority is granted. No frontend imports or UI changes are required by these components.

## Remaining web integration

The server caller must authenticate the reviewer, check current preview identity and approval, independently resolve Source inventory and source-free evidence, validate scalar constant semantics and per-file coverage, call the active-target save and re-check the active confirmation. If an independent SQL-backed audit anchor is required for release, it remains separate from this storage receipt. The existing PK confirmation guard remains in place until the physical review can be persisted with the agreed confirmation/receipt workflow. The web owner must agree the path and configuration before enabling writes; do not expose the storage adapter directly as a browser request handler.

## Verification

Run the backend unit tests with an in-memory object store, then the full backend regression suite:

```powershell
dotnet test backend --configuration Release --filter "FullyQualifiedName~Stage12PhysicalReviewStoreTests|FullyQualifiedName~Stage12PhysicalModelGeneratorTests"
dotnet test backend --configuration Release
```

No Azure calls are needed for these tests. Tests cover interrupted receipt creation, identical retry, resume with a new read-only store, invalid receipt, revocation, and an unchanged fail-closed mapping authority. Cloud storage round trip, actual server caller, evidence collection and Stage 12–14 execution remain separate integration checks.
