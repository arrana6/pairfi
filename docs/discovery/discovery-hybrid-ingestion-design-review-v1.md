# Discovery hybrid ingestion design review v1

Review only. Option 2 was selected for discussion: hybrid provider-independent ingestion, while retaining optimized RPC polling as a supported method. This is not implementation approval.

Checkpoint: `76d3f2ecfff9d0f40eaa8804cce6a3d925cd4a25`.
Finalized head: `144795056`.
Companion files:

- `docs/discovery/discovery-provider-independent-ingestion-evaluation-v1.md` (preserved)
- `docs/discovery/discovery-catchup-recalculation-144795056-v1.md`
- `docs/discovery/discovery-provider-independent-ingestion-interface-v1.md`
- `docs/discovery/discovery-alchemy-meeting-brief-v1.md`

No live RPC, stream, pipeline, webhook, sink, writer, or database write was used.

## Decision under review

Keep the fenced writer, PostgreSQL schema, canonical validation, checkpoints, and V2/V4 projectors.

Near-head ingestion may later come from QuickNode Block with Receipts or Goldsky Raw Blocks plus Raw Logs. Historical backfill may later come from RPC or a bounded provider backfill. Both paths must feed the same writer. Optimized Alchemy RPC polling remains supported.

Providers do not write canonical tables. The Discovery API does not ingest.

## Backfill versus near-head independence

Historical backfill and near-head ingestion can be cursor-independent. They cannot be writer-independent.

| Concern | Finding |
| --- | --- |
| Checkpoints | Live cursors `uniswap-v2` / `uniswap-v4` do not collide with `*-history`, shards, or `uniswap-v2-events`. |
| Writer fence | Advisory lock `(4663, 910001)` and the fence row allow one canonical mutator. Two writer processes cannot both own canonical tables. |
| Canonical integrity | Both paths must verify chain 4663 headers. A stream tip is not a checkpoint. |
| Coverage gaps | Live catch-up more than 10,000 blocks behind does not index V2 Swap/Sync. Advancing the live cursor must leave trade coverage incomplete until `uniswap-v2-events` or a near-head trade scan fills it. |
| Skip prohibition | Missing history stays missing. The writer must not jump a live cursor over an unscanned trade or history gap and report complete coverage. |
| Resume | Live resume stays `safeBlock + 1`. History resume stays `lastBlock + 1` from the history cursor, or the proven start block. |
| Concurrency | A later design may time-slice one fenced writer between backfill and near-head. It may not run two canonical writers. |

Practical sequence that preserves integrity:

1. Keep live cursors where they are.
2. Near-head, once activated, follows the confirmed tip from those cursors or from a newly caught-up live cursor.
3. Historical catalog or event repair uses history / event cursors and cannot pass pool discovery.
4. If live catch-up runs first, report pool discovery separately from trades, liquidity, and V3.
5. Do not reset checkpoints to make a new provider look caught up.

Independence finding: backfill and near-head can proceed as separate coverage jobs with explicit gaps. They share one fenced writer, one canonical hash chain, and the same fail-closed completeness rules. Near-head success does not complete historical trade coverage.

## V2 / V3 / V4 discovery, decoding, coverage, liquidity

### V2

Reusable: factory discovery from block 8928, `PairCreated` / `Swap` / `Sync` decoders, known-pair filter, `Sync` reserve snapshots, `uniswap-v2-events` replay.

Catch-up against 144795048 is 22,748,820 blocks and reads `PairCreated` only. Trade coverage remains a separate cursor. Streaming receipts can supply Swap/Sync after the pair is known. Goldsky ERC-20 transfers are not V2 coverage.

Verified liquidity today is V2 `Sync` reserves, valued only when quote decimals and USD price exist. Historical reserves are not live USD liquidity.

### V3

Reusable: offline `applyV3Logs`, factory-only `PoolCreated`, known-pool Swap/Mint/Burn.

Missing: proven start block, checkpoint, live poller, history cursor, verified liquidity adapter. Live V3 stays off. Raw V3 logs would still not prove reserves or trading eligibility.

### V4

Reusable: PoolManager `Initialize` / `Swap` / `ModifyLiquidity` decoding, `PoolId` identity, catch-up that still reads Initialize and Swap.

Missing: persisted absolute liquidity. StateView reads remain required. Catch-up skips `ModifyLiquidity` and trader `from`. Receipt streams can supply `from` after verification. Unknown-pool swaps must keep the window incomplete.

## Reusable engineering and missing components

Reusable:

- `DISCOVERY_RPC_URL` fail-closed transport and chain 4663 check
- `getLogsSafe` 3x reconcile and single-block receipt match
- Canonical header assessment, 64-block reorg bound, rewind
- Fenced writer, advisory lock, checkpoint-last persist
- V2/V3/V4 projectors and event decoders
- History, replay, shard, and event cursors
- V2 Sync liquidity evidence
- Offline Alchemy budget model

Missing, not built here:

- Capability-based provider limits independent of hostname
- CU/s override equivalent to `DISCOVERY_GETLOGS_MAX_BLOCKS`
- Durable staging store outside canonical tables
- Authenticated ingest receiver that is not the Discovery API
- Writer consumer for contiguous staged blocks
- Independent completeness sampler against a second source
- V3 start-block proof and live gate
- V4 StateView verified-liquidity adapter
- Current production reads of history and `uniswap-v2-events` cursors

## Hardcoded Alchemy Free limits

`lib/discovery/writer-rpc.ts` treats any `alchemy.com` hostname as Free:

- `discoveryGetLogsBlockLimit` returns 10 unless `DISCOVERY_GETLOGS_MAX_BLOCKS` is set.
- `alchemyFreeCuBudgetEnabled` returns true for every `alchemy.com` URL.
- `discoveryWriterFetch` paces at 300 CU/s with no environment override.
- Tests in `scripts/validate-discovery-writer-rpc.ts` assert that a 2,000-block range override still leaves the Free CU budget enabled.

Related code: `getLogsSafe` splits to that cap; the budget model assumes Free 10-block and 300 CU/s; live V2 topic scan turns on when a provider block cap is set and pair count exceeds 40.

Proposal: explicit capability settings listed in the interface note. Defaults stay at today's safe limits. This review does not lift those limits in code.

## Cost scenarios

Measured means the offline writer-table model. Probe and dashboard facts cited from earlier PASS reviews are previously accepted operator/review facts; this design-review pass did not re-verify them. Assumed means public price lists, unmeasured log density, unmeasured payload size, or unprobed paid capability.

Robinhood model rate remains 561,000 blocks/day and 16,830,000 blocks/month.

### Historical live catch-up, V2+V4, head 144795056

| Case | What is included | CU or credits | USD / plan | Basis |
| --- | --- | --- | --- | --- |
| Low | Assumed paid 2,000-block RPC catch-up of the live gap only | 36,489,160 CU | PAYG about $18.24 at $0.50/M. Needs paid monthly CU: `36,489,160 > 30,000,000`. | CU measured from writer rules. PAYG range assumed. This row does not fit the Free 30M monthly cap. |
| Normal | Current Free 10-block live catch-up | 859.43M CU | Cannot finish on Free 30M CU/month. If billed at PAYG rates, about $402. | CU measured from writer rules. Head and last-block checkpoints are previously accepted facts. Checkpoint hashes were not re-verified in this pass. |
| High | Normal plus unknown V2 event replay of the live gap on Free | 859.43M + 458,616M CU | Not a Free job | Event cursor unknown. Worst case, not established remaining work. |

V3 is omitted from these totals because coverage is unknown.

QuickNode backfill of the live gaps at assumed 40 credits/block: V2 909,952,800 credits, V4 920,312,840 credits. Full V2 history from block 8928 is 5,791,444,840 credits. Full history is unnecessary if existing catalog rows are preserved.

### Ongoing ingestion, monthly

| Case | Sketch | Cost | Basis |
| --- | --- | --- | --- |
| Low | Hybrid tip stream plus sampled RPC verification | QuickNode Scale $499 monthly for 673.2M tip credits, plus assumed 10% header sample 33.66M CU (~$16.83 PAYG), plus targeted state reads | Tip credits assumed from public Robinhood 40 credits/block. Sample rate assumed. Every-block header verify is 336.6M CU/month before receipts or `getLogsSafe`. |
| Normal | Paid Alchemy RPC stay-live, current 10-block writer model | 2,144,142,000 CU, PAYG about $980 at $0.50/M then $0.45/M. FAQ flat $0.525/M would be about $1,126. | CU measured from the existing stay-live model. Prices assumed from public pages retrieved December 23, 2026. |
| High | Normal RPC stay-live plus 25% headroom, or QuickNode tip plus a large RPC gap fill | RPC about $1,221. Stream Scale plus overage if live gaps are also streamed. | Headroom assumed. Account QuickNode multiplier unverified. |

Goldsky Raw Blocks + Raw Logs, assumed density, Scale rates after December 4, 2026, two small pipelines. All Goldsky dollars below are assumed. Low, normal, and high include 5% input-row billing on blocks plus logs. The evaluation note uses the same assumed high case, about $1,978.

| Case | Logs/block | Monthly sketch |
| --- | ---: | --- |
| Low | 0.5 | About $388 assumed |
| Normal | 2 | About $706 assumed |
| High | 8 | About $1,978 assumed, with 5% input-row billing on blocks+logs |

Starter $100 and 1 Turbo pipeline cannot run the Raw Blocks + Raw Logs pair. Log density was not measured.

Storage and bandwidth:

- Canonical PostgreSQL stays. Hybrid adds bounded staging retention.
- QuickNode filters reduce payload, not credits.
- Exact receipt payload bytes were not measured.
- Writer currently forces Alchemy Free limits on any `alchemy.com` URL, so a paid plan change alone does not realize the paid RPC cases.

## Recommended implementation sequence for discussion

None of these steps is approved by this review.

1. Independent review of these documents.
2. Read-only production cursor inventory: history, `catalog-target`, `uniswap-v2-events`, pair count. No writer start.
3. Alchemy meeting: capability, archive, receipts, CU/s, monthly CU, 10k-cap behavior.
4. If RPC polling remains the near-term path: approved PAYG capability probe, then a later writer-limit change from hostname defaults to explicit capabilities. Do not lift limits before that probe.
5. If hybrid is chosen: approve staging schema and a non-API receiver design. Still no stream activation.
6. Implement adapters that only write staging. Writer remains the canonical mutator. Reuse `getLogsSafe`.
7. Prove empty-block, duplicate, reorg, gap, and credit-exhaustion tests offline.
8. Keep V3 off until start block and live gate are separately approved.
9. Writer activation flags stay false until a later activation approval.

## Review controls

- Existing evaluation note preserved.
- No TypeScript or runtime change.
- No safety limit lifted.
- Search worktree not modified.
- `.local-awsk-rds-proxy.json` not opened.

## Addendum: local architecture without Alchemy credits

The review findings above are preserved. Alchemy meeting and credit approval are optional commercial acceleration. They are not a blocker for local provider-independent architecture. The later implementation note is `docs/discovery/discovery-provider-independent-ingestion-implementation-v1.md`. Production activation tasks are not reordered. Writer flags stay false.
