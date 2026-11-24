# Operational mapping review

The admin mapping stage reads the current verified review inventory from `GET /api/batches/{batchId}/mapping/review`. The response is scoped to the exact registered result and confirmed Target. It exposes Source and Target column metadata, candidate links from the stored recommendation, active decision status, and `executionAllowed: false`. It does not expose row values, actors or raw result documents.

The screen submits explicit individual decisions to the existing mapping ledger endpoint using the server Source identifiers, composite Target identity, result/Target versions and a reviewer reason. Manual COPY and structured date/timestamp parsing are review intents; an unsupported conversion is not inferred. Exclusion is an approved non-link, distinct from rejection. Previously decided Source columns require undo before another decision; a Target already approved for another Source is rejected. The client re-reads the ledger after a successful response.

The existing all-Source coverage and current authority checks determine whether the immutable delivery artifacts can be written. Session-only preview and existing read-only recommendation panels remain separate. No bulk candidate provider, release authorization, Spark execution or Gold write is enabled. Cross-store transactional execution authorization is still outside this review contract.
