# Read-only AI recommendation result API

`GET /api/batches/{batchId}/ai-review` projects a pinned recommendation preview
into the existing UI `ReviewSnapshot` version `1.0`. It returns stored standard
term candidates and never starts recommendation, mapping, approval, or publication
work. The existing application `AdminOrViewer` policy protects the endpoint.

## Server-side binding

The integration defaults to disabled. `AiReview` configuration supports:

| Setting | Purpose |
| --- | --- |
| `Enabled` | Explicitly enables result reading; default `false` |
| `Backend` | `none`, `local`, or `azure`; default `none` |
| `LocalRoot` | Absolute, server-controlled result root for local verification |
| `BlobContainerUri` | HTTPS Blob container endpoint without credentials or query parameters |
| `Prefix` | Optional relative root inside the configured container |
| `Bindings` | Explicit web-batch to pinned AI-result relationships |

Each binding declares `BatchId`, `CompanyId`, `CustomerId`, `ProjectId`,
`SourceBatchId`, `RequestId`, `Revision`, and `SourceSnapshotFingerprint`.
The web batch must exist, its database company must match, and exactly one binding
must exist. Neither filenames nor matching table names are used to infer identity.
The relationship must be supplied by a separately authorized host process.
This implementation does not determine the authoritative file/batch/schema rules.

The reader computes the relative result key from those validated identifiers:

`ai/recommendation-previews/customers/{customer}/projects/{project}/batches/{source_batch}/requests/{request}.json`

This is the recommendation-preview package namespace under a configured root,
not a declaration of live Fabric folder policy. Clients cannot choose object
paths, storage endpoints or expected revisions through request parameters.
Local reads reject path traversal and reparse-point redirection. Azure reads use
the existing Blob SDK with `DefaultAzureCredential`; no connection-string or SAS
configuration is introduced. Cloud endpoint compatibility and permissions still
require separate verification before enabling an actual environment.

Binding options are read per request; backend/root changes require restarting
the host. Changes to the binding source must be controlled and audited externally.
Existing application roles are retained; no additional per-user tenant claims or
new authorization model are introduced here.

## Validation and projection

The result envelope must contain only `result` and `revision`, and use
`maps-recommendation-workflow-preview-1`. Duplicate JSON keys, overlarge results,
scope mismatches, unexpected result roots, changed source snapshots and revision
mismatches fail closed. Python-generated canonical JSON is checked before
projection, including unescaped Unicode strings and deterministic property order.
Alternative numeric encodings are conservatively rejected if they differ from
the pinned generated representation.

Only public/project term candidates and their hold reasons are projected. Raw
customer descriptions, explicit code evidence, object keys and service errors are
not returned. Source names are retained as physical Source names. Missing Target
physical names, definitions and types are left empty rather than inferred.
Candidate confidence remains `null`/`not_measured`, registration is unverified,
rows remain `held`/`pending`, and no candidate is automatically selected.

`mode=live` means that a verified stored API result was read. It does not mean
that Azure AI was invoked or that the result is approved. Only the recommendation
display capability is enabled; decisions, helper calls, dictionary registration,
Target confirmation and publication capabilities remain disabled. Silver and DQ
remain `unknown` and Mapping remains empty.

All responses produced by the endpoint use `Cache-Control: no-store`. Successful
snapshots include an `ETag` containing the pinned result revision.

| Condition | Response |
| --- | --- |
| Disabled backend or missing binding | `200`, empty `unconfigured` snapshot |
| Verified stored preview | `200`, read-only `live` snapshot |
| Unknown web batch or missing bound result | `404` |
| Missing authentication / wrong existing role | `401` / `403` |
| Invalid binding, changed result or storage error | `502`, generic error |

## Boundaries and validation

The endpoint does not accept uploads, create resources, write results or mutate
review decisions. It does not assert that all expected Bronze schemas are loaded,
that all Target designs are complete, or that DQ is finished. Generation and
mapping activation still need independently verified server-side gates. Browser
demo completion flags must not be converted into those execution proofs.

Synthetic Python-generated fixtures cover result fingerprint interoperability.
The tests additionally cover scope isolation, duplicate keys, nested authority
claims, bounded reads, explicit binding errors, role authorization, response
projection and sanitized failures. No Azure/Fabric calls are made by those tests.
The existing UI API client is the compatibility target; separate Target/ERD demo
models and their illustrative scores are not promoted to live API results.

## Platform references

- [OneLake API access](https://learn.microsoft.com/en-us/fabric/onelake/onelake-access-api)
- [Fabric network endpoints](https://learn.microsoft.com/en-us/fabric/security/fabric-allow-list-urls)
