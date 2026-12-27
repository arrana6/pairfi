# Agent 1 integration handoff: remaining providers v1

From Agent 5. Local only. Baseline `6ae758d`. Isolated branch `feat/discovery-agent5-remaining-provider-validation`.

Agent 1 owns canonical infrastructure, Chainstack, and Pinax RPC. This handoff does not change routing priorities, writer defaults, activation flags, or the production sequence.

## What Agent 1 can rely on

- dRPC, Validation Cloud, QuickNode, and Goldsky fixture adapters remain compatible with the normalized staging record.
- Those routes remain fail-closed while capabilities are unprobed or streams/pipelines are unauthorized.
- QuickNode and Goldsky quota policies still have `hardLimit: null` and stay disabled.
- New local tooling estimates documented CU/credits and refuses live probes.
- `DiscoveryIngestBudget` can charge dRPC and Validation Cloud with documented conservative CU. Default construction remains Alchemy.
- Goldsky Raw Blocks windows must be contiguous and parent-linked.
- `pnpm validate:discovery-remaining-providers` and `pnpm validate:discovery-provider-independence` passed offline.

## What Agent 1 must not treat as proven

- dRPC Free archive, Robinhood Free-key access, Robinhood Free log range, or Free hard cutoff. Chainlist marks Robinhood Premium; Free is documented as public nodes only.
- Validation Cloud Free hard cutoff, live archive, or live 2,000-block enforcement
- QuickNode remaining credits, expiry, billing version, or hard spending cap
- Goldsky remaining credits, credit lifetime, or pipeline readiness
- Any live probe result. No live request was made.

## Integration notes

- Keep Alchemy as the current verification RPC.
- Do not promote dRPC or Validation Cloud into routing defaults.
- Do not enable QuickNode streams or Goldsky pipelines.
- Chainstack and Pinax remain Agent 1 work. This pass did not re-validate them.
- If owner dashboard answers arrive, update refusal conditions before any later probe approval.

## Companion notes

- `docs/discovery/discovery-remaining-provider-capability-validation-v1.md`
- `docs/discovery/discovery-remaining-provider-owner-dashboard-checklist-v1.md`
- `docs/discovery/discovery-bounded-capability-probe-proposals-v1.md` (dRPC Free section no longer proposes an archive-height read)
- `docs/discovery/discovery-provider-independence-ledger-v1.md`
