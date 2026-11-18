# Customer reference uploads

These opt-in APIs upload customer metadata or business concepts to an existing
Azure Blob/ADLS Gen2 account independently of raw CSV/Fabric ingestion. Original
bytes remain in object storage; the API does not parse or infer their meaning.

All routes are under `/api/batches/{batchId}/ai-materials`:

| Method and suffix | Behavior |
| --- | --- |
| `POST /` | Register an immutable ticket and issue a short-lived, HTTPS, single-object upload URL. |
| `POST /{uploadId}/complete` | Verify stored size, conditionally read and hash the exact ETag, then persist an immutable completion receipt. |
| `GET /{uploadId}` | Return pending/completed status and, when completed, an AI notification. |
| `GET /{uploadId}/receipt` | Return the stored receipt for an authorized AI integration. Admin only. |

`GET /api/ai-materials/batches?companyId=...` lists up to 100 recent batches for
the selected company. Requester sees only its own batches; Admin sees that company's
batches. The UI requires an explicit batch choice and does not select the globally
active batch or create a new batch during reference upload. Listing reads no files.

Registration accepts `requestId` (nonempty UUID used as the upload ID),
`materialKind` (`customer_metadata` or `business_concept`), `format` (`csv`,
`json`, `xlsx`), and `size` (1 through 5 MiB). No column heading, template or
business structure is required. Reusing a request ID with changed metadata
conflicts. The upload object name is server-generated; the client cannot choose
arbitrary storage URLs or paths.

The response contains `uploadId`, `status`, `uploadUrl`, `expiresAt`,
`notification`, and `processingStarted`. Upload URLs are issued only while
pending and are not stored in completion receipts. Responses use `no-store`.
The completion body does not accept a client hash, ETag, path, or completed flag.

Admin may register, complete and inspect uploads. Requester may access those
operations only for a batch whose nonempty `CreatedBy` matches its authenticated
name. Viewer cannot upload. The existing authentication configuration and global
Admin authority still apply; deployed Entra identity behavior must be verified.

Activation requires explicit `AiMaterials:Enabled`, `AiMaterials:ContainerUri`
(a query-free HTTPS Azure Blob container URI), and `AiMaterials:Prefix` settings.
The default storage implementation is unconfigured and returns 503. No resources
are created. The configured prefix must be reserved for this feature and separated
from raw ingestion. The server creates scoped ticket/source/receipt object names
under that prefix; data-pipeline landing paths are not modified.

The existing `AiReview:Bindings` must explicitly associate the web batch/company
with AI customer/project identifiers. Missing, ambiguous or changed bindings fail
closed. Web batch IDs are not automatically interpreted as AI project IDs.

The server uses its Entra credential for metadata writes, object verification,
and short-lived user-delegation SAS issuance. Actual Azure RBAC, delegation-key
permissions, CORS, retention, storage isolation, and request limits must be verified
before activation. A SAS cannot enforce the declared file length; completion rejects
an oversized/mismatched stored object. Upload permissions expire after 15 minutes.
An unexpired upload URL can still replace source bytes; the AI reader detects an
ETag/hash mismatch rather than silently reading a newer revision. Historical blob
version retention is not implemented by this API.

Tickets and receipts are conditionally created in Blob storage. Exact retries reuse
existing content; changed content conflicts. No SQL migration or local customer-file
storage is introduced. Completion receipts match the Python completed-upload
processing input: the notification carries scoped IDs and a canonical receipt
fingerprint; the protected receipt endpoint supplies the pinned object reference.

The registration UI now calls the material APIs independently of raw ingestion,
without mandatory local header parsing. It sends original bytes directly to the
single-object Azure URL, then calls server completion. Neither the SAS response
nor file content is recorded in the UI API inspector. Blob requests omit API
authorization headers and credentials and reject redirects and non-Azure destinations.
Exact retries retain the same upload ID; a previous 409/412 upload response still
requires server completion verification before showing success.

`processingStarted` remains false. There is no production queue, automatic trigger,
Python HTTP resolver, or live model call in this change.
Completion is upload verification, not AI interpretation, approval or migration.
Local tests use synthetic data and in-memory storage/HTTP transports; production
cloud access, SAS delegation, ACLs, and deployed durability are not validated.
