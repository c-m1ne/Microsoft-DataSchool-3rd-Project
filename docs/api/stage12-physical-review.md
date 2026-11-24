# Stage 12 physical review preparation

The existing logical Target confirmation contract remains unchanged. This optional client-side preparation module projects explicitly reviewed physical metadata from existing Target drafts. It is not a new page, an API endpoint, a storage writer, or an approval authority. The current PK confirmation guard must not be bypassed.

## Inputs and outputs

- `drafts`: the existing `ReviewDraft` structure (only the relevant fields are consumed). The selected PK uses the existing `workspace.primaryKeyColumnId`. The physical table and column identities use the same fields as the current Target confirmation body.
- `reviews`: one physical review for each draft, tied to the exact `previewId` and `revision`. A reviewer must explicitly supply the physical data type, nullability, description and review decision for each column. No non-PK nullability, type length or business constant is inferred.
- `tableOrder`: the explicitly chosen order, covering all Target tables exactly once.
- `constants`: explicitly reviewed scalar values for new non-PK columns. The source system/table IDs must be supplied rather than inferred. No artificial source column is created. The server must validate all bindings and per-file coverage against trusted Source metadata.

`prepareStage12PhysicalReview` returns a new draft with `status: prepared_not_persisted` and `executionAllowed: false`. Its `columns`, `tableOrder` and `constants` have the member names used by the DEV `Stage12PhysicalSnapshot` record. The remaining fields (`TargetVersion`, `TargetFingerprint`, `TargetDecisionId`) must come from the authoritative confirmed Target, not the browser. The `draftReferences` array helps identify stale reviews; it is not a server authorization or cryptographic proof. The output excludes structured relationship metadata and preserves ordinary columns and PK selection.

The type check is deliberately syntactic, not an engine type compiler. The backend must validate the physical identifiers, logical-to-physical type compatibility, actual source bindings, constants, authorization, approved scope, and pinned Target revision before treating any submitted review as trusted. The client is not a security boundary.

## Integration boundary

1. The web owner supplies the existing Target screen's physical reviews and ordering to this function; no new screen is required.
2. The backend must agree on the physical review persistence contract, authenticate and validate the entire review, and bind it to the immutable confirmed Target revision and decision. Until that contract is implemented, keep the current logical confirmation guard and do not expose an execution action.
3. A trusted server caller resolves the pinned physical snapshot and Source inventory, invokes `Stage12MappingInputBuilder.ReadAsync` with its existing authority checks, then invokes the AI exporter through the agreed worker path. Storage and delivery remain with the web integration.
4. The Stage 13 engine still requires an approved release and current Silver/DQ evidence. A successful client projection cannot activate a release or write Gold.

## Verification

Run from the frontend directory with its existing dependencies:

```powershell
node --test tests/stage12PhysicalReview.test.mjs
npm run typecheck
```

This module is independently testable without Azure, a database, or an AI call. Full application integration and deployment are separate checks.
