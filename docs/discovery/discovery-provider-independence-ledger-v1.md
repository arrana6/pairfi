# Discovery provider-independence ledger reconciliation v1

Local engineering only. This note reconciles the December 24, 2026 architectural clarification with the existing approved task ledger. It does not reorder production activation tasks, start a writer, change flags, or authorize live provider calls.

Checkpoint at the start of this work: `86e1c657649984190dc23605dab693410ddd7290` on `feat/discovery-consolidation`.
Search worktree `/Users/arcrypto/Documents/Projects/pairfi-dexomo-search-ca-release` at `c215881f93b30f25c8984fcbf6cd8278c6b1d85e` was not modified.

## Clarification

DEXOMO will receive no Alchemy startup credits. Engineering proceeds on available Alchemy, QuickNode, and Goldsky resources, subject to verified capabilities and budget limits. Provider independence is mandatory. Alchemy credit approval is optional commercial acceleration, not an engineering dependency.

Supported modes:

- multi-provider: Alchemy, QuickNode, and Goldsky behind normalized adapters
- Alchemy-only
- alternative-provider
- future self-hosted node

Switching profiles must not require changes to core DEXOMO engineering, canonical schema, V2/V3/V4 projectors, historical data, product APIs, frontend, AI intelligence, trading, or agent systems.

## Ledger status

Completed and not repeated:

1. Canonical header verification.
2. Dedicated `DISCOVERY_RPC_URL` fail-closed writer path.
3. Bounded Alchemy live probe and independent review.
4. Provider evaluation and hybrid design review.
5. Read-only production cursor inventory at finalized head `144795056`.
6. Catch-up recalculation: live V2/V4 catch-up remains 859,427,280 CU on Free 10-block rules.

Reclassified, not removed:

| Earlier ledger item | Reconciled status |
| --- | --- |
| Alchemy meeting | Optional commercial discussion. Not a blocker for local architecture. |
| Alchemy startup credits | Unavailable. Not required for adapter, routing, or offline validation work. |
| Paid Alchemy PAYG probe | Still required before any writer-limit lift. Not required to keep Free defaults. |
| Hybrid staging schema and non-API receiver | Production migration and activation remain later approvals. Local disposable PostgreSQL staging and a receiver contract are implemented offline. |
| Stream / pipeline / webhook / sink activation | Still unauthorized. |
| Writer-limit lift | Still unauthorized. Missing capability settings keep today's safe defaults. |
| Writer activation | Still unauthorized. Flags stay false. |

Unchanged production sequence, not reordered:

1. Keep activation flags false.
2. Keep the writer unstarted.
3. Keep trading RPC isolated from discovery indexing.
4. Any live capability probe, paid-plan change, durable staging migration, stream activation, historical job, V3 gate, or writer start remains a separate later approval.

## What this pass implements

Shared offline ingestion architecture, capability contracts, configurable routing, provider-neutral fallbacks or explicit unavailable status, and fixture-only validation. See `docs/discovery/discovery-provider-independent-ingestion-implementation-v1.md` and `docs/discovery/discovery-provider-resource-requirements-pilots-v1.md`.

Production switching remains offline. Writer entrypoints stay on `DISCOVERY_RPC_URL` polling. Durable staging, receiver, and writer consumption remain later approvals. Offline fixture switching does not wire production ingest.

## Free-first continuation, December 24, 2026

This continuation does not reorder the production sequence. It adds local quota, health, coverage, failover, and a fixture-only Substreams adapter. See:

- `docs/discovery/discovery-free-first-quota-coverage-v1.md`
- `docs/discovery/discovery-substreams-fit-v1.md`
- `docs/discovery/discovery-additional-provider-feasibility-v1.md`

Self-hosted node implementation remains deferred. Additional RPC providers are documented only. No live probe, stream, pipeline, or production write was authorized or performed.

## Owner onboarding continuation, December 25, 2026

This continuation does not reorder the production sequence. Owner provider onboarding for this phase is complete. Local engineering added durable disposable staging, an authenticated receiver contract, local fenced-writer consumption, fixture adapters for dRPC, Validation Cloud, Chainstack, and Pinax, and provider-specific quota accounting.

See:

- `docs/discovery/discovery-durable-ingest-staging-v1.md`
- `docs/discovery/discovery-bounded-capability-probe-proposals-v1.md`

Unchanged restrictions:

- No live RPC or capability probe.
- No hosted stream, pipeline, sink, or webhook.
- No production staging migration or receiver activation.
- Writer remains unstarted. Activation flags stay false.
- QuickNode and Goldsky stay disabled until hard limits exist.
- Blockdaemon, further onboarding, and self-hosted nodes remain deferred.

Production durable staging, live probes, and writer activation remain later approvals. Local disposable PostgreSQL proof is not production readiness.
