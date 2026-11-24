# Stage 12 review authority

The human review gate uses existing application SQL and read-only Fabric META evidence. A registered recommendation without a review pin remains a preview.

The result envelope records `review_evidence` only for one verified batch file with current successful DQ and Candidate publication, active human DQ approval and completed Silver copy with matching schema ID/hash, DQ run, exact snapshot/Delta version and row counts. Newer failed attempts, ambiguous rows and incomplete legacy records do not qualify.

The server requires the full confirmed physical Target, exact Source binding, latest registered result, full Target column coverage and unchanged review evidence before permitting the human mapping review ledger. The result fingerprint includes the review pin, so a changed DQ/Silver input requires a new result and new review. No database migration is needed. Older preview results remain readable but must be regenerated for operational review.

This is not an engine release AuthorizationProvider. Existing session-only UI review is not turned into a server approval by this change. The bulk candidate provider remains unconfigured. No execution permission, release activation, Fabric run or Gold write is granted.
