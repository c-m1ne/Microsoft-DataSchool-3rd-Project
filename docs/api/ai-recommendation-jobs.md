# Source recommendation jobs

The development host can enable this path with `AiRecommendationJobs__Enabled=true`,
`AiReview__Enabled=true`, `AiReview__Backend=local` and an absolute
`AiReview__LocalRoot`. The API and the separate Python worker use the same
protected directory. Run the worker with
`python -m maps_ai_pipeline.web_recommendation_worker --root <directory> --watch`.
The API does not invoke Python or require a developer machine's executable.

The server-side metadata publisher owns
`source/manifests/<company GUID N>/<web batch GUID N>.json`. Browser credentials
must not allow publishing into this directory. The JSON contains:

- `company_id` and `web_batch_id` as lowercase GUIDs without separators
- `scope` with customer, project, system, table, Source batch and schema IDs
- `reference` with Source batch, file and schema IDs, schema hash, content SHA-256 and ETag
- `column_ids` bound to physical column names and `source_snapshot_fingerprint`
- separately authorized `project_reference` and optional `public_reference` documents

The local file is `source/schemas/<source batch>/<file ID>.json` and has the
existing pinned-schema contract. Its local version string is `sha256:<content SHA-256>`.
An actual OneLake publisher must supply the platform ETag instead. This local
adapter does not establish production authority or accept customer rows.

`GET /api/batches/{batchId}/ai-recommendations/jobs` returns Source readiness or
the latest request for the current Source manifest. An administrator can POST
`{ "requestId": "<GUID>", "sourceRevision": "<value from GET>" }`.
Repeated submission of the same request and input reuses the job, and a different
input under that request ID conflicts. A new client can read the same state.

Only successful publication of the immutable recommendation object followed by an
outcome record can produce a completed state. DEV validates the saved result
against its revision and Source fingerprint before using the dynamic binding for
`ai-review`. A later failed job does not replace a valid result of the same
Source revision. The worker produces review-only rule-based results with
`model_used=false`.

## OneLake contract

For an approved deployment, set `AiReview__Backend=azure`,
`AiReview__BlobContainerUri=https://onelake.blob.fabric.microsoft.com/<workspace-guid>`,
and `AiReview__Prefix=<lakehouse-guid>/Files/<approved-root>`. Set
`AiRecommendationJobs__ApprovedOneLakePrefix` to the same exact path after
the storage owner approves it for writes. A mismatch disables cloud dispatch.
The DEV App
Service uses its system-assigned Managed Identity. Leave
`AiRecommendationJobs__CloudWorkerRegistered` off until an authorized host and
OneLake access have been verified. The web service needs read access to the
batch's manifest and results plus conditional create and list access to its job
directory. The worker needs read access to Source metadata and job inputs and
conditional create access for claim, result and outcome objects. Restrict
Source-manifest publishing separately.

Set `AiRecommendationJobs__FabricNotebookId` to the approved recommendation
Notebook. `Fabric__WorkspaceId` must match the OneLake workspace. DEV launches
the Notebook through the release Run On Demand Notebook API and uses the Job
Scheduler API to read the recorded job ID. It observes the initial Retry-After.
The only business input sent to the Notebook is the opaque job ID. The release
Notebook request also sends the system flag `_inlineInstallationEnabled` with
type `Boolean` and JSON value `true` for built-in wheel installation. No
storage routing or write-enable values are accepted from the browser. The
durable dispatch claim makes a retry under the same request ID safe even if the
first HTTP response was lost. A missing dispatch receipt requires operator
reconciliation. Fabric success alone never creates a completed recommendation.

The schema/type-inference output is
`<lakehouse-guid>/Files/schemas/<source-batch-id>/<file-id>.json`.
Before issuing a Source manifest, the authorized metadata publisher must join
these records:

1. Get the company, web batch, web file row, landing-object association, and
   stored Fabric run ID from the authoritative DEV upload and batch records.
2. Read the Bronze activity results for that exact pipeline run and batch.
   The activity's exit value provides the observed Fabric `file_ids` list.
   A generated identifier or file-name match cannot replace that activity result.
3. Match the actual Fabric File ID to its unique Schema ID and Schema Hash
   in the file-schema registry. Read the exact schema JSON with a strong
   OneLake ETag and compute its content SHA-256 from the pinned bytes.

`publish_source_manifest` compares the observed activity, registry, and schema
object before conditional creation. The cloud manifest retains the DEV file
row and Fabric run IDs. DEV matches them against SQL and checks the documented
Bronze UUIDv5 rule as a second check. The producer owns column IDs and dictionary
permissions. The web API never publishes Source manifests. The upstream
activity-to-upload join and publisher identity must be verified before any
approved publication.

Attach the existing Fabric AI Environment and install the approved built-in
wheel only for the Notebook session. The Notebook operator supplies
`builtin/recommendation-runtime.json` as a Notebook-owned resource, outside the
parameter cell. This is the full settings contract:

```json
{
  "MAPS_ONELAKE_WORKSPACE_ID": "<approved workspace GUID>",
  "MAPS_ONELAKE_LAKEHOUSE_ID": "<approved lakehouse GUID>",
  "MAPS_RECOMMENDATION_ROOT": "<approved root below Files>",
  "MAPS_RECOMMENDATION_WRITE_ENABLED": false
}
```

The resource contains only routing and a JSON Boolean. Keep the write flag
false until separately approved. Compare the GUIDs and root with the DEV
OneLake URI and approved prefix. Restrict resource edits to Notebook maintainers.
The job request only supplies `recommendation_job_id` and the Fabric install flag.
The release Job API does not document populating the Notebook's Python
`os.environ` from the caller's configuration. The Notebook uses no environment
fallback. Missing or invalid resource settings prevent authentication and
worker invocation.

The worker uses a Fabric storage credential, reads only the immutable
locator and matching request, reads the manifest by ETag, and applies the
original Source ETag to the schema read. The result and completion records
are conditionally created. DEV verifies the saved result revision and Source
fingerprint before serving it.

The existing DEV SQL batch record supplies the web batch and company lookup.
The queue and result objects require no SQL migration. Production
Source-manifest publication, the Notebook attachment and its execution identity,
and actual cloud publication remain to be verified. The Notebook-scoped
`0.1.1.dev0` wheel does not require updating the shared Environment.
A lost worker process can
leave a running marker. Recovery requires checking publication and submitting a
new request for the same pinned Source.

For an approved cloud smoke test, use a dedicated root for two non-sensitive
batches. With the actual execution identities, record read/list access and run
one conditional create, an exact replay, and a different-body replay of one
test key. Confirm an old ETag rejects a conditional read. Then dispatch one
job per batch and record the Fabric status and persisted outcome independently.
Test permission failures with an approved restricted identity or scope.
