# G105 integration on the accepted 244e baseline

Authority: PC_G105_SOURCE_INTEGRATION_COMMIT_20261007. Source preparation only.

Native branch `codex/g105-244e-integration-20261007` starts at
`244e22974690e55cdc531dd5cecb79b56abe8461`. It adds only the accepted
65ee inline Zeny implementation and its direct harness. Existing Hub,
save point, card economy, target rules and remaining baseline files stay intact.

The current `db/import/mob_db.yml` contains same-index card overrides.
The original converter blocked all import Drops, which prevented processing
the accepted current input. Its bounded compatibility rule now admits only
existing same-card identities with an explicit valid Index and known fields.
Other import Drops remain blocked. Cards stay items; their current Rate and
StealProtected settings remain authoritative. No retention or pricing rule changes.

Validation: converter tests 20/20, including one new same-card test covering
candidate byte equivalence, overlay preservation, native rate observation,
emit/verify, and rejection of wrong slot, appended slot, changed identity,
missing Index and unsupported item fields. Native source contract 37/37.
New Native build and isolated loader results are recorded in the exact evidence
root below; source tests do not prove deployment or player flow.

Evidence root:
`C:/Users/Administrator/.codex/visualizations/2026/10/07/01a11628-d21f-7b01-a63d-48aac279a41a`.
Scoped diagnostic registry: `docs/debugging/g105-integration-registry.json`.
Production/SQL/services/lease/canonical publication: not authorized by this checkpoint.
