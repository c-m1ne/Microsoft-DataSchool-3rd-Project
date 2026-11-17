# Customer material upload UI

The optional `DataProvider.aiMaterials` adapter uploads customer metadata and
business concepts independently of raw-data ingestion. The user selects a company,
an explicitly listed owned batch, and CSV/JSON/XLSX files up to 5 MiB each.
No local header mapping, flat JSON array, template, or content preview is required.
Existing local preview tools remain optional and do not edit uploaded originals.

The client lists batches through `/api/ai-materials/batches`, registers each file
under `/api/batches/{batchId}/ai-materials`, sends its original bytes to the issued
Azure Blob URL, and calls `/{uploadId}/complete`. It never calls Fabric `/start`.
An explicit server customer/project binding is required; batch IDs are not inferred
as AI project identifiers. The backend feature defaults to disabled.

The UI separates file transfer, server verification, stored status, and AI processing.
Stored files with `processingStarted: false` are not described as interpreted or
queued for AI. Failed files can be retried with the same in-memory upload identity.
Successful files are skipped on retry. Reloading the page does not restore this
temporary selection or its retry identifiers.

API authentication is used only for the backend requests. The Azure PUT omits
API authorization, cookies and referrer information, rejects redirects and non-HTTPS
or non-Azure Blob destinations, and uses `If-None-Match: *`. A 409/412 upload response
is not shown as success until the backend verifies completion. SAS URLs, customer
content and raw server/network errors are excluded from API-inspector logging and
user-visible errors by this adapter. File names remain local UI labels.

Local tests use fake fetch responses and synthetic files; deployed Entra, Azure SAS,
CORS, server activation, actual cloud storage and browser interaction remain separate
integration checks. There is no worker queue, live model call or AI output validation
implemented by the upload UI. Backend support must be integrated before deployment.
