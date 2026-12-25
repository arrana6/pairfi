# Discovery additional-provider feasibility v1

Documentation-only research on December 24, 2026. No accounts were created. No live RPC, GraphQL, HyperSync, Substreams, or dashboard probe was made. No credentials were retrieved. Facts below come from public provider pages fetched or searched on that date. Assumptions and unknowns are labeled.

This note does not authorize implementation of every listed provider. It records which providers could later add capacity, quality, or redundancy after owner-managed account setup and a separate approval.

## Owner onboarding update, December 25, 2026

Owner onboarding for this phase is complete. Fixture adapters now exist for dRPC, Validation Cloud, Chainstack, and Pinax. Live capabilities remain unverified. Bounded probe proposals are in `docs/discovery/discovery-bounded-capability-probe-proposals-v1.md`. No live request was made.

| Provider | Owner inventory | Local engineering status |
| --- | --- | --- |
| Alchemy | 30M CU/month | Existing dedicated discovery RPC. No new live probe. |
| QuickNode | Account available; remaining credits, expiry, and hard limits unconfirmed | Remains disabled. |
| Goldsky | $100 starter credits; expiry and consumption limits unconfirmed | Remains disabled. |
| The Graph Market | Free strict plan, 7M processed blocks/month, 5 GiB egress, 5 workers, 2 concurrent streams | Fixture adapter only. No stream. |
| dRPC | Free 50M CU/month; archive, log range, and cutoff unverified | Fixture RPC adapter. Routes fail closed. |
| Validation Cloud | Free 50M CU; Robinhood mainnet HTTPS/WSS provisioned; live capabilities unverified | Fixture RPC adapter. Routes fail closed. |
| Pinax | Free $25 shared monthly allowance, hard cutoff, 3 API keys, 120 RPC/minute, 5 Substreams workers per stream and 10 per team | Fixture RPC and Substreams adapters. Sepolia Substreams unavailable. |
| Chainstack | Developer plan, Robinhood mainnet Full node, extra usage disabled; 3M RU, 25 RPS, 100-block free getLogs require confirmation | Fixture RPC adapter. Archive unavailable. Routes fail closed. |
| Uniswap | Development API key, 6 RPS | Optional trading adapter under Agent 2 boundaries. |

Blockdaemon and further provider onboarding remain deferred. Self-hosted nodes remain deferred until funding.

## Current inventory, unchanged

| Provider | Documented free allocation | Live status |
| --- | --- | --- |
| Alchemy | 30M CU/month, 10-block `eth_getLogs`, 300 CU/s | Dedicated discovery RPC exists. Previous bounded read-only validation completed. Monday partnership credits are not assumed. |
| QuickNode | Actual remaining credits, expiry, and consumption unconfirmed | Block with Receipts investigated. No stream activated. |
| Goldsky | Dashboard $100 starter credits previously observed | Raw Blocks and Raw Logs listed. Credit expiry and pipeline cost unverified. No pipeline activated. |
| The Graph Market / StreamingFast | 7M processed blocks/month, 5 GiB egress, 5 workers, 2 streams, hard cutoff | Developer key created manually. No stream, sink, or hosted store activated. |
| Uniswap | Dashboard 6 requests/sec per key | Optional trading adapter only. Not a discovery or liquidity proof source. |

## Additional providers

### Chainstack

- Robinhood Mainnet: confirmed. HTTPS and WSS. Chain ID 4663.
- Robinhood Testnet: confirmed. Chain ID 46630.
- Capabilities: JSON-RPC, WebSocket, `eth_getLogs`, archive and debug/trace on paid Growth+.
- Recurring free allocation: Developer plan, 3M request units/month, 25 RPS, 1 node, full node only. Confirmed on the Robinhood Chainstack page, figures checked December 3, 2026 on that page.
- Temporary credits: none documented on the fetched page.
- Rate and range: 25 RPS. Free `eth_getLogs` range 100 blocks.
- Historical coverage: archive starts at Growth, $49/month. Archive requests cost 2 RU.
- Commercial restrictions: not separately stated on the fetched page.
- Hard spending limits: Developer monthly RU cap is documented. Unlimited Node is a paid add-on. Free overage behavior beyond the monthly cap was not independently confirmed.
- Startup programs: not documented on the fetched page.
- Potential contribution: additional verification RPC capacity and a wider free `eth_getLogs` window than Alchemy Free.
- Integration complexity: low for an RPC adapter. Archive and debug remain paid.
- Status: confirmed docs. Fixture RPC adapter implemented. Not live-verified.

### dRPC

- Robinhood Mainnet: confirmed. Endpoint form `https://lb.drpc.live/robinhood/YOUR_DRPC_API_KEY`.
- Robinhood Testnet: listed on Robinhood's connecting page as `drpc.org/chainlist/robinhood-testnet-rpc`. Testnet method coverage was not fetched.
- Capabilities: JSON-RPC including `eth_getLogs`, `eth_getBlockReceipts`, `eth_call`. Filter methods marked paid-only. Debug methods listed; free-plan debug access is not confirmed.
- Recurring free allocation: Free plan, 50M CU pool, about 2.5M requests, 25 RPS, public nodes only.
- Temporary credits: none documented.
- Historical coverage: archive availability on Free is not confirmed. Treat archive as unknown.
- Commercial restrictions: not separately stated.
- Hard spending limits: paid plans charge overage from prepaid balance and stop when balance is empty. Free-plan cutoff versus overage is not explicit on the pricing FAQ. Keep dRPC disabled until a hard local cap is established.
- Startup programs: not documented.
- Potential contribution: additional RPC CU pool if Free archive and `eth_getLogs` range are later verified.
- Integration complexity: low for RPC. Free archive and range remain unprobed.
- Status: confirmed docs for mainnet RPC and Free CU/RPS. Fixture RPC adapter implemented. Archive and Free cutoff unknown. Not live-verified.

### Ankr

- Robinhood Mainnet: confirmed. Docs state Premium and Enterprise only.
- Robinhood Testnet: not listed on the fetched Robinhood Ankr page. Mainnet HTTPS and WSS only.
- Capabilities: standard JSON-RPC. Premium unsupported methods include filter APIs. `trace_*` and `arbtrace_*` are not implemented by the Robinhood node.
- Recurring free allocation: Public and Freemium exist globally, but Robinhood is documented as Premium/Enterprise only. Freemium 200M credits do not apply to Robinhood on current docs.
- Temporary credits: none applicable.
- Hard spending limits: Premium is pay-as-you-go from a $10 deposit. No free hard cap applies because the chain is not on the free plans.
- Potential contribution: none on the free-first path.
- Integration complexity: low later, after paid approval.
- Status: confirmed docs. Not a free provider for Robinhood. Not implemented.

### Pinax

- Robinhood Mainnet: confirmed. Firehose, Substreams, and RPC announced July 1, 2026. Robinhood's connecting page lists `https://robinhood.rpc.pinax.network`.
- Robinhood Testnet: not confirmed on the fetched Pinax pages.
- Capabilities: RPC, Firehose, Substreams.
- Recurring free allocation: Free plan $25 usage/month. Substreams $1.75 per million processed blocks and $150 per TiB egress. Service stops at the Free allowance.
- Temporary credits: the $25 allowance is the documented Free monthly inclusion.
- Rate and concurrency: Free RPC 120 calls/minute. Substreams 5 workers per stream, 10 per team.
- Historical coverage: Substreams/Firehose historical access is advertised. Completeness was not measured.
- Hard spending limits: Free plan stops at $25. Pro is $49 with $200 included usage.
- Potential contribution: alternative Substreams capacity beside The Graph Market. Combined free Substreams still cannot cover ~24M new blocks/month plus full history.
- Integration complexity: medium. Same normalized adapter family as `graph-substreams`. No tooling installed.
- Status: confirmed docs. Fixture RPC and Substreams adapters implemented. Not live-verified.

### SQD / Subsquid

- Robinhood Mainnet: confirmed as a private Portal dataset, chain 4663, by request.
- Robinhood Testnet: listed as private, from block 40,000,000, by request.
- Capabilities: decoded Portal streaming. Enterprise/private.
- Recurring free allocation: none documented for Robinhood. Public Portal pricing does not apply.
- Potential contribution: none until a commercial arrangement exists.
- Status: confirmed private/enterprise. Not implemented.

### Envio

- Robinhood Mainnet: confirmed. HyperSync `https://robinhood.hypersync.xyz`, HyperRPC `https://robinhood.rpc.hypersync.xyz`, HyperIndex. Chain ID 4663.
- Robinhood Testnet: not confirmed on the fetched chain page.
- Capabilities: bulk logs/transactions/blocks, read-only HyperRPC, HyperIndex. HyperRPC cannot send transactions.
- Recurring free allocation: a Free HyperSync package exists. From December 8, 2026, free HyperSync tokens last 14 days, and an organisation can create 5 free tokens in total. Free HyperRPC tokens are not under that 14-day rule. Monthly free data volume was not confirmed on the fetched token page.
- Temporary credits: free HyperSync tokens are temporary by design.
- Rate limits: per 60-second package budget. HTTP 429 slows streams rather than always failing them.
- Hard spending limits: expired free tokens return HTTP 403. Data-quota exhaustion is a documented 403. Paid HyperRPC is $4 per million calls with a $1 monthly minimum.
- Potential contribution: filtered historical reads that could reduce RPC `eth_getLogs` load after token, quota, and completeness verification.
- Integration complexity: medium. Requires a new adapter and owner-created token. Free tokens expire.
- Status: confirmed docs. Free monthly capacity unknown. Not implemented.

### Allium

- Robinhood Mainnet: confirmed in Allium docs, including bridges schemas, token profile coverage, and lagged stream block lag 8000.
- Robinhood Testnet: confirmed on the freshness table with block lag 10.
- Capabilities: historical schemas, Explorer/Snowflake delivery, datastreams. Not a drop-in JSON-RPC provider.
- Recurring free allocation: not confirmed on fetched docs. Public pricing remains sales-led.
- Temporary credits: signup-credit claims were not reconfirmed on an official pricing page this session.
- Hard spending limits: unknown.
- Potential contribution: later analytics enrichment, not canonical discovery ingest.
- Integration complexity: high. Different data model. Lagged stream delay of 8000 blocks is unsuitable as a near-head canonical source.
- Status: confirmed data coverage. Free allocation unknown. Not implemented.

### Dune

- Robinhood Mainnet: public Dune queries reference `robinhood`, `dex_robinhood`, `uniswap_v3_robinhood`, and `uniswap_v4_robinhood` schemas. Completeness versus canonical discovery is unverified.
- Robinhood Testnet: not confirmed.
- Capabilities: SQL over indexed tables. Not a canonical writer source.
- Recurring free allocation: current pricing page says dashboard viewing stays free. Query execution, CSV/API exports, and credits belong to paid plans. A 7-day Team trial is advertised.
- Temporary credits: 7-day trial.
- Hard spending limits: paid plans can buy extra credits up to a team limit. Free query execution is not documented as a recurring allocation.
- Potential contribution: research and DYOR cross-checks only. Not discovery ingest.
- Status: confirmed public tables exist. Free query capacity is not a DEXOMO ingest budget. Not implemented.

### Bitquery

- Robinhood Mainnet: confirmed. GraphQL `network: robinhood`, chain 4663.
- Robinhood Testnet: not confirmed.
- Capabilities: decoded GraphQL, WebSocket, Kafka/enterprise export.
- Recurring free allocation: none. 7-day trial with 1,000 API points, 2 streams, 17 stream-minutes, 0.2 GB. Archive is not in the trial.
- Paid: Personal $29/month annual, real-time only. Robinhood archive add-on listed at $70/month or $105/month depending on dataset.
- Hard spending limits: trial quota is small. Paid extra points are purchasable.
- Potential contribution: none on the free-first path after the trial.
- Status: confirmed docs. Not implemented.

### Moralis

- Robinhood Mainnet: confirmed. Chain alias `robinhood` or `0x1237`.
- Robinhood Testnet: not confirmed on the fetched chain page.
- Capabilities: Data API and Data Feeds into customer databases. Not a canonical DEXOMO writer.
- Recurring free allocation: no self-serve free plan confirmed. Data Feeds advertised from $10/month.
- Potential contribution: none until a free or approved paid allocation exists.
- Status: confirmed support. Free allocation unknown or absent. Not implemented.

### Blockdaemon

- Robinhood Mainnet and Testnet: confirmed. Native endpoints documented. Dedicated full and archive nodes listed.
- Capabilities: JSON-RPC. Dedicated nodes.
- Recurring free allocation: docs conflict. Subscription page says Free up to 1M CU/month and 5 RPS. Dashboard page says 3M CU/month and 5 RPS. Treat free CU as unverified within 1M–3M.
- Temporary credits: none documented.
- Hard spending limits: Free users hit a paywall at the monthly CU limit. Paid overage rates are not publicly listed.
- Potential contribution: small additional RPC capacity after the free CU figure is confirmed in the dashboard by the owner.
- Integration complexity: low for RPC.
- Status: confirmed Robinhood RPC. Free CU amount conflicting. Not implemented.

### Validation Cloud

- Robinhood Mainnet and Testnet: confirmed. Archive, HTTPS, and WSS.
- Capabilities: archive JSON-RPC, `eth_getLogs` 80 CU, `eth_getBlockReceipts` 40 CU, debug 80 CU.
- Recurring free allocation: 50M CU/month, 120 RPS, no credit card.
- Temporary credits: none documented.
- Historical coverage: full archive advertised.
- Hard spending limits: Free includes 50M CU. Scale is pay-as-you-go above 50M at $0.50 per additional 1M CU down to $0.35. Free overage is not the Scale plan; keep a local hard cap at 50M CU if later approved.
- Potential contribution: meaningful additional archive RPC capacity for verification and targeted historical reads.
- Integration complexity: low for an RPC adapter.
- Status: confirmed docs. Fixture RPC adapter implemented. Not live-verified.

## Other providers

Robinhood's connecting page also lists GlobalStake. No free allocation or Robinhood capability page was verified this session. Public Robinhood RPC remains rate-limited and unauthorized as a Discovery fallback.

## Combined free-tier capacity, estimated

These figures are planning estimates from documented free allocations. They are not live-measured throughput.

| Source | Documented free unit | Planning implication |
| --- | --- | --- |
| Alchemy | 30M CU/month | Current discovery default. Previous catch-up estimate at head 144795056 remained 859,427,280 CU on Free 10-block rules. One month of Alchemy Free cannot finish historical catch-up. |
| The Graph Substreams | 7M processed blocks/month | About 8 days of chain at ~0.1 s blocks, or a small historical slice. Full history from factory start is far larger. |
| Pinax | $25/month | At $1.75/M blocks, at most ~14M processed blocks if the entire allowance is spent on processing and egress is ignored. Still below monthly chain growth of ~24M blocks. |
| Validation Cloud | 50M CU/month | `eth_getLogs` at 80 CU is 625,000 log queries if the whole budget is spent that way. Useful for verification and targeted ranges, not silent full backfill. |
| Chainstack | 3M RU/month | Free `eth_getLogs` range 100 blocks. Useful supplemental RPC, not full archive. |
| dRPC | 50M CU/month | Supplemental RPC if Free archive and range are later verified. |
| QuickNode / Goldsky | Unconfirmed remaining credits | Remain disabled until hard limits are established. |
| Envio | 14-day free HyperSync tokens | Temporary evaluation only. |

Expected limitation: free infrastructure can support slower historical processing and transparently incomplete coverage. It cannot honestly claim complete historical V2/V3/V4 coverage or unrestricted live indexing.

## Implementation priority if later approved

1. Keep Alchemy as the current verification RPC.
2. After owner confirmation of hard limits, consider Validation Cloud and Chainstack as additional RPC adapters.
3. Keep Substreams, including Pinax, as filtered historical adapters behind the existing normalized staging path.
4. Do not implement Ankr, SQD, Bitquery, Moralis, Dune, or Allium as discovery ingest sources on the free-first path.
5. Do not treat any indexed third-party dataset as canonical completeness or verified liquidity.
