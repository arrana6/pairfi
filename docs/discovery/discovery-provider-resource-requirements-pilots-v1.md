# Discovery provider resource requirements and bounded pilots v1

Offline arithmetic from previously accepted inventory, catch-up, and dashboard facts. This note does not claim unlimited production indexing capacity. No live provider was called. No stream, pipeline, or paid plan was activated.

Finalized head used for sizing: `144795056`. Confirmed head: `144795048`.
Live cursors: V2 `122046236`, V4 `121787235`. Catalog: 498 V2 / 0 V3 / 1586 V4.
Robinhood model rate: 561,000 blocks/day, 16,830,000 blocks/month.

Measured means the existing writer-table or inventory figures. Assumed means public price lists, unmeasured density, or unprobed paid capability.

## Measured requirements

| Job | Requirement | Basis |
| --- | --- | --- |
| Live V2+V4 pool-discovery catch-up, Free 10-block | 859,427,280 CU, 795.77 h at 300 CU/s | Measured writer model. About 28.6x the 30M Free monthly allowance. |
| Same catch-up, assumed 2,000-block range | 36,489,160 CU | Measured writer rules. Paid range not probed. Still above 30M Free monthly CU. |
| Stay-live getLogs, Free 10-block | 350.625 CU/s | Offline model. Above Free 300 CU/s. |
| Full stay-live writer | 827.22 CU/s, 2,144,142,000 CU/month | Offline model. |
| Every-block hybrid header verify | 336,600,000 CU/month at 20 CU | Offline. Before receipts or `getLogsSafe` samples. |
| Current catalog near-head | 498 V2 pairs still exceeds the 40-pair topic-scan threshold | Inventory fact. |
| Goldsky Starter | 1 pipeline / $100 | Dashboard fact. Cannot run Raw Blocks + Raw Logs together. |
| Alchemy Free | 10-block getLogs, 300 CU/s, 30M CU/month | Accepted writer defaults. |
| QuickNode Block with Receipts | Dataset available | Dashboard fact. No stream authorized. Account credit multiplier unverified. |

Three free or starter accounts do not provide unlimited production indexing. Historical catalog, V2 event replay, V4 retention repair, liquidity rebuild, and candles sit on top of live catch-up and remain separate jobs. V3 is unestimated.

## Bounded pilot proposals

None of these pilots is authorized by this note. Each needs its own approval, spend cap, and stop rule.

### Pilot A. Alchemy-only verification stay-behind

- Scope: dedicated Discovery Alchemy app, Free defaults unchanged, no writer start.
- Window: at most 3 finalized 10-block header/`getLogs` samples, 100 requests, 10,000 CU.
- Purpose: confirm credential rotation and chain 4663 after any account change.
- Stop: 429, range error, or chain mismatch.

### Pilot B. QuickNode Block with Receipts fixture-to-tip sample

- Scope: no stream activation until separately approved. If later approved, one webhook, 100 contiguous tip blocks, persist to non-canonical staging only.
- Compare hashes and logs with Pilot A verification headers.
- Stop: missing empty block, hash disagreement, or credit alarm.

### Pilot C. Goldsky Raw Blocks + Raw Logs continuity sample

- Scope: Starter cannot host both pipelines. A later Scale or equivalent approval would be required before any two-pipeline sample.
- Until then, Goldsky remains adapter-ready and pipeline-unauthorized.
- Stop: logs-only delivery, `_gs_op` gap, or credit zero.

### Pilot D. Alternative-provider verification RPC

- Scope: dedicated non-trading QuickNode or self-hosted HTTPS RPC, chain 4663, at most 3 header windows.
- Purpose: prove state and metadata fallback without Alchemy.
- Stop: unprobed `eth_getLogs` range, missing receipts, or trading-RPC overlap.

### Pilot E. Bounded historical catalog slice

- Scope: 1,000 blocks from a known covered island, `PairCreated` / `Initialize` only, writer still unstarted unless a later writer approval exists.
- Purpose: measure log density and staging size.
- Stop: 10,000-log cap, incomplete page, or budget cap.

Do not run live catch-up, full history, or stay-live indexing as a pilot. Those jobs exceed Free and starter capacity.

## Switching limitations that still need adapter or probe work

- QuickNode RPC `eth_getLogs` range, receipts, archive, and CU/s are unprobed. A URL change is not a verified QuickNode RPC switch.
- Goldsky has no verification RPC. Alternative-provider mode still needs a separate state and metadata transport.
- Goldsky Starter cannot run the required Raw Blocks + Raw Logs pair.
- Self-hosted mode is a stub. No node, archive proof, or receipt path exists. Unprovisioned capabilities stay unavailable until a node URL is configured.
- Production switching is not live. Writer entrypoints remain `DISCOVERY_RPC_URL` polling until durable staging, a receiver, and writer consumption are approved.
- QuickNode streams and Goldsky pipelines remain unauthorized, so live stream capabilities stay unavailable.
- Alchemy paid range and CU/s remain unprobed. Hostname defaults stay at Free limits.
- Same-provider topic-scan completeness remains residual risk until an independent receipt or second-provider comparison exists.
- V4 absolute liquidity still needs StateView `eth_call`. Raw logs are not verified liquidity.
