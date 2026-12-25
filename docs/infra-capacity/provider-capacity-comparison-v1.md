# Provider capacity comparison v1

Analysis date: 2026-12-25. Provider feasibility notes dated 2026-12-24. No live provider request.

Do not add CU, RU, requests, processed blocks, egress, and USD.

## Unit-separated inventory

| Provider | Native unit | Documented free / starter allocation | Guaranteed for coverage? | Honest role |
| --- | --- | --- | --- | --- |
| Alchemy | CU | 30M CU/month; 10-block `eth_getLogs`; 300 CU/s | Yes, as current dedicated discovery RPC with Free defaults | Verification RPC, bounded reads. Cannot finish dated catch-up or stay live on Free. |
| dRPC | CU | 50M CU/month | No. Cutoff and methods unconfirmed | Excluded from guaranteed coverage |
| Validation Cloud | CU | 50M CU/month; documented `eth_getLogs` 80 CU | No. Cutoff and methods unconfirmed | Excluded from guaranteed coverage |
| Chainstack | RU | 3M RU/month; extra usage disabled | Limited documented allocation; 100-block getLogs and 25 RPS still need confirmation | Supplemental full-node RPC. Archive is paid Growth. |
| The Graph | processed blocks + egress | 7M blocks/month; 5 GiB egress; 5 workers; 2 streams | Documented Free quota; live stream and multipliers unverified | Filtered historical extraction after later approval |
| Pinax | shared USD | $25/month; $1.75/M blocks; $150/TiB; RPC $6/M requests; 120 RPC/min | No. Fixture only; live unverified | Excluded from guaranteed coverage |
| QuickNode | credits | remaining credits, expiry, hard limits unconfirmed | No | Disabled |
| Goldsky | credits | $100 starter reported; expiry and consumption unconfirmed | No | Disabled. Starter cannot run Raw Blocks + Raw Logs together |
| Uniswap | requests/sec | 6 RPS | Trading only | Not discovery infrastructure |

## Native conversions

These conversions spend an entire allowance on one method. They are planning ceilings, not mixed-workload budgets.

| Conversion | Formula | Result |
| --- | --- | --- |
| Alchemy Free getLogs ceiling | `30,000,000 / 60` | 500,000 getLogs/month |
| Validation Cloud getLogs ceiling, if later verified | `50,000,000 / 80` | 625,000 getLogs/month |
| Graph Free chain coverage at 561,000 blocks/day | `7,000,000 / 561,000` | 12.48 days |
| Graph Free chain coverage if 0.1 s blocks | `7,000,000 / 864,000` | 8.10 days |
| Graph share of monthly chain growth | `7,000,000 / 16,830,000` | 41.6% |
| Pinax blocks if entire $25 buys processing and egress is ignored | `25 / 1.75 * 1,000,000` | 14,285,714 blocks |
| Pinax RPC requests if entire $25 buys RPC | `25 / 6 * 1,000,000` | 4,166,666 requests |
| Full history from 8928 | `144,795,048 - 8,928 + 1` | 144,786,121 blocks |

The feasibility note’s “about 8 days” Graph coverage used ~0.1 s blocks. The accepted chain-rate model is 561,000 blocks/day, so Graph Free covers about 12.48 days of chain growth. Both figures are estimates. Neither covers monthly growth of 16.83M blocks.

Pinax mixed use: every RPC request or egress byte reduces remaining processed blocks. `$25` cannot buy 14.3M blocks and RPC at the same time.

## Combined free capacity

Guaranteed $0 coverage today is Alchemy Free plus documented Graph Free quota, with Chainstack as a limited documented RU pool pending confirmation. That combination still cannot:

- finish `859,427,280` CU live catch-up
- stay live at `827.22` CU/s
- process `144,786,121` history blocks in one month
- prove complete V2/V3/V4 coverage

Unverified 50M CU pools on dRPC and Validation Cloud are not added to the guaranteed total.

## Paid plans relevant to expansion

| Plan | Documented price | What it buys | Status |
| --- | --- | --- | --- |
| Alchemy PAYG | $0.50/M CU first 300M, then $0.45/M; FAQ flat $0.525/M | CU, documented unlimited Robinhood getLogs range, 10,000 CU/s | Prices from public pages retrieved 2026-12-23. Account capabilities unprobed. |
| Pinax Pro | $49/month, $200 included usage | Shared usage above Free | Documented. Live unverified. |
| Chainstack Growth | $49/month | Archive; archive requests 2 RU | Documented. Live unprobed. |
| Validation Cloud Scale | $0.50 down to $0.35 per additional 1M CU | CU above 50M | Documented. Free cutoff still unconfirmed. |
| Graph Scaling | unknown in this repository | unknown | Do not invent a price. |
| QuickNode Scale | $499/month sketch in earlier hybrid review | stream credits | Assumed earlier; account multiplier unverified; remain disabled until hard limits exist. |
| Goldsky Scale | earlier assumed sketches | pipelines | Assumed; starter remains insufficient. |

## $50 / $100 / $250 / $500 monthly expansion

Alchemy PAYG CU purchasable, stay-live uncovered:

| Budget | Alchemy PAYG CU | Covers 2.144B stay-live? | Pinax Pro | Chainstack Growth |
| ---: | ---: | --- | --- | --- |
| $50 | 100,000,000 | No | Yes at $49 | Yes at $49 |
| $100 | 200,000,000 | No | Yes | Yes |
| $250 | 522,222,222 | No | Yes | Yes |
| $500 | 1,077,777,777 | No | Yes | Yes |

No purchases or upgrades are authorized.

Most valuable first paid upgrade, if funding appears and capabilities verify:

1. Historical extraction: Pinax Pro, because $200 included usage can buy about 114.3M processed blocks if spent entirely on processing. That is enough for one full-history pass from block 8928 if the multiplier is 1. Graph Scaling cannot be ranked until a verified price exists.
2. Archive verification: Chainstack Growth $49, if archive reads are the binding constraint.
3. RPC stay-live: Alchemy PAYG only after a capability probe and writer-limit approval. A $500 PAYG budget still cannot fund current 10-block stay-live.

## Plan A versus Plan B versus Plan C

Plan A, Alchemy primary: feasible only after paid monthly CU, lifted range, lifted CU/s, archive from venue starts, receipts, and a dedicated discovery app. Credits are optional acceleration and are not granted.

Plan B, free-first multi-provider: keep historical extraction separate from near-head coverage; exclude unverified capacity; record gaps.

Plan C, self-hosted: deferred. See `plan-c-self-hosted-v1.md`.
