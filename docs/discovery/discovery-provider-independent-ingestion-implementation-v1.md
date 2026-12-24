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
Provider adapter  ->  in-memory staging  ->  offline writer consumer
                                              |
                                              +--> verification headers
                                              +--> existing V2/V3/V4 decoders
Fenced writer remains the sole canonical mutator. Adapters cannot write canonical tables.
```

Normalized adapters:

- `alchemy-rpc`
- `quicknode-block-receipts`
- `goldsky-raw-blocks-logs`
- `self-hosted-node` stub/profile

Every adapter emits the reviewed normalized block record: chain 4663, number, hash, parent hash, timestamp, logs, optional transactions, `receiptsPresent`, source, delivery id, observed time. Adapters do not decode Uniswap events.

Production writer entrypoints are unchanged. Durable PostgreSQL staging and a non-API receiver remain later approvals.

## Capability contracts

Declared in `lib/discovery/ingest/capabilities.ts`.

| Provider | Historical | Live | Contract identification | State verification | Token metadata |
| --- | --- | --- | --- | --- | --- |
| Alchemy RPC | available, Free 10-block default | available polling | fallback: factory logs + `eth_getCode` | available on `DISCOVERY_RPC_URL` | fallback: ERC-20 `eth_call` |
| QuickNode Block with Receipts | unprobed | available as a listed dataset; stream unauthorized | fallback: receipt logs + verification RPC | unavailable on the stream; fallback to verification RPC | unavailable on the stream; fallback to verification RPC |
| Goldsky Raw Blocks + Raw Logs | unprobed | available as listed datasets; pipeline unauthorized | fallback: venue logs + verification RPC | unavailable | unavailable |
| Self-hosted node | unprobed stub | unprobed stub | fallback once declared | unprobed | fallback `eth_call` once declared |

Proprietary APIs without a Discovery equivalent are marked unavailable: `alchemy_getAssetTransfers`, `alchemy_getTokenMetadata`, Goldsky ERC-20 transfers as DEX coverage.

## Routing

`DISCOVERY_INGEST_PROFILE`:

- unset or `alchemy-only`: all five data capabilities route to Alchemy RPC
- `multi-provider`: historical and verification-oriented capabilities default to Alchemy RPC; live defaults to QuickNode Block with Receipts
- `alternative-provider`: defaults to QuickNode Block with Receipts; state and metadata fall back to dedicated verification RPC when configured
- `self-hosted`: defaults to the self-hosted stub

Per-capability overrides:

- `DISCOVERY_INGEST_HISTORICAL_PROVIDER`
- `DISCOVERY_INGEST_LIVE_PROVIDER`
- `DISCOVERY_INGEST_CONTRACT_PROVIDER`
- `DISCOVERY_INGEST_STATE_PROVIDER`
- `DISCOVERY_INGEST_METADATA_PROVIDER`

Unprobed capabilities fail closed. Missing verification RPC makes stream-only state and metadata unavailable.

## Writer capability defaults

`lib/discovery/writer-rpc.ts` now prefers explicit settings:

- `DISCOVERY_GETLOGS_MAX_BLOCKS` or `DISCOVERY_RPC_GETLOGS_MAX_BLOCKS`
- `DISCOVERY_RPC_CU_PER_SECOND`
- `DISCOVERY_RPC_PROVIDER`

Missing settings fail closed to today's defaults. An `alchemy.com` URL still caps `eth_getLogs` at 10 blocks and still paces at 300 CU/s. Setting `DISCOVERY_RPC_PROVIDER` without a range still caps at 10 blocks. This pass does not lift Free limits.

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
- Self-hosted archive, receipts, and range until a node is declared and probed
- Alchemy archive depth from factory start 8928, still unproven in this database
- Unlimited production indexing on current Free or starter plans

## Offline validation

`pnpm validate:discovery-provider-independence` covers the ten required cases with fixtures only.

Existing writer RPC, startup, controls, and Alchemy request-count validators remain the safety baseline.

## Controls

- No live provider call
- No writer start
- No canonical write
- Activation flags remain false
- Search worktree unchanged
- `.local-awsk-rds-proxy.json` not opened
