# Alchemy meeting brief for Discovery ingestion

Discussion only. This brief does not authorize a plan change, a live probe, a writer-limit change, or a writer start.

Chain: Robinhood Mainnet 4663.
Verification URL class: dedicated `DISCOVERY_RPC_URL`. Public Robinhood RPC stays refused.
Finalized head used for sizing: `144795056`.
Writer CU table, not the public `eth_blockNumber` 10 CU listing, is the local estimate basis.

## What Discovery needs from Alchemy

Discovery needs a verification and polling transport that can:

1. Stay on chain 4663 with archive headers back through V2 start block 8928 and V4 start block 9070.
2. Serve `eth_getLogs` with a range and CU/s that can close a 22.7M-block live gap and then stay at the tip.
3. Serve `eth_getBlockByNumber`, `eth_getBlockReceipts`, `eth_getTransactionByHash`, and `eth_call` for canonical checks, V2 reserves, V4 StateView, and ERC-20 metadata.
4. Fail in a way the writer can detect: range errors, 429, cap-sized pages, and incomplete payloads.

The current writer still forces 10-block `eth_getLogs` and 300 CU/s on any `alchemy.com` URL. A plan upgrade without a later capability-config change will not change that runtime.

## Usage figures for discussion

This meeting brief did not re-run the probe, re-read production, or call RPC. Probe totals below are previously accepted operator/review facts from prior PASS reviews. They were not re-verified in this design-review pass.

| Item | Value | Basis |
| --- | --- | --- |
| Bounded live probe | 59 requests / ~2,235 CU | Previously accepted operator/review fact from a prior PASS review. Not re-verified in this design-review pass. |
| Independent review | 30 requests / 1,065 CU | Previously accepted operator/review fact from a prior PASS review. Not re-verified in this design-review pass. |
| Probe windows | empty tip window; 3 Swap + 3 Sync matching SQL; empty checkpoint window | Previously accepted operator/review facts. Not re-verified in this pass. |
| Stay-live getLogs | 350.625 CU/s | Offline model |
| Full stay-live | 827.22 CU/s, 2,144,142,000 CU/month | Offline model |
| Live catch-up at Free 10-block rules | 859,427,280 CU | Offline recalculation at finalized head 144795056, confirmed head 144795048 |
| Assumed 2,000-block catch-up | 36,489,160 CU | Offline recalculation. Paid range not probed. `36,489,160 > 30,000,000`, so this row still needs paid monthly CU. |
| Every-block hybrid header verify | 336,600,000 CU/month at 20 CU | Offline. Before receipts or samples. |

Free 300 CU/s cannot stay live. Free 30M CU/month cannot finish the current live catch-up. The assumed paid 2,000-block catch-up of 36,489,160 CU also exceeds the 30M Free monthly cap.

## Credit and throughput requirements

Minimum discussion targets, not a purchase request:

| Need | Requirement | Why |
| --- | --- | --- |
| Stay-live CU/s | At least 1,000 CU/s sustained; 2,000 CU/s preferred | Full stay-live model is 827.22 CU/s. Headroom covers retries and reconcile. |
| Catch-up CU/s | 2,000+ CU/s if the 10-block cap remains; 10,000 CU/s if large windows are used | 859M CU at 300 CU/s is 796 hours. 36.5M CU at 10,000 CU/s is about 1 hour. |
| Monthly CU, RPC-only stay-live | About 2.15B CU, plus catch-up | Measured model. PAYG public price about $980 to $1,126 depending on the published rate card. |
| Monthly CU, hybrid verification | Sampled budget to be agreed. Every-block headers alone are 336.6M CU. | Sample rate is not chosen. |
| `eth_getLogs` range | At least 200 to 2,000 blocks on 4663, with documented 10,000-log and 150 MB caps | Writer near-head batch is 200. Catch-up max is 2,000. History windows start at 500,000 and still split to the provider cap. |
| Archive | Headers, logs, and receipts from block 8928 | Canonical hash checks and historical repair. |
| Receipts | `eth_getBlockReceipts` on 4663 | Single-block `getLogsSafe` completeness. |
| Burst | Rolling-window behavior under 3x reconcile | Writer issues primary plus two half-range reads. |

PAYG public pages list 10,000 CU/s and unlimited Robinhood `eth_getLogs` range. Those paid capabilities were not live-probed on this account.

## Technical questions

1. On this account, what `eth_getLogs` block range, response-size cap, and 10,000-log behavior apply to Robinhood Mainnet 4663 today?
2. What sustained and burst CU/s does the account have, and is throughput measured per app over the documented rolling window?
3. Are archive headers, logs, and receipts available from blocks 8928 and 9070 through the current finalized head?
4. What are the account CU costs for `eth_getLogs`, `eth_getBlockByNumber`, `eth_blockNumber`, `eth_getBlockReceipts`, `eth_getTransactionByHash`, and `eth_call`?
5. Does topic-only `eth_getLogs` without an address filter return complete Swap/Sync pages on 4663, including busy windows above 6 logs?
6. When a 10-block Free limit is removed, does the same key still return the Free-range error, or only the paid range?
7. How does Alchemy surface 429, CU exhaustion, and monthly caps? Is retry-after present?
8. Can a dedicated Discovery app be isolated from trading traffic, with its own key rotation and usage cap?
9. Are websocket new-head or log subscriptions available on 4663, and are they billed separately from CU?
10. What is the recommended independent completeness check if the same provider serves both the primary `eth_getLogs` and the reconcile halves?
11. Does `eth_getBlockReceipts` return the same log identity fields the writer already matches: address, topics, data, log index, transaction hash, block hash?
12. What happens to in-flight requests during key rotation?
13. Is there a committed monthly CU or CU/s quote for 2.15B CU stay-live, or for a hybrid verification budget well below that?
14. Can Alchemy confirm that empty `eth_getLogs` pages for a 10-block 4663 window are complete, not truncated?
15. Are there chain-specific restrictions on large `eth_call` batches for V2 `getReserves` and V4 StateView?

## What not to promise in the meeting

- Do not promise to lift writer limits in the meeting.
- Do not activate a stream or change production flags.
- Do not treat a verbal PAYG confirmation as a substitute for a later bounded capability probe.
- Do not share RPC URLs, API keys, or `.local-awsk-rds-proxy.json`.

## After the meeting

Required later approvals, each separate:

1. Bounded PAYG capability probe on chain 4663.
2. Writer capability-config change, if the probe supports it.
3. Any paid-plan change.
4. Hybrid staging implementation, if still chosen.
5. Writer activation.
