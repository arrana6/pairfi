# Bottlenecks and optimizations v1

Analysis date: 2026-12-25. Recommendations only. No runtime change.

Canonical integrity and trading eligibility stay intact.

## Bottlenecks

| Bottleneck | Evidence | Effect |
| --- | --- | --- |
| Alchemy Free 10-block getLogs | writer defaults | Live catch-up 859.43M CU |
| Alchemy Free 300 CU/s | writer defaults | Stay-live 827.22 CU/s cannot run |
| Alchemy Free 30M CU/month | documented | Even assumed 2,000-block catch-up 36.49M CU exceeds one Free month |
| Stay-live overhead | timestamps, heads, assumed V4 tx lookups | Range lift alone leaves ~494 CU/s because near-head windows stay 200 blocks |
| Writer catch-up batch cap 2,000 | writer rules | Caps above 2,000 do not reduce this catch-up job |
| History cursors absent | inventory | Remaining catalog work unknown; worst-case labels only |
| V2 events cursor absent | inventory | Trade coverage incomplete after pool-discovery catch-up |
| V4 retention gap | 87,904 unretained swaps | Raw trade history incomplete |
| Unverified providers | owner inventory | Cannot count toward guaranteed coverage |
| Graph 7M blocks / 5 GiB | documented Free | Less than monthly chain growth |
| Pinax $25 shared | documented Free | Less than monthly chain growth if used for history plus RPC |
| Self-hosted stub | no node | Plan C unavailable |
| Writer unstarted | inventory | User-facing freshness cannot advance |

## Optimization evaluation

| Optimization | Status | Cost effect | Integrity constraint |
| --- | --- | --- | --- |
| Shared filtered Substreams extraction | Designed; fixture adapter; multipliers unverified | Avoids three venue-stream bills if one module is billed once per block | Substreams output is not canonical proof |
| Avoid separate full-history passes | Designed as independent history/event cursors; not activated | High, if catalog/events/headers share one historical pass | Do not skip unscanned gaps |
| Adaptive log ranges | Implemented in writer windowing | High once provider cap exceeds 10 | Cap-sized pages still fail closed |
| Selective historical verification | Designed as hybrid samples | Can cut archive CU versus every-block reads | Checkpoint hashes, reorg rewind, and gap records remain mandatory |
| Caching, deduplication, request coalescing | Staging/dedup exist offline | Medium; reduces repeated header/head reads | Cached headers must match canonical hashes |
| Historical vs near-head scheduling | Designed; one fenced writer | Prevents backfill from starving tip freshness | One canonical mutator |
| Reorg recovery and checkpoint preservation | Implemented in canonical path | Cost of rewind is required | Never weaken |
| Egress reduction | Designed for filtered Substreams | Protects Graph 5 GiB and Pinax $150/TiB | Empty-block proof still required |
| User-facing freshness priorities | Coverage ledger fail-closed | Does not reduce chain cost; prevents false completeness | Stale or gapped coverage fails closed |
| Discovery and trading quota isolation | Implemented in quota ledger and writer URL rules | Prevents trading from consuming discovery CU and the reverse | Do not merge budgets |

## Engineering assistance that would reduce Alchemy cost

If Alchemy engineering later helps, the valuable items are capability facts and safe range/CU settings, not a silent limit lift:

- Confirm 4663 `eth_getLogs` range, 10,000-log behavior, and empty-page completeness.
- Confirm archive depth from 8928/9070.
- Confirm `eth_getBlockReceipts` identity fields.
- Confirm CU costs for the writer methods.
- Recommend a sampled verification pattern that still detects incomplete pages.
- Isolate a discovery app from trading keys.

A paid plan without a later writer-limit approval does not realize paid range or CU/s.

## What not to optimize away

- 3× `getLogsSafe` reconcile, unless an independent completeness proof replaces it
- Canonical hash checks
- Fail-closed unknown-pool handling
- Trading eligibility rules
- Discovery/trading quota isolation
