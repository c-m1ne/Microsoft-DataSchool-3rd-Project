# Versioned Target design persistence

The Target design API stores draft metadata independently of approval and Mapping:

| Method and suffix under `/api/batches/{batchId}/ai-target-designs` | Purpose | Existing role |
| --- | --- | --- |
| `GET /` | Reload saved Target designs | Admin or Viewer |
| `POST /` | Save one Target in one request | Admin |
| `POST /complete` | Finish the current whole Target design set | Admin |

The integration defaults to unconfigured. Enable the local test store with
`AiTargetDesigns:Enabled=true`, `AiTargetDesigns:Backend=local` and an absolute,
server-controlled `AiTargetDesigns:LocalRoot`. There is no SQL migration or cloud
write adapter in this implementation. The local store is a filesystem PoC, not
a validation of App Service storage durability, multi-instance hosting or OneLake
write semantics.

## Save and completion contract

A save request contains `requestId`, `expectedRevision` (null for the first save),
`sourceSetFingerprint`, `targetId`, `physicalName`, `columns`, and optional
`logicalName`. Columns contain `columnId`, `physicalName`, `physicalType`, and
optional `logicalName` and `definition`. Scores, preview approvals and browser
completion flags are not promoted into verified decisions. All saved designs
remain unapproved draft metadata.

The server verifies complete expected Source-schema delivery and the current
Source-set fingerprint before saving. DQ is not required merely to save a Target.
Types and physical names are validated by the workflow checker. Saving one Target
preserves other designs and always clears the prior whole-set completion marker.

Responses contain `revision`, `sourceSetFingerprint`, `targets`,
`targetSetFingerprint`, `completedTargetSetFingerprint` and `reused`, with
`approvalEligible=false` and `executionAllowed=false`. The `complete` request uses
the returned revision and Target-set fingerprint plus a new request ID. It marks
only the exact current set complete; it does not approve, execute or publish it.
The readiness API overlays these saved designs when the store is configured.

## Preservation and concurrency

Each update appends a complete immutable snapshot to a scoped local journal.
An atomically published sequence file determines the current snapshot. Concurrent
writers cannot overwrite the same sequence, and stale revisions return `409`.
An identical request ID and request fingerprint reuse the original snapshot;
reusing an ID with changed content conflicts. Prior snapshots are retained.

The local test store is bounded to 1,024 versions per batch. It does not implement
retention or cleanup. The configured directory must be controlled by the server;
reparse-point redirection and caller-supplied paths are unsupported. No automatic
distributed-lock, database transaction or cloud-storage guarantee is claimed.

## Testing before upstream contracts are finalized

`AiWorkflow:Provider=pinned-local` selects a bounded, read-only workflow snapshot
adapter. Set an absolute `AiWorkflow:LocalSnapshotPath` and the canonical JSON SHA256
in `AiWorkflow:SnapshotFingerprint`. The snapshot follows the existing typed
workflow-state contract and is restricted to its explicit web batch and company.
Changing the file without updating the trusted fingerprint fails closed.

This supports synthetic test snapshots before live source integration is complete.
It does not define authoritative data-team identifiers or folders. A test export
adapter can be replaced as the upstream pipeline evolves. Remote-state verification
and execution authorization remain false throughout this test path.

`503` means the store or source provider is unconfigured, `409` means stale input
or revision, and invalid design content returns `400`. Storage failures return a
generic `502`. Responses use `no-store` and saved revisions are returned as ETags.
No resources, credentials, schema migrations, DDL or Mapping/Gold jobs are created.

The synthetic tests cover save/reload across service instances, immutable retries,
concurrent writers, revision conflicts, completion invalidation, preserved Target
sets, incomplete sources, scoped reads, corrupted snapshots, roles, and a pinned
file-backed Source provider. Real hosting and live storage must still be exercised
in the chosen test environment.
