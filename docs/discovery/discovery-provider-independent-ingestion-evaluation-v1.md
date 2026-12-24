# Discovery provider-independent ingestion evaluation v1

Review only. This file does not authorize a stream, pipeline, webhook, sink, writer start, flag change, hosted infrastructure, database write, or replacement of the current indexer. Material architecture changes stay in discussion until a separate approval.

Checkpoint evaluated: `76d3f2ecfff9d0f40eaa8804cce6a3d925cd4a25` on `feat/discovery-consolidation`. Search worktree `/Users/arcrypto/Documents/Projects/pairfi-dexomo-search-ca-release` at `c215881f93b30f25c8984fcbf6cd8278c6b1d85e` was not modified.

No live Alchemy, QuickNode, or Goldsky RPC, Streams, or pipeline API was called for this evaluation. Operator dashboard findings and public documentation were used. Secrets were not read or printed. `.local-awsk-rds-proxy.json` was not opened.

## Scope and preserved requirements

The current indexer stays the writer of canonical Discovery tables. External providers must not write those tables. The read-only Discovery API stays a read surface and is not an ingestion endpoint.

Preserve:

- Canonical header validation (`CanonicalBlock`, parent-hash continuity, 64-block reorg bound)
- PostgreSQL schema and fenced writer commits
- Writer fencing, advisory lock `(4663, 910001)`, fail-closed `DISCOVERY_RPC_URL`
- Historical coverage cursors, including the distinction between pool discovery and trade coverage
- Reorg handling, checkpoint recovery, and replay
- V2 / V3 / V4 projectors
- Fail-closed `getLogsSafe` completeness and 3x reconcile

Do not treat raw logs as verified liquidity, complete contract identification, or trading eligibility.

## Architecture inventory of reusable engineering

| Concern | Existing engineering | Reuse rule |
| --- | --- | --- |
| Writer RPC | `lib/discovery/writer-rpc.ts`, `lib/discovery/live.ts` `createDiscoveryClient`. Writer reads `DISCOVERY_RPC_URL` only. Public Robinhood RPC and trading RPC names are refused. HTTPS only. Any `alchemy.com` URL still forces a 10-block `eth_getLogs` cap and a local 300 CU/s pacer. `DISCOVERY_GETLOGS_MAX_BLOCKS` can lift the range cap. The CU/s pacer cannot. | Keep as the verification and targeted-read transport. A paid Alchemy switch is not a URL-only change. A non-Alchemy provider switch is a URL and capability change, not a new writer. |
| Chain identity | Writer refuses any chain other than 4663. Dedicated Alchemy `DISCOVERY_RPC_URL` was previously verified for chain 4663 and historical headers. | Any new RPC or stream source must prove chain 4663 before a checkpoint moves. |
| Completeness | `getLogsSafe` in `lib/discovery/adaptive-logs.ts`. Cap-sized pages, malformed payloads, identity disagreement, overlapping half-range reconcile, single-block receipt match. Alchemy Free range cap 10 blocks. Reconcile multiplier 3. | Keep fail-closed. This remains the strongest completeness check today. Streaming does not replace this check. Hybrid is best only if it reuses this same fail-closed check. |
| V2 near-head scan | Factory `PairCreated` plus known-pair Swap/Sync. Provider block cap with more than 40 pairs uses one topic-bounded Swap/Sync read, then drops unknown pairs. Topic-only `eth_getLogs` was not live-probed. | Keep. Residual empty-page risk remains until a live probe or receipt comparison exists. |
| Canonical headers | `assessIndexerWindow`, `CanonicalBlock`, `lib/indexer/canonical.ts`. A block number without a stored hash is not canonical. Catch-up may be tail-linked; that does not prove Swap/Sync coverage. | Streamed hashes must match RPC headers before persist. |
| Checkpoints | `DiscoveryIndexerState` ids `4663:uniswap-v2`, `4663:uniswap-v4`, `*-history`, `uniswap-v2-events`. Resume from `safeBlock + 1`. Confirmations = 8. Checkpoint writes last. | Checkpoints stay provider-agnostic. Do not invent a hash from `lastBlock`. |
| Fencing | Session lock, fence epoch, deferred commit triggers. `WRITER_FENCING_MIGRATION_APPLIED`, `WRITER_COMMIT_FENCE_MIGRATION_APPLIED`, and `LIVE_PRODUCTION_ACTIVATION_APPROVED` stay false. | Only the fenced writer mutates canonical tables. |
| Reorg | Parent mismatch rereads the 64-block window, locates a common ancestor, rewinds evidence, then continues. Deeper than 64 refuses. | Provider reorg notices are hints. Local rewind still runs. |
| Replay / backfill / shards | `indexer/discovery/backfill.ts`, `replay.ts`, `shard.ts`, `historical-metrics.ts`. History checkpoints do not collide with live cursors. | Historical repair stays an explicit writer command. |
| V2 projector | Factory `0x8bcEaA40B9AcdfAedF85AdF4FF01F5Ad6517937f` from start block 8928. `PairCreated`, `Swap`, `Sync`. Catch-up indexes factory `PairCreated` only. | Keep. `PairCreated` is not trade coverage. |
| V3 projector | `lib/discovery/v3.ts` `applyV3Logs`. Factory documented `0x1f7d7550B1b028f7571E69A784071F0205FD2EfA`. `PoolCreated`, `Swap`, `Mint`, `Burn`. Live poller false. Start block null. `DISCOVERY_VENUES=uniswap-v3` is rejected. | Keep the offline projector. Do not enable live V3 in this evaluation. |
| V4 projector | PoolManager `0x8366a39CC670B4001A1121B8F6A443A643e40951` from start block 9070. `Initialize`, `Swap`, `ModifyLiquidity`. Market identity is `PoolId`. Swap applies only to a known pool. Catch-up still reads PoolManager `Initialize` and `Swap`. It skips `ModifyLiquidity` and trader `from` lookups. | Keep. PoolManager is a singleton; there is no per-pool V4 contract. V4 catch-up is pool discovery plus swaps. |
| Liquidity | V2 `Sync` reserves can persist. V4 `ModifyLiquidity` is a signed delta and is not persisted as verified liquidity. V3 mint/burn amounts are position deltas. Absolute V4 liquidity needs StateView. | Targeted RPC state reads remain required. |
| Read API | `app/api/discovery/*` is GET-only. | Do not add a webhook route to this API. |
| Budget model | `lib/discovery/alchemy-catchup-budget.ts` and `scripts/validate-discovery-alchemy-request-counts.ts`. Offline. | Keep as the Alchemy Free baseline. |

Recorded checkpoints used by the budget model: head `122049283`, V2 last `122046236`, V4 last `121787235`, V2 pair count `44783`. Canonical timestamp notes also record those V2/V4 lasts.

## Operator dashboard findings used as facts

QuickNode:

- Robinhood Mainnet supports Block with Receipts in Streams.
- Historical block `122046172` was retrieved. Hash `0x4b5af92753b99b2f272a790f96853b87e2976dce1a3b0ff50eb8cc30b8252875` matches the previously verified Alchemy canonical header.
- Raw block, transactions, and receipts are present in the sample.
- Webhook destination and payload filtering are available.
- No stream was authorized or activated.

Goldsky:

- Robinhood Mainnet lists 11 datasets. Testnet lists 10.
- Raw Logs: `robinhood_mainnet.raw_logs` version `1.1.0`, with block number/hash, transaction hash/index, log index, address, data, topics, and block timestamp.
- Raw Blocks includes number, hash, parent hash, timestamp, logs bloom, transaction root, receipts root, and other block fields.
- Additional datasets include balances, enriched transactions, ERC-20 transfers, scaled UI ERC-20 transfers, native transfers, raw traces, and stock token transfers.
- Webhook, PostgreSQL, AWS S3, and AWS SQS destinations are available.
- Account displays $100 starter credits.
- No pipeline or sink was authorized or activated.

## Comparison of the four options

Measured Alchemy figures come from the offline budget script at this checkpoint. Public price lists are assumed and dated from documentation retrieved on December 23, 2026. Account-specific QuickNode credit multipliers were not signed in.

Robinhood block rate used by the existing model: 561,000 blocks/day, 16,830,000 blocks in a 30-day month.

### 1. Optimized Alchemy RPC polling

This is the current writer path: dedicated `DISCOVERY_RPC_URL`, 10-block `eth_getLogs` on Alchemy Free, 3x reconcile, V2 topic scan near head, canonical header reads, 8 confirmations.

| Dimension | Finding |
| --- | --- |
| Historical coverage | Possible. Frozen-head catch-up snapshot is 5,280,820 CU and fits the 30M CU monthly allowance. V2 catch-up indexes factory `PairCreated` only. V4 catch-up still reads PoolManager `Initialize` and `Swap`, without `ModifyLiquidity` or trader `from` lookups. Catch-up marks the live window incomplete for metrics. `applyLiveWindow` can still persist swaps when storage mode allows. V2 trade coverage remains `uniswap-v2-events` replay. |
| Moving-head convergence | Does not converge on Alchemy Free 300 CU/s. Moving-head catch-up with retry is 17,179,030 CU and 15.91 hours at the Free rate, and stay-live exceeds the Free rate, so the backlog does not close. |
| Completeness | `getLogsSafe` fail-closed remains the strongest completeness check today. Residual risk: a provider that returns the same empty page on the primary query and both reconcile halves. Topic-only scan was not live-probed. |
| Delivery ordering | Writer polls confirmed ranges in block order. |
| Empty blocks | A successful empty `eth_getLogs` page still advances the checkpoint after canonical assessment. |
| Reorg notifications | None from the provider. Local parent-hash check and 64-block rewind. |
| Duplicate delivery | Idempotent unique keys. Re-polling a window is safe. |
| Replay | Existing replay and backfill commands. |
| Downtime recovery | Resume from checkpoint. No provider cursor to repair. |
| Throughput | Free: 10-block range and 300 CU/s. Stay-live `eth_getLogs` alone is 350.625 CU/s. Full stay-live model is 827.22 CU/s. Public PAYG lists unlimited `eth_getLogs` range on Robinhood Mainnet and 10,000 CU/s. That PAYG range was not live-probed here. Any `alchemy.com` URL still forces the writer 10-block cap and the local 300 CU/s pacer. `DISCOVERY_GETLOGS_MAX_BLOCKS` can lift the range cap. The CU/s pacer cannot. |
| Storage | Existing PostgreSQL catalog. No extra ingest store. |
| Cost | Free cannot stay live. PAYG dollar figures are in the estimates section. |

Alchemy Free remains insufficient for moving-head stay-live. Paid Alchemy cannot reuse the indexer unchanged. Any `alchemy.com` URL still forces a 10-block `eth_getLogs` cap and a local 300 CU/s pacer in `lib/discovery/writer-rpc.ts`. `DISCOVERY_GETLOGS_MAX_BLOCKS` can lift the range cap. The CU/s pacer cannot. A PAYG capability probe does not by itself make stay-live converge. The required writer-limit change is listed for discussion only and is not implemented here.

### 2. QuickNode Block with Receipts streaming

Operator evidence shows the dataset exists on Robinhood Mainnet and that one historical block matches the Alchemy canonical hash. Public Streams docs list Robinhood Block with Receipts at 40 credits per block. Filters reduce payload size and do not reduce credits.

| Dimension | Finding |
| --- | --- |
| Historical coverage | Streams backfill can cover a block range. Full history from V2 start block 8928 through the recorded head is 122,040,356 blocks, about 4.88 billion credits at 40 credits/block. Remaining live gaps at the recorded checkpoints are small for V2 (3,047 blocks) and larger for V4 (262,048 blocks). Backfill was not activated. |
| Moving-head convergence | Tip streaming delivers every block, including empty blocks, so a healthy stream can stay at the confirmed head without 10-block `eth_getLogs` polling. Convergence still depends on writer persist speed and confirmation delay. |
| Completeness | Receipts contain the logs the current single-block verifier already wants. Completeness is still not proven by the stream alone. The writer must compare streamed receipts with an independent RPC read on disagreement, gaps, or sampled windows. |
| Delivery ordering | Public docs say Streams delivers sequential batches and waits for webhook 2xx before the next batch. |
| Empty blocks | Block with Receipts includes empty blocks. That matches checkpoint advancement. A logs-only dataset would not. |
| Reorg notifications | Public docs describe parent-hash detection, optional restream on paid plans, and `reorgs` / `blocks_reorged` metadata. Restream was not dashboard-verified on this account. Local rewind remains mandatory. |
| Duplicate delivery | Retries and restreams can repeat a block. Staging must key on chain, block number, and block hash. |
| Replay | Stream backfill plus existing writer replay. |
| Downtime recovery | Public webhook docs: retries, then the stream pauses after repeated failure. Recovery needs the last staged block and a backfill or RPC fill of the gap. |
| Throughput | Tip delivery is per block, not per `eth_getLogs` window. Writer decode and persist become the limit. |
| Storage | Raw Block with Receipts for 16.83M blocks/month is large. Exact payload bytes were not measured. Staging retention must be bounded. |
| Cost | 673.2M credits/month for tip Block with Receipts. That exceeds Accelerate 450M and fits Scale 950M on the public plan table. Historical full backfill does not fit a self-serve monthly pool. |

QuickNode is the stronger stream candidate for empty-block handling and receipt-level V2/V3/V4 logs. It still cannot write canonical tables, and it still needs RPC verification.

### 3. Goldsky Raw Blocks and Raw Logs pipelines

Operator evidence shows both datasets on Robinhood Mainnet. Raw Logs alone cannot advance empty-block checkpoints. Raw Blocks plus Raw Logs together can reconstruct the same header and log inputs the writer already consumes.

| Dimension | Finding |
| --- | --- |
| Historical coverage | Dataset `start_at` can begin at a historical block. Full-chain Raw Logs volume was not measured. Existing PostgreSQL history should be kept; Goldsky is not a reason to rebuild it. |
| Moving-head convergence | A live pipeline can follow the tip if worker size keeps up. That was not measured. |
| Completeness | Raw Logs omit blocks with no logs. Completeness requires Raw Blocks, gap detection, and RPC verification. Enriched transfer datasets are not Uniswap V2/V3/V4 coverage. Raw traces can help later contract scanning; they do not by themselves identify every contract. |
| Delivery ordering | Public Turbo docs say ingestion checks hash continuity. Sink order is not a substitute for local parent-hash checks. |
| Empty blocks | Handled only if Raw Blocks is consumed. |
| Reorg notifications | Public Turbo docs: `_gs_op` `c` insert and `d` delete. PostgreSQL sinks with a primary key can apply deletes. Webhook, S3, and SQS are append-only; the consumer must apply deletes. Robinhood `_gs_op` behavior was not live-verified. |
| Duplicate delivery | At-least-once delivery is the safe assumption. Stage by dataset primary key and `_gs_op`. |
| Replay | Pipeline restart from a block, plus writer replay. |
| Downtime recovery | Pipeline checkpointing is a Goldsky concern. Writer recovery still uses Discovery checkpoints. A paused Starter pipeline after credits expire is a hard stop. |
| Throughput | Depends on pipeline size. Unmeasured. |
| Storage | Unfiltered Raw Logs plus Raw Blocks for a 16.83M-block month is large. Filtering after read still bills 5% of pre-filter input rows on Turbo. |
| Cost | Starter $100 credits are one-time. Public rates bill Starter pipeline usage from the first unit. Starter allows 1 running Turbo pipeline. Raw Blocks plus Raw Logs as two always-on pipelines is a Scale design. Starter $100 cannot fund that, and Starter concurrency is also insufficient. One always-on small pipeline is about $84/month of worker time before writes. Two pipelines exceed $100 before a month of writes. Scale is the realistic ongoing plan. |

Goldsky PostgreSQL, S3, or SQS sinks must not target `pairfi_discovery` canonical tables. A Goldsky Postgres sink into a separate staging database would be new hosted infrastructure and is not approved here.

### 4. Hybrid streaming with RPC verification and targeted state reads

Streaming supplies near-head blocks and receipts or raw logs. The existing writer remains the only canonical mutator. `DISCOVERY_RPC_URL` remains the fail-closed verification transport for chain id, headers, sampled receipts or `eth_getLogs`, and targeted state reads (`getReserves`, StateView `getLiquidity` / `getSlot0`, ERC-20 metadata).

| Dimension | Finding |
| --- | --- |
| Historical coverage | Keep existing checkpoints and tables. Use RPC or a bounded stream backfill only for remaining gaps. Do not rebuild the catalog from a stream. |
| Moving-head convergence | Stream removes the Alchemy Free 10-block and 300 CU/s stay-live ceiling. Hybrid verification of every consumed block is expensive. At 16.83M blocks/month and 20 CU `eth_getBlockByNumber`, that is about 336.6M CU/month before receipts, `getLogsSafe` samples, or StateView reads. A sampled verification design is assumed and unmeasured. |
| Completeness | Hybrid is best of the four only if it reuses the same fail-closed `getLogsSafe` check that remains strongest today. Every streamed block still needs a hash check, empty blocks must be present, receipt logs must be decoded by the existing projectors, and disagreement must trigger `getLogsSafe` or a receipt reread. |
| Delivery ordering | Stage in block order. Writer consumes contiguous staged ranges only. |
| Empty blocks | Require Block with Receipts or Raw Blocks. |
| Reorg notifications | Accept provider notices, then run existing `assessIndexerWindow` rewind. |
| Duplicate delivery | Staging upsert. Canonical unique keys remain the second line. |
| Replay | Writer replay stays authoritative. Stream replay refills staging only. |
| Downtime recovery | Resume from Discovery checkpoint. Fill staging gaps from stream backfill or RPC. |
| Throughput | Stream for ingest, RPC for proof and state. |
| Storage | Adds a durable staging store. Canonical schema stays. |
| Cost | Stream or pipeline cost plus RPC verification. Verifying every consumed block at 20 CU `eth_getBlockByNumber` is about 336.6M CU/month before receipts, `getLogsSafe` samples, or StateView reads. Exact hybrid RPC CU was not measured. Do not treat that verification bill as far below current stay-live `getLogs` unless a sampled design is used and labeled assumed. |

## V2 / V3 / V4 coverage notes

### V2

- Factory discovery is `PairCreated` on `0x8bcEaA40B9AcdfAedF85AdF4FF01F5Ad6517937f` from block 8928.
- Live catch-up more than 10,000 blocks behind reads factory `PairCreated` only. That advances pool discovery and does not index trades.
- Near-head Swap/Sync currently needs either 40-address chunks or the unprobed topic scan, then a known-pair filter.
- `Sync` reserves are the only liquidity evidence this writer persists. Historical reserves are not live USD liquidity.
- Streaming receipts can supply `PairCreated`, `Swap`, and `Sync` without the recorded 44,783-pair address scan, after the pair is known from `PairCreated`. Pair count 44,783 remains not re-read.
- Goldsky ERC-20 transfer datasets are not V2 Swap/Sync coverage.

### V3

- Decoder and engine paths exist: `PoolCreated` only from the documented factory; `Swap`, `Mint`, and `Burn` only for pools already created in the store.
- Live polling is off. Start block is unproven. Production activation notes still say leave V3 live polling off.
- Mint/burn amounts are not reserves and not USD liquidity.
- A receipt stream would make V3 log capture cheaper than per-pool polling, but enabling V3 still needs a proven start block, a live-poller or stream-consumer gate, and a separate approval.
- This evaluation does not enable V3.

### V4

- Pool discovery is `Initialize` on the PoolManager singleton. Identity is `PoolId` (`bytes32`), not a pool contract address.
- V4 catch-up still reads PoolManager `Initialize` and `Swap`. V4 catch-up is pool discovery plus swaps, without `ModifyLiquidity` or trader `from` lookups.
- `Swap` applies only when that `PoolId` is already known. Unknown-pool swaps increment `swapsUnknownPool` and must keep the window incomplete.
- Catch-up marks the live window incomplete for metrics. `applyLiveWindow` can still persist swaps when storage mode allows.
- `ModifyLiquidity` is indexed in memory near head and dropped at persist. Absolute liquidity requires StateView `0xF3334192D15450CdD385c8B70e03f9A6bD9E673b`.
- Near-head V4 currently does `eth_getTransactionByHash` for trader identity. Catch-up skips that lookup. Block with Receipts includes transactions, which can supply `from` without that extra lookup after verification.
- PoolManager event identification is address plus topic0: `Initialize`, `Swap`, `ModifyLiquidity`. Other PoolManager logs are not markets.
- Raw logs can carry those events. They do not prove hook safety, quote quality, or trading eligibility.

## Provider-switch and checkpoint preservation

Canonical checkpoints and historical rows live in PostgreSQL, not in Alchemy, QuickNode, or Goldsky.

A provider or account switch can keep the current backend if all of the following hold:

1. The new verification RPC is a dedicated HTTPS `DISCOVERY_RPC_URL` for chain 4663. Public Robinhood RPC remains refused.
2. Stored `CanonicalBlock` hashes for the checkpoint window match headers from the new RPC. A hash mismatch is a stop. Do not rewrite hashes to fit the new provider.
3. `DiscoveryIndexerState.lastBlock` / `safeBlock` stay unchanged across the switch. Resume remains `safeBlock + 1`.
4. Historical catalog, swaps, `HistoricalV2Event`, and metric buckets stay in `pairfi_discovery`. A new provider fills gaps; it does not replace those tables.
5. Stream or pipeline cursors are staging cursors only. They never become `DiscoveryIndexerState`.
6. The fenced writer remains the only mutator. A Goldsky or QuickNode PostgreSQL destination, if ever used, writes a staging database the writer reads.

Alchemy account rotation is already the intended `DISCOVERY_RPC_URL` isolation model. Moving verification RPC from Alchemy to QuickNode RPC, or keeping Alchemy RPC while ingesting QuickNode or Goldsky streams, does not require a new catalog schema.

What does not preserve checkpoints: letting a sink write canonical tables, treating a stream tip as the checkpoint, or resetting `lastBlock` because a new provider's head differs.

## Delivery mechanism

Recommended for discussion: authenticated webhook into a durable staging store, then the existing writer.

Reasons:

- QuickNode and Goldsky dashboards both offer webhooks. Operator findings confirm that.
- Direct PostgreSQL sinks would let an external provider write a database. Canonical tables are forbidden. A separate staging database is extra hosted infrastructure and is not approved.
- S3 and SQS are durable, but they also require hosted infrastructure that this evaluation must not provision.
- Webhook-only memory or request handling is not enough. QuickNode retries then pauses. Goldsky webhook delivery is append-only and can carry reorg deletes. Downtime without durable staging loses the ability to prove a contiguous range.
- The read-only Discovery API must not receive these webhooks.

Staging requirements, not implemented:

- Separate from canonical tables
- Idempotent on chain id, block number, block hash, and provider delivery id
- Persist before HTTP 2xx
- Writer reads staging, verifies headers through `DISCOVERY_RPC_URL`, then uses existing projectors and fencing
- Bounded retention after the canonical checkpoint passes the staged block

Until a staging design is approved, the current RPC poller remains the only implemented ingest path.

## Monthly consumption estimates

Measured means the offline Alchemy model at this checkpoint, or an operator dashboard observation. Assumed means public price lists, unmeasured log density, or unmeasured payload size.

### Alchemy RPC polling

| Case | CU / month | USD | Basis |
| --- | --- | --- | --- |
| Low | 5.28M frozen catch-up, then stay-live cannot continue on Free | $0 on Free until the 30M cap, then the writer cannot stay live | Measured frozen catch-up 5,280,820 CU. Measured stay-live getLogs 350.625 CU/s vs Free 300 CU/s. |
| Normal | Full stay-live model 2,144,142,000 CU | PAYG about $980 | Measured 71,471,400 CU/day. Assumed PAYG $0.50/M for the first 300M CU, then $0.45/M. |
| High | Normal plus 25% retry/headroom, about 2.68B CU | PAYG about $1,221 | Assumed headroom. Cap-fallback address chunks would be much higher and were not used as the high case. |

GetLogs-only stay-live is 908,820,000 CU/month, about $424 on the same assumed PAYG rates. That figure is the accepted 350.6 CU/s fact, not the full writer loop.

PAYG also lists unlimited `eth_getLogs` range on Robinhood Mainnet. Larger windows would change request counts. That change is assumed until probed. The current writer still forces a 10-block cap and a local 300 CU/s pacer on any `alchemy.com` URL. `DISCOVERY_GETLOGS_MAX_BLOCKS` can lift the range cap. The CU/s pacer cannot. A PAYG probe does not by itself make stay-live converge.

### QuickNode Block with Receipts

| Case | Credits / month | Plan sketch | Basis |
| --- | --- | --- | --- |
| Low | Tip only 673.2M | Scale $499 monthly, 950M credits included | Measured block rate from the local model. Assumed 40 credits/block from public Robinhood Streams table. Account multiplier not signed in. |
| Normal | Tip plus remaining V4 gap 262,048 blocks, about 10.5M credits | Still Scale | Measured checkpoint gap. Assumed same credit rate. |
| High | Tip plus full history from block 8928, about 4.88B credits | Scale plus overage, roughly $2,500+ before RPC verification | Assumed full backfill. Not required if existing history is preserved. |

Filters do not reduce QuickNode Streams credits. Logs-only at 20 credits/block would be 336.6M credits and would omit empty-block receipts. That dataset is not the recommended completeness source.

### Goldsky Raw Blocks + Raw Logs

Log density was not measured. Cases assume 0.5 / 2 / 8 logs per block.

| Case | Writes / month | Scale sketch | Basis |
| --- | --- | --- | --- |
| Low | Raw Blocks 16.83M + 0.5 logs/block | About $388 including two small pipelines | Assumed density. Assumed Scale rates after December 4, 2026: 750 worker-hours free, then $0.115/hour; first 1M writes free, then $1.20 per 100k; plus 5% of input rows. |
| Normal | 2 logs/block | About $706 | Same assumed rates, including 5% of input rows. |
| High | 8 logs/block | About $1,978 | Same assumed rates, including 5% of input rows on blocks plus logs. Reorg deletes would add writes. This matches the hybrid review high case. An earlier sketch of about $1,341 omitted that 5% billing. |

Starter allows 1 running Turbo pipeline. Raw Blocks plus Raw Logs as two always-on pipelines is a Scale design. Starter $100 cannot fund that, and Starter concurrency is also insufficient. One small pipeline is about $84 of worker time before writes. Those Starter figures are assumed from public docs; the dashboard $100 balance is an operator finding. All Goldsky dollar sketches in this table remain assumed. Log density was not measured.

### Hybrid

| Case | Sketch | Basis |
| --- | --- | --- |
| Low | QuickNode Scale tip stream plus a sampled Alchemy PAYG verification budget | Assumed sampled verification. Unmeasured. Verifying every consumed block is about 336.6M CU/month at 20 CU `eth_getBlockByNumber` before receipts, `getLogsSafe` samples, or StateView reads. That every-block figure is not claimed to stay far below current stay-live `getLogs`. |
| Normal | Same, plus Goldsky as an alternate staging source if QuickNode is unavailable | Assumed. Dual ingest is not required. |
| High | QuickNode or Goldsky plus PAYG RPC catch-up of a large gap | Assumed. |

## Provider-specific limitations

Alchemy:

- Free: 10-block `eth_getLogs`, 300 CU/s, 30M CU/month. Measured stay-live getLogs already exceeds 300 CU/s.
- Any `alchemy.com` URL, including a paid URL, still forces the writer 10-block cap and the local 300 CU/s pacer. `DISCOVERY_GETLOGS_MAX_BLOCKS` can lift the range cap. The CU/s pacer cannot.
- Writer CU table uses `eth_blockNumber` 20. Current public Alchemy docs list 10. Local estimates stay on the writer table.
- PAYG range and throughput were not live-probed in this evaluation. A PAYG capability probe does not by itself make stay-live converge.
- Topic-only V2 scan remains unprobed.

QuickNode:

- Streams credits are per block processed. Filtering does not reduce them.
- Full historical Block with Receipts backfill is a multi-billion-credit job.
- Restream-on-reorg is documented for paid plans and was not confirmed on this account.
- Webhook ingest needs a reachable authenticated endpoint. None was provisioned.
- Trial credits cannot carry 673M monthly tip credits.

Goldsky:

- Raw Logs omit empty blocks.
- Dataset version on Robinhood is `1.1.0`; public examples for other chains often show `1.0.0`. Schema details beyond the operator field list were not live-read.
- Turbo bills 5% of pre-filter input rows.
- Starter credits are one-time and pause resources at zero.
- Starter allows 1 running Turbo pipeline. Two always-on Raw Blocks and Raw Logs pipelines need Scale concurrency as well as Scale budget.
- PostgreSQL sink writes are incompatible with canonical tables.
- `$100` starter credits are not a production ingest budget.
- Mirror is legacy; public docs say Turbo replaced it. The dashboard product in use was not re-opened here.

All providers:

- No provider payload is canonical until the writer verifies chain 4663 headers.
- No provider may write `CanonicalBlock`, checkpoints, catalog, swaps, or liquidity tables.

## Required engineering changes

None of these are authorized to implement now.

If Alchemy PAYG polling is chosen:

- Probe PAYG `eth_getLogs` range, CU/s, and historical headers on chain 4663.
- Change writer limits so a paid `alchemy.com` URL is not forced onto the Free 10-block `eth_getLogs` cap and the local 300 CU/s pacer. `DISCOVERY_GETLOGS_MAX_BLOCKS` can lift the range cap today. The CU/s pacer has no equivalent override. A PAYG capability probe does not by itself make stay-live converge.
- Keep `getLogsSafe`, fencing, and checkpoints.
- Recompute the budget with the probed range and any writer-limit change.
- Do not implement that writer-limit change in this evaluation.

If hybrid streaming is chosen:

- Add a dedicated ingest receiver, not a Discovery API route.
- Add durable staging tables or an equivalent local store, outside canonical tables.
- Teach the writer to consume contiguous staged blocks, still through `assessIndexerWindow` and projectors.
- Keep `DISCOVERY_RPC_URL` for verification and state reads.
- Reuse fail-closed `getLogsSafe` for completeness. Hybrid is best only if it keeps that same check.
- If every consumed block is header-verified, budget about 336.6M CU/month at 20 CU `eth_getBlockByNumber` before receipts, `getLogsSafe` samples, or StateView reads. A sampled verification design must be labeled assumed.
- Add gap fill, duplicate, reorg, and downtime tests.
- Keep V3 live ingest off until its own gate.
- Keep writer activation flags false until a later activation approval.

If Goldsky is chosen as a source:

- Consume Raw Blocks and Raw Logs together.
- Treat two always-on Raw Blocks and Raw Logs pipelines as a Scale design. Starter allows 1 running Turbo pipeline and cannot fund or run that pair.
- Apply `_gs_op` deletes in staging.
- Do not point a sink at `pairfi_discovery`.

## Recommended architecture for discussion

Keep the current fenced Discovery writer, PostgreSQL schema, canonical validation, checkpoints, and V2/V4 projectors.

Near term, paid Alchemy RPC polling still needs a writer-limit change. A capability probe alone does not make stay-live converge, because any `alchemy.com` URL still forces the 10-block `eth_getLogs` cap and the local 300 CU/s pacer. `DISCOVERY_GETLOGS_MAX_BLOCKS` can lift the range cap. The CU/s pacer cannot. That writer-limit change is discussion only and is not implemented here.

The provider-independent path, if streaming is later approved, is hybrid:

1. Stream QuickNode Block with Receipts, or Goldsky Raw Blocks plus Raw Logs, into durable staging through an authenticated webhook.
2. Verify consumed blocks against `DISCOVERY_RPC_URL` headers. Verifying every consumed block is about 336.6M CU/month at 20 CU `eth_getBlockByNumber` before receipts, `getLogsSafe` samples, or StateView reads. A sampled verification design is assumed.
3. Decode staged receipts or logs with the existing V2/V3/V4 projectors, and keep fail-closed `getLogsSafe` as the completeness check. Hybrid is best only if it reuses that same check.
4. Use targeted RPC reads for metadata, V2 reserves, and V4 StateView liquidity.
5. Advance only the existing Discovery checkpoints, inside the writer fence.
6. On provider or account switch, keep PostgreSQL history and hashes; change only the verification URL and the staging source.

Goldsky Raw Logs alone is not sufficient. QuickNode logs-only is not sufficient. Direct sink writes into canonical tables are not acceptable. Replacing the indexer is not recommended.

## Remaining blockers

- Writer activation flags remain false. `WRITER_COMMIT_FENCE_MIGRATION_APPLIED` remains false. This evaluation does not start a writer.
- No stream, pipeline, webhook, or sink is authorized.
- Topic-only V2 `eth_getLogs` is unprobed.
- Alchemy PAYG range and CU/s on this account are unprobed. Any `alchemy.com` URL still forces the writer 10-block cap and the local 300 CU/s pacer until a later writer-limit change.
- Hybrid verification of every consumed block is about 336.6M CU/month before receipts, `getLogsSafe` samples, or StateView reads.
- QuickNode account credit multiplier, restream-on-reorg, and payload size are unverified.
- Goldsky Robinhood `_gs_op`, empty-block Raw Blocks continuity, and logs-per-block volume are unverified. Starter allows 1 running Turbo pipeline.
- V3 start block is unproven; live V3 remains off.
- Absolute V4 liquidity still needs StateView reads.
- No ingest staging schema or webhook host exists.
- Production writer start, flag changes, and hosted ingest infrastructure remain separately gated.
- Search worktree and paused Agent 2 / Agent 3 worktrees were out of scope and were not modified.

## Exact next approval required

Approve a discussion decision only:

1. Stay on RPC polling and authorize a later Alchemy PAYG capability probe plus a later writer-limit change for the `alchemy.com` 10-block cap and 300 CU/s pacer, or
2. Authorize a later hybrid design review for webhook staging plus RPC verification that reuses fail-closed `getLogsSafe`.

That approval must not activate a QuickNode stream, a Goldsky pipeline or sink, a webhook endpoint, a writer, or any flag. Implementation, paid-plan changes, and production activation each need their own later approval.

## Evaluation controls

- No streams activated.
- No pipelines activated.
- No webhooks or sinks activated.
- No live provider RPC called.
- No secrets printed.
- No writer started.
- No database written.
- No flags changed.
- Search worktree unchanged.
- Consolidation worktree change is this evaluation note only.
- `WRITER_COMMIT_FENCE_MIGRATION_APPLIED` remains false.
- No writer-limit change was implemented.

## Addendum: Option 2 hybrid design review at finalized head 144795056

This addendum preserves the evaluation above. It does not replace those findings. The user selected Option 2: hybrid provider-independent ingestion design review, while retaining optimized RPC polling as a supported method. That selection is not implementation approval.

The recorded head `122049283` and frozen catch-up snapshot `5,280,820` CU in the sections above are historical to that earlier head. They are obsolete for current catch-up sizing. The finalized head for the follow-on review is `144795056`. Stored live checkpoints remain V2 `122046236` and V4 `121787235`. Resume remains V2 `122046229` and V4 `121787228`.

Follow-on documentation, still review only:

- `docs/discovery/discovery-catchup-recalculation-144795056-v1.md` — V2/V3/V4 spans, coverage facts versus unknown coverage, Free and assumed paid CU/time. Checkpoint hashes and probe totals in that note are previously accepted operator/review facts, not re-verified in this design-review pass.
- `docs/discovery/discovery-hybrid-ingestion-design-review-v1.md` — backfill versus near-head independence, costs, reusable versus missing components, discussion sequence.
- `docs/discovery/discovery-provider-independent-ingestion-interface-v1.md` — smallest ingest interface, capability-based config proposal, switching and completeness rules.
- `docs/discovery/discovery-alchemy-meeting-brief-v1.md` — meeting questions and credit/throughput requirements.

Current live catch-up at the new head is no longer a 5.28M CU Free job. Both live venues are more than 10,000 blocks behind, so V2 catch-up reads factory `PairCreated` only and V4 catch-up reads PoolManager `Initialize` and `Swap`. V3 coverage remains unknown. Writer hostname defaults and activation flags are unchanged. No stream, pipeline, webhook, sink, writer, or limit lift is authorized by this addendum.

## Addendum: provider independence without Alchemy credits

The evaluation above is preserved. Engineering proceeds on available Alchemy, QuickNode, and Goldsky resources. Alchemy startup credits will not be received and are not an engineering dependency. Local adapter and offline-validation work is recorded in `docs/discovery/discovery-provider-independent-ingestion-implementation-v1.md`. Production activation remains a later approval.
