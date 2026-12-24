# Discovery provider-independent ingestion interface v1

Design only. This file does not authorize implementation, a stream, a pipeline, a webhook, a sink, a writer start, a flag change, or a database write.

The fenced Discovery writer remains the sole canonical write authority. Providers must not write `CanonicalBlock`, checkpoints, catalog, swaps, liquidity, or history tables. The read-only Discovery API must not become an ingest endpoint.

Checkpoint hashes, probe totals, and pair count 44,783 cited in companion notes are previously accepted operator/review facts or recorded measurements. This design-review pass did not re-verify those hashes or probe totals, and pair count 44,783 remains not re-read. The capability proposal below does not lift the current 10-block cap or the 300 CU/s pacer.

## Smallest interface

One internal ingest contract, three adapters, one writer consumer.

```text
Provider adapter  ->  durable staging  ->  fenced writer  ->  canonical tables
                         ^                      |
                         |                      +--> DISCOVERY_RPC_URL verification
                         +-- gap fill / replay
```

### Normalized block record

Every adapter emits the same record. A logs-only payload is incomplete.

| Field | Required | Rule |
| --- | --- | --- |
| `chainId` | yes | Must be 4663. Any other chain is a stop. |
| `number` | yes | Inclusive block number. |
| `hash` | yes | 32-byte hash. |
| `parentHash` | yes | Must match the previous staged or canonical hash. |
| `timestamp` | yes | Block timestamp. |
| `logs` | yes | Array, including the empty array. Empty blocks are first-class. |
| `transactions` | when available | Needed for V4 trader `from` without extra RPC. Absence is allowed only if the writer later fills `from` by targeted RPC. |
| `receiptsPresent` | yes | True only when the source included receipts or an equivalent full log set for that block. |
| `source` | yes | `alchemy-rpc` \| `quicknode-block-receipts` \| `goldsky-raw-blocks-logs` |
| `deliveryId` | yes | Provider delivery or poll id. Staging idempotency key with chain, number, and hash. |
| `observedAt` | yes | Staging receive time. Not a checkpoint. |

Logs keep address, topics, data, log index, transaction hash, block number, and block hash. Adapters do not decode Uniswap events. Existing V2/V3/V4 projectors decode after verification.

### Adapter duties

Alchemy RPC polling, the currently supported method:

- Read `DISCOVERY_RPC_URL` only.
- Use existing `getLogsSafe`, header reads, and catch-up / near-head rules.
- Write staging or hand records directly to the writer consumer. Direct handoff is allowed only inside the writer process. External RPC providers still do not write canonical tables.

QuickNode Block with Receipts:

- Map each delivered block to the normalized record.
- Empty blocks must be present.
- Persist staging before HTTP 2xx.
- Do not treat Streams metadata as canonical.

Goldsky Raw Blocks plus Raw Logs:

- Consume both datasets. Raw Logs alone cannot advance empty-block checkpoints.
- Apply `_gs_op` deletes in staging.
- Reconstruct the normalized record by joining on block number and hash.
- Do not point a sink at `pairfi_discovery`.

### Writer consumer duties

1. Hold advisory lock `(4663, 910001)` and the writer fence.
2. Read only a contiguous staged range after the venue resume cursor.
3. Verify chain 4663 and headers through `DISCOVERY_RPC_URL`.
4. On hash disagreement, gap, or sample policy, run fail-closed `getLogsSafe` or a receipt reread.
5. Decode with existing projectors.
6. Persist through existing fencing. Checkpoint writes last.
7. Advance only `DiscoveryIndexerState`. Staging cursors never become checkpoints.

Discovery API routes stay GET-only. A webhook receiver, if later approved, is a separate process and host.

## Capability-based provider configuration

Current code infers Free limits from hostname:

- Any `alchemy.com` URL forces a 10-block `eth_getLogs` cap unless `DISCOVERY_GETLOGS_MAX_BLOCKS` is set.
- Any `alchemy.com` URL enables the local 300 CU/s pacer. There is no CU/s override.
- A non-Alchemy URL has no writer-enforced range cap and no CU/s pacer.

Proposed configuration, not implemented, and not a lift of current safety limits:

| Setting | Meaning | Default until a later approval |
| --- | --- | --- |
| `DISCOVERY_RPC_PROVIDER` | `alchemy` \| `quicknode` \| `other` | unset; keep current URL checks |
| `DISCOVERY_GETLOGS_MAX_BLOCKS` | Inclusive range cap | Keep current behavior: Alchemy hostname still defaults to 10 |
| `DISCOVERY_RPC_CU_PER_SECOND` | Local pacer | Keep 300 on `alchemy.com`. No silent unlimited pacer. |
| `DISCOVERY_RPC_MONTHLY_CU_CAP` | Optional monthly stop | unset |
| `DISCOVERY_RPC_MAX_LOGS` | Completeness cap | Keep 10,000 fail-closed behavior |
| `DISCOVERY_VERIFY_RPC_URL` | Optional independent verification URL | unset; verification stays on `DISCOVERY_RPC_URL` |

Rules:

- Limits come from explicit capability settings, not from hostname.
- Missing capability settings fail closed to the current safe defaults. They do not open unlimited range or unlimited CU/s.
- A paid Alchemy URL is a capability change, not a hostname exception.
- QuickNode RPC, if later used as verification transport, needs its own probed range, rate, and receipt support.
- This review does not change `writer-rpc.ts` and does not lift the 10-block cap or the 300 CU/s pacer.

## Switching, recovery, and completeness

### Provider switch

1. Stop ingest. Keep the writer stopped or idle. Do not reset checkpoints.
2. Point verification at a dedicated HTTPS `DISCOVERY_RPC_URL` for chain 4663. Public Robinhood RPC stays refused.
3. Compare stored checkpoint hashes with headers from the new verification RPC. A mismatch is a stop. Do not rewrite hashes.
4. Leave `lastBlock` / `safeBlock` unchanged. Resume remains `safeBlock + 1`.
5. Change only the staging source and verification URL.
6. Fill any staging gap before the writer advances.

### Account switch and credential rotation

- Rotate `DISCOVERY_RPC_URL` as a secret replacement. Do not print the URL or key.
- Re-prove chain 4663 and checkpoint hashes after rotation.
- Staging credentials are separate from writer database credentials.
- A rotated stream secret does not move `DiscoveryIndexerState`.

### Credit exhaustion and downtime

- RPC 429 / CU exhaustion: fail closed, do not advance the checkpoint, retry with backoff.
- Stream pause after webhook failure: staging keeps the last durable block. Recovery backfills from that block or fills by RPC.
- Goldsky Starter credit zero pauses the pipeline. That pause is a gap until Raw Blocks continuity is restored.
- Writer downtime: resume from Discovery checkpoints. Provider cursors are repaired separately.

### Replay and duplicate delivery

- Staging upsert on `(chainId, number, hash, source)` and `deliveryId`.
- Canonical unique keys remain the second line.
- Writer replay stays authoritative. Stream replay refills staging only.
- Re-polling an RPC window is safe.

### Empty blocks

- Checkpoint advancement requires a successful empty observation, not a missing logs page.
- QuickNode Block with Receipts includes empty blocks.
- Goldsky Raw Logs omit empty blocks. Raw Blocks must supply them.
- RPC empty `eth_getLogs` still requires canonical assessment before the checkpoint moves.

### Reorgs

- Provider reorg notices are hints.
- Local `assessIndexerWindow` still checks parent hashes.
- Rewind bound stays 64 blocks. Deeper than 64 refuses.
- Staging marks orphan hashes. Canonical rewind remains a writer action.
- Do not invent a hash from `lastBlock`.

### Independent completeness verification

Streaming or polling is not completeness.

Required checks:

1. Contiguous block numbers from resume through the window end.
2. Header hash and parent-hash match against verification RPC.
3. Empty blocks present.
4. Fail-closed `getLogsSafe` on disagreement, gaps, cap-sized pages, and the sample policy.
5. Single-block receipt match when the writer already requires it.
6. Venue rules: V2 catch-up `PairCreated` is not trades; V4 unknown-pool swaps keep the window incomplete; V3 stays off.
7. Coverage reporting names the cursor kind. Pool discovery is not event coverage. Event coverage is not verified liquidity.

Same-provider topic scan remains residual risk until an independent receipt or second-provider comparison exists.

## What this interface does not do

- It does not let QuickNode, Goldsky, or Alchemy write canonical tables.
- It does not add an ingest route to `app/api/discovery/*`.
- It does not enable V3.
- It does not treat raw logs as verified liquidity, complete contract identification, or trading eligibility.
- It does not skip missing history to reach the tip.
- It does not treat previously accepted checkpoint hashes or probe totals as re-verified in this design-review pass.

## Addendum: local offline implementation

The design above is preserved. A later local engineering pass implemented the smallest shared adapter, capability, routing, and in-memory staging layer, plus fixture-only validation. See `docs/discovery/discovery-provider-independent-ingestion-implementation-v1.md`.

That implementation does not authorize a production staging schema, a webhook receiver, a stream, a pipeline, a writer start, or a writer-limit lift. Missing capability settings still fail closed to today's 10-block and 300 CU/s defaults. Alchemy credits remain optional commercial acceleration, not an engineering dependency.
