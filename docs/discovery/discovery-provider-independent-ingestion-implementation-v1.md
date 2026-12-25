# Discovery provider-independent ingestion implementation v1

Local architecture and offline validation. No live RPC, stream, pipeline, webhook, sink, writer start, production database write, or flag change.

This note extends, and does not discard:

- `docs/discovery/discovery-provider-independent-ingestion-evaluation-v1.md`
- `docs/discovery/discovery-hybrid-ingestion-design-review-v1.md`
- `docs/discovery/discovery-provider-independent-ingestion-interface-v1.md`
- `docs/discovery/discovery-alchemy-meeting-brief-v1.md`
- `docs/discovery/discovery-production-cursor-inventory-144795056-v1.md`
- `docs/discovery/discovery-catchup-recalculation-144795056-v1.md`

## Architecture

```text
Provider adapter  ->  in-memory or disposable PostgreSQL staging  ->  offline writer consumer
                                              |
                                              +--> verification headers
                                              +--> existing V2/V3/V4 decoders
Fenced writer remains the sole canonical mutator. Adapters cannot write canonical tables.
```

Normalized adapters:

- `alchemy-rpc`
- `quicknode-block-receipts`
- `goldsky-raw-blocks-logs`
- `graph-substreams` fixture adapter
- `drpc-rpc`, `validation-cloud-rpc`, `chainstack-rpc`, `pinax-rpc` fixture adapters
- `pinax-substreams` fixture adapter
- `self-hosted-node` stub/profile

Every adapter emits the reviewed normalized block record: chain 4663, number, hash, parent hash, timestamp, logs, optional transactions, `receiptsPresent`, source, delivery id, observed time. Adapters do not decode Uniswap events.

Production writer entrypoints are unchanged. Production switching is not live. Production indexing remains `DISCOVERY_RPC_URL` polling. Local disposable PostgreSQL staging, an authenticated receiver contract, and local fenced-writer consumption are recorded in `docs/discovery/discovery-durable-ingest-staging-v1.md`. Production staging migration, receiver activation, and writer start remain later approvals.

## Capability contracts

Declared in `lib/discovery/ingest/capabilities.ts`.

| Provider | Historical | Live | Contract identification | State verification | Token metadata |
| --- | --- | --- | --- | --- | --- |
| Alchemy RPC | available, Free 10-block default | available polling | fallback: factory logs + `eth_getCode` | available on `DISCOVERY_RPC_URL` | fallback: ERC-20 `eth_call` |
| QuickNode Block with Receipts | unprobed | unavailable: stream unauthorized | fallback: receipt logs + verification RPC | unavailable on the stream; fallback to verification RPC | unavailable on the stream; fallback to verification RPC |
| Goldsky Raw Blocks + Raw Logs | unprobed | unavailable: pipeline unauthorized | fallback: venue logs + verification RPC | unavailable | unavailable |
| Graph Substreams | unprobed | unavailable: stream unauthorized | fallback: venue logs + verification RPC | unavailable | unavailable |
| dRPC RPC | unprobed | unprobed | unprobed | unprobed | unprobed |
| Validation Cloud RPC | unprobed | unprobed | unprobed | unprobed | unprobed |
| Chainstack RPC | unprobed | unprobed | unprobed | unprobed | unprobed |
| Pinax RPC | unprobed | unprobed | unprobed | unprobed | unprobed |
| Pinax Substreams | unprobed | unavailable: stream unauthorized | fallback: venue logs + verification RPC | unavailable | unavailable |
| Self-hosted node | unavailable until a node URL is configured | unavailable until a node URL is configured | unavailable until a node URL is configured | unavailable until a node URL is configured | unavailable until a node URL is configured |

Proprietary APIs without a Discovery equivalent are marked unavailable: `alchemy_getAssetTransfers`, `alchemy_getTokenMetadata`, Goldsky ERC-20 transfers as DEX coverage.

## Routing

`DISCOVERY_INGEST_PROFILE`:

- unset or `alchemy-only`: all five data capabilities route to Alchemy RPC
- `multi-provider`: historical and verification-oriented capabilities default to Alchemy RPC; live defaults to QuickNode Block with Receipts
- `alternative-provider`: defaults to QuickNode Block with Receipts; state and metadata fall back to dedicated verification RPC when configured. Fallback identity follows the configured verification provider or profile, not a hardcoded Alchemy label.
- `self-hosted`: defaults to the self-hosted stub. Unprovisioned capabilities stay unavailable until `DISCOVERY_SELF_HOSTED_NODE_URL` is set.

Per-capability overrides:

- `DISCOVERY_INGEST_HISTORICAL_PROVIDER`
- `DISCOVERY_INGEST_LIVE_PROVIDER`
- `DISCOVERY_INGEST_CONTRACT_PROVIDER`
- `DISCOVERY_INGEST_STATE_PROVIDER`
- `DISCOVERY_INGEST_METADATA_PROVIDER`

Unprobed capabilities fail closed. Unauthorized QuickNode streams and Goldsky pipelines stay unavailable. Missing verification RPC makes stream-only state and metadata unavailable. Explicit Goldsky state or metadata routing cannot label verification fallback as `goldsky-raw-blocks-logs`. Goldsky has no verification RPC. Fallback uses a configured verification RPC provider. If no verification RPC is configured, the route stays unavailable.

Goldsky Raw Blocks plus Raw Logs do not prove receipts. `receiptsPresent` stays false for omitted receipts, `receipts: []`, and dummy receipts. Array presence is not receipt proof. Checkpoint advancement requires actual receipt evidence that covers the block logs, or independent verification.

## Writer capability defaults

`lib/discovery/writer-rpc.ts` now prefers explicit settings:

- `DISCOVERY_GETLOGS_MAX_BLOCKS` or `DISCOVERY_RPC_GETLOGS_MAX_BLOCKS`
- `DISCOVERY_RPC_CU_PER_SECOND`
- `DISCOVERY_RPC_PROVIDER`

Missing settings fail closed to today's defaults. An unset `DISCOVERY_RPC_CU_PER_SECOND` still returns 300. Hostname alone does not raise the pacer. Raising CU/s requires that explicit capability setting. An `alchemy.com` URL still caps `eth_getLogs` at 10 blocks and still paces at 300 CU/s. Setting `DISCOVERY_RPC_PROVIDER` without a range still caps at 10 blocks. This pass does not lift Free limits.

Trading isolation remains: ingest and writer verification read dedicated discovery URLs only. Sharing a trading RPC URL is refused.

## Fallbacks versus unavailable

Provider-neutral fallbacks:

- Token metadata: ERC-20 `eth_call`
- Contract identification: venue creation logs plus bytecode or verification RPC
- Stream state reads: dedicated `DISCOVERY_RPC_URL` / `DISCOVERY_VERIFY_RPC_URL`
- Live stream gap: RPC polling remains a supported method, but only after a later activation approval

Explicitly unavailable, not fabricated:

- Goldsky Raw Logs without Raw Blocks
- QuickNode or Goldsky verified liquidity
- Goldsky ERC-20 transfers as V2/V3/V4 coverage
- Self-hosted archive, receipts, range, metadata, and contract identification until a node URL is configured and later probed
- Unauthorized QuickNode streams and Goldsky pipelines
- Goldsky receipt completeness from Raw Blocks plus Raw Logs alone
- Alchemy archive depth from factory start 8928, still unproven in this database
- Unlimited production indexing on current Free or starter plans

## Offline validation

`pnpm validate:discovery-provider-independence` covers the original ten cases plus quota, isolated budgets, health and failover, coverage reporting, Substreams fail-closed behavior, out-of-order delivery, and unchanged Alchemy-only / multi-provider routing. Cases 3 and 4 remain offline fixture switches. They assert that routing, account, and credential changes do not skip checkpoints or duplicate writes.

Existing writer RPC, startup, controls, and Alchemy request-count validators remain the safety baseline.

## Remaining switching limitations

- Production switching remains offline. Production writer entrypoints are not wired to the ingest layer.
- Offline cases 3 and 4 switch fixture routing, accounts, and credentials only. They prove checkpoints are not skipped and writes are not duplicated. They do not perform a live provider or account cutover.
- Production indexing remains `DISCOVERY_RPC_URL` polling.
- Durable staging, a non-API receiver, and writer consumption of staged windows still need later approval.
- QuickNode streams and Goldsky pipelines remain unauthorized.
- Self-hosted mode remains unprovisioned until a node URL is configured and later probed.
- Offline adapters and in-memory staging do not move production checkpoints.

## Controls

- No live provider call
- No writer start
- No canonical write
- Activation flags remain false
- Search worktree unchanged
- `.local-awsk-rds-proxy.json` not opened
