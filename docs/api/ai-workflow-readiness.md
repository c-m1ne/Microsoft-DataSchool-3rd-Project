# Workflow consistency checks

`GET /api/batches/{batchId}/ai-workflow-readiness` checks a server-provided workflow
snapshot. Optional `targetId` selects one declared Target. The existing
`AdminOrViewer` policy applies. Responses are not cached and contain no raw data.

The default `IAiWorkflowStateProvider` is unconfigured: every readiness check is
false. There is no live Fabric reader, browser-state importer or pipeline
activation in this check. A host adapter must independently obtain
and authorize the source snapshot before providing it. The provider interface is
not a definition of upstream identifiers, paths or Fabric delivery timing.

## Checks

| Stage | Required local consistency |
| --- | --- |
| Standardization | Nonempty expected Source manifest; exactly one complete, matching schema receipt for every expected Source; no extra sources |
| DQ | Passed receipt bound to the current complete Source-set fingerprint |
| Target design | Every declared Target saved, unique physical identities and syntactically supported column types; all designs bound to the current Source set |
| Mapping | Complete Source delivery, matching DQ, all saved Target designs, and an exact completion marker for the current Target set |

Schema IDs alone do not establish equality. Source batch, schema identity and
full snapshot fingerprints must match. Expected schema counts are derived from
the manifest; there is no hardcoded number of uploaded sources. Duplicates are
rejected, while missing, pending, failed, changed or unexpected receipts block
standardization. Profiling/DQ values are not recommendation inputs, and DQ does
not gate standardization.

The Source-set fingerprint includes the Source batch, expected manifest version
and sorted expected schemas. The Target-set fingerprint includes that Source-set
fingerprint and all current Target designs sorted by Target ID. The completion
marker must match the current Target-set fingerprint. Adding, editing or changing
a Target revision invalidates prior batch completion; a Source revision change
also invalidates previous DQ and Target bindings. Selecting one saved Target does
not bypass an unfinished design elsewhere in the batch.

`VARCHAR(10)` and other bounded character declarations are accepted. Numeric
precision is limited to 38 with scale no greater than precision; SQL fragments and
invalid parameters are rejected. This is a limited syntax check, not confirmation
of deployed engine compatibility or executable physical DDL.

## Response meaning

The `maps-ai-workflow-readiness-1` response reports counts, fingerprint references,
per-Target blockers and `*ChecksSatisfied` flags. `mode=consistency_preview` means
only that the supplied server snapshot was evaluated. `remoteStateVerified=false`
and `executionAllowed=false` remain mandatory even if all checks pass.
An `unconfigured` response has no verified source counts; zero placeholders must
not be presented as a discovered empty batch.

An unknown web batch or selected Target returns `404`. Invalid Target query
identifiers return `400`. Invalid server snapshots return a generic `502` without
echoing input content. Readiness is informational; future generation and mapping
commands must recheck current state and authenticated authority at execution time.

## UI integration boundary

This contract supports collecting all expected Bronze schemas before standardization,
saving individual Target designs, explicitly finishing the complete Target design
set, and selecting Targets individually for Mapping. Saving a design is distinct
from completing the whole design set; it does not activate Mapping.

The current UI API contract and its independent Target demo are preserved.
The separate Target-design persistence API can supply saved designs to this check.
Browser `loaded`, `approved-preview`, DQ and design-finalization flags are not
accepted as remote execution evidence. Wiring the live state provider and frontend
readiness display remains separate work.
