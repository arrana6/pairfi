# Discovery remaining-provider capability validation v1

Local engineering and documentation only. Retrieved December 25, 2026. No live RPC, subscription, stream, pipeline, sink, webhook, account creation, credential retrieval, production write, writer start, push, or deployment.

Baseline: `6ae758d` on isolated worktree `/Users/arcrypto/Documents/Projects/pairfi-discovery-agent5-provider-validation`, branch `feat/discovery-agent5-remaining-provider-validation`.

This note covers dRPC, Validation Cloud, QuickNode, and Goldsky only. Agent 1 owns Chainstack and Pinax RPC. Agent 4 owns The Graph and Pinax Substreams. The engineering ledger, provider routing priorities, and production activation sequence are unchanged.

Marketing pages are labeled as such. Plan-specific capability is not inferred from a product landing page.

## Status labels

- `confirmed-docs`: current official documentation or pricing page
- `confirmed-owner-inventory`: previously recorded owner or dashboard fact
- `conflicting`: official pages disagree
- `unknown`: not established without a dashboard check or later approved probe
- `assumed`: planning arithmetic only

## Evidence matrix

| Objective | dRPC | Validation Cloud | QuickNode | Goldsky |
| --- | --- | --- | --- | --- |
| 1. Robinhood mainnet / testnet | Mainnet 4663 and testnet 46630 listed. Chainlist marks both **Premium**. Free plan nodes are **Public nodes**. Robinhood quickstart says a free account can access Premium Robinhood endpoints. Free-key access is `conflicting`. | Mainnet 4663 and testnet 46630, HTTPS and WSS, Node API. `confirmed-docs`. Owner already created a mainnet HTTPS/WSS endpoint. `confirmed-owner-inventory`. Testnet endpoint on this account is `unknown`. | Streams datasets listed for Robinhood and Robinhood Testnet, including Block, Block with Receipts, Receipts, Transactions, Logs. `confirmed-docs`. Dashboard previously showed those five mainnet datasets. `confirmed-owner-inventory` | Mainnet 4663 and testnet 46630. Turbo slug `robinhood_mainnet`. Generic `raw_blocks` / `raw_logs` types. `confirmed-docs`. Mainnet Raw Logs `1.1.0` is `confirmed-owner-inventory` only; public docs do not publish that Robinhood version. |
| 2. Free / trial allowance and reset | Free: 50M CU, public nodes, 25 RPS. Reset conflict: plans page says 50M CU per month; rate-limit page says 50M CU per 30 days from registration. Paid-plan reset on the 1st is not stated for Free. `conflicting` | Free: 50M CU per month, 120 RPS, no credit card. `confirmed-docs`. Exact cycle start for this team is `unknown` | Current public offer is a 1-month trial: 10M credits, 15 RPS, no overage. `confirmed-docs`. This existing account's plan, remaining credits, and expiry are `unknown` | Starter: one-time $100 credits, not monthly. Adding a card upgrades to Scale. `confirmed-docs`. Remaining balance and any calendar expiry are `unknown` |
| 3. Hard cutoff / overage | Paid overage is documented. Free cutoff is not stated on the billing FAQ. Zero balance does not prove a Free cutoff. GitHub error-code 53 is not official billing docs. `unknown` for Free hard cutoff | Billing page lists 50M free then Scale PAYG. It does not say Free requests stop. Changelog and Admin API mention quota-disabled keys. Free has no Admin API. `unknown` without dashboard | Paid plans keep endpoints up and bill overage. Trial has no overage. No documented hard spending cap. `confirmed-docs` that paid overage exists; account protection `unknown` | Starter pauses resources at zero and does not bill overage. `confirmed-docs`. Remaining credits still `unknown` |
| 4. Method weights | Flat 20 CU for most methods; `eth_chainId` 0 CU; Free rate-limit minimum 10 CU. `confirmed-docs` | Robinhood table: `eth_getLogs` 80, `eth_getBlockReceipts` 40, `eth_getBlockByNumber` 40, `eth_call` 40, `eth_subscribe` 20. `eth_subscribe` page: each notification 10 CU. Overview table omits notification CU. `confirmed-docs` | Streams default credits/block: Block 20, Block with Receipts 40, Logs/Receipts/Transactions 20. Account billing version may differ. `confirmed-docs` for defaults | Starter bills worker hours and records written from the first unit. Turbo also bills 5% of pre-filter input rows. `confirmed-docs` |
| 5. Historical headers, logs, receipts, state | Chainlist labels Robinhood Archive Yes. Free plan table says Archive, Debug & Trace, WebSocket: No. Archive docs: full nodes keep current state plus the most recent 128 blocks; the Archive label does not always guarantee history from block 0. Robinhood `eth_getCode` is documented as latest-only. `confirmed-docs` that Free archive is not included. Live Free historical reads remain `unknown` | Supported-chains table: Full archive state and Full block/log history on mainnet and testnet. Free-plan archive is not listed as a separate Scale-only feature. `confirmed-docs` at chain level; Free-plan archive `assumed`. Not live-probed | Pricing lists Archive data on the free trial. Trace & Debug is not on the trial. Streams historical backfill is documented. Live RPC archive remains unprobed. `confirmed-docs` / `unprobed` | Raw Blocks plus Raw Logs can reconstruct headers and logs. `raw_transactions` includes receipt fields; Raw Blocks + Raw Logs do not prove receipts. Turbo is not a verification RPC. `confirmed-docs` |
| 6. Log range / response size | Free log cap 10,000 entries; 2 s timeout; batch 3. Ethereum/Polygon Free `eth_getLogs` 100 blocks. Robinhood method page does **not** state a 100-block cap. `unknown` for Robinhood Free range | Robinhood `eth_getLogs` limited to 2,000 blocks; wider range returns `-32005`. `confirmed-docs` | Robinhood `eth_getLogs` page states no range. A general EVM KB says 10,000 blocks paid and 5 blocks on trial; that is not Robinhood-specific. Streams payload size unmeasured. `unknown` for this Robinhood account | No RPC log-range. Pipeline payload size unmeasured. `unknown` |
| 7. Streaming / bulk ingest | WSS documented as paid-only on the current plans table. Robinhood webhooks are not listed. `confirmed-docs` | WSS newHeads available. Notifications do not count toward the 120 RPS limit. Each notification is still 10 CU. `confirmed-docs` | Streams is the bulk/near-head product. Trial allows 1 active stream. Reorg handling is not on the free trial. No stream authorized. `confirmed-docs` / `confirmed-owner-inventory` | Turbo pipelines. Starter: 1 running pipeline, size S. One pipeline may declare multiple sources; whether size S can carry Raw Blocks plus Raw Logs is `unknown`. `confirmed-docs` |
| 8. Throughput / rate limits | Free 25 RPS. Plans page also says rate limits are set in CU per second. Some networks have custom Free limits. `confirmed-docs` / `conflicting` meter wording | Free 120 RPS shared across the team. Over-limit JSON-RPC `-32077`. `confirmed-docs` | Trial 15 RPS; paid plans higher. Account plan `unknown` | Starter Edge RPC 6,000 requests/minute if used. Pipeline throughput unmeasured. `confirmed-docs` for Edge RPC only. Edge RPC is outside the current Goldsky adapter |
| 9. Delivery, reorg, replay, checkpoint | JSON-RPC polling. Local writer reorg rules remain authoritative. `confirmed-docs` for request/response only | WSS clients must answer ping frames. `newHeads` includes chain reorganizations. No replay or checkpoint API. Local rewind remains mandatory. `confirmed-docs` | Streams sequential batches; webhook waits for 2xx then retries and pauses. Restream-on-reorg is a paid-plan option. FAQ exactly-once conflicts with retries and restreams. `confirmed-docs` / `conflicting`. Account restream `unknown` | Turbo at-least-once. Reorg deletes and updates propagate. Checkpoints commit source offsets only after sink ACK. Turbo transforms docs use `_gs_op` `i`/`u`/`d`. Edge EVM docs use `c`/`d`. Adapter treats only `d` as delete. Robinhood insert letter remains `conflicting` until a live sample. `confirmed-docs` for at-least-once |
| 10. Staging compatibility | Shared JSON-RPC fixture adapter already emits the normalized record. Routes stay fail-closed while unprobed. Compatible after a later approved probe | Same JSON-RPC adapter family. WSS is verification/live hint only. Compatible after a later approved probe | Existing Block with Receipts fixture adapter matches empty-block and receipt requirements. It is not a live Streams receiver. Stream remains unauthorized | Existing Raw Blocks + Raw Logs adapter requires blocks, applies deletes, requires contiguous parent-linked live blocks, and keeps `receiptsPresent` false without receipt proof. Compatible as staging input only |

## Provider findings

### dRPC

Current official pages, December 25, 2026:

- [Plans and billing](https://drpc.org/docs/pricing/plans): Free 50M CU per month, 25 RPS, public nodes only, Archive/Debug & Trace/WebSocket **No**.
- [Rate limiting](https://drpc.org/docs/howitworks/ratelimiting): Free 50M CU per 30 days from registration, 25 RPS, 10,000 log cap, 2 s timeout, batch 3, filters disabled. Some networks have custom Free limits.
- [Compute units](https://drpc.org/docs/pricing/compute-units): flat 20 CU; `eth_chainId` 0 CU.
- [Chainlist](https://drpc.org/chainlist.md): Robinhood mainnet and testnet Access **Premium**, archive data Yes.
- [Robinhood API overview](https://drpc.org/docs/robinhood-api): a free dRPC account can access Premium Robinhood RPC endpoints. This conflicts with Free = public nodes and chainlist Premium.
- [Robinhood `eth_getLogs`](https://drpc.org/docs/robinhood-api/eventlogs/eth_getLogs): 20 CU. No Free 100-block range is stated. Ethereum and Polygon pages do state Free 100 blocks.

Consequences:

- The existing Free key cannot be treated as archive-capable.
- Robinhood Premium labeling plus the Free public-nodes rule means Free-key access itself is unconfirmed.
- The 50M local quota ledger is a documented included allowance, not proof of a provider-side Free cutoff.
- Zero billing balance does not establish cutoff. Paid overage stops only when plan CU and balance are both empty.
- Public unauthenticated `*.drpc.org` URLs are not a quota bypass.
- No dedicated Robinhood testnet API reference was found; testnet method coverage stays unconfirmed.

A 2023 Free-tier blog still claims Free archive. A June 2025 blog claimed 210M CU. Both conflict with current plans docs and are not used as current proof.

### Validation Cloud

Current official pages, December 25, 2026:

- [Supported chains](https://docs.validationcloud.io/nodeapi/about/supported-chains): Robinhood mainnet and testnet, full archive state, full block and log history, WSS, debug full history, trace No.
- [Robinhood overview](https://docs.validationcloud.io/nodeapi/robinhood-chain/overview): HTTPS/WSS, method CU table, WSS ping requirement.
- [Robinhood `eth_getLogs`](https://docs.validationcloud.io/nodeapi/robinhood-chain/execution-api/eth_getlogs): 80 CU, 2,000-block range, error `-32005`.
- [Robinhood `eth_subscribe`](https://docs.validationcloud.io/nodeapi/robinhood-chain/execution-api/eth_subscribe): 20 CU to subscribe, 10 CU per notification, `newHeads` includes reorganizations.
- [Plans and billing](https://docs.validationcloud.io/nodeapi/about/billing): Free 50M CU/month, 120 RPS, no credit card. Scale PAYG above 50M. Free cutoff is not stated on that page.
- Changelog November 9, 2026: quota resets re-enable keys that the quota disabled. Admin API create-endpoint: over-quota teams create disabled endpoints. Admin API is not on Free.

Consequences:

- Documented archive, 2,000-block logs, method weights, and 120 RPS are stronger than dRPC Free, but they are still unprobed.
- Free-plan archive is assumed from the Node API chain table, not stated as a Free-only entitlement.
- Free hard cutoff remains a dashboard fact because the billing page describes Scale overage and does not state Free stop behavior.
- Endpoint credentials must not be copied into chat, tickets, or source control.

### QuickNode

Current official pages, December 25, 2026:

- [Streams billing](https://www.quicknode.com/docs/streams/billing): Robinhood and Robinhood Testnet default credits per block as in the matrix. Filters do not reduce credits. Account billing version may differ from the public calculator.
- [Pricing](https://www.quicknode.com/pricing.md): trial 10M credits, no additional credits, 15 RPS. Archive data is listed on Free. Trace & Debug and Streams reorg handling are not on Free. Paid plans sell additional credits.
- [Monthly usage limits](https://support.quicknode.com/articles/5364861616-monthly-usage-limits): paid endpoints remain functional after the included credits; trial auto-scaling is not applicable.
- [Reorg handling](https://www.quicknode.com/docs/streams/reorg-handling): parent-hash detection; restream-on-reorg on paid plans.

Consequences:

- Remaining credits, expiry, plan, billing version, and any account spending control are dashboard facts.
- Paid overage means a local hard cap is mandatory before any stream or RPC use.
- Trial terms and the trial KB conflict on whether an uncancelled trial later bills or disables service.
- A new Robinhood stream may need batch size greater than 1 because block time is sub-second. The fixture adapter is not a live Streams receiver.
- No stream is authorized. Live validation stays blocked.

Prior operator evidence remains: one historical Block with Receipts sample matched the Alchemy canonical hash. That does not establish remaining credits or a hard cap.

### Goldsky

Current official pages, December 25, 2026:

- [Pricing summary](https://docs.goldsky.com/pricing/summary): Starter $100 one-time credits; usage from the first unit; pause at zero; no Starter overage bill. Scale rates from December 4, 2026. Starter: 1 running Turbo pipeline, size S.
- [Robinhood chain](https://docs.goldsky.com/chains/robinhood-chain): mainnet and testnet, Turbo, Edge RPC, Compose, Subgraphs.
- Dataset types: public docs list generic `raw_blocks` and `raw_logs`. Prior dashboard inspection recorded `robinhood_mainnet.raw_logs` version `1.1.0`. That version is owner inventory, not a published Robinhood dataset-page fact.
- [Delivery guarantees](https://docs.goldsky.com/turbo-pipelines/delivery-guarantees): at-least-once, reorg deletes/updates, sink-then-source checkpointing.

Consequences:

- Documented Starter pause-at-zero is a spending protection, but remaining credits and any unused-credit lifetime are dashboard facts.
- Adding a credit card upgrades the account to Scale. That is a spending-protection stop condition.
- Starter allows one running Turbo pipeline. One pipeline may declare multiple sources; size-S fitness for Raw Blocks plus Raw Logs is unmeasured.
- Marketing pages that show Starter 750 worker hours or 1M free writes are not plan proof. Official docs reserve those free allowances for Scale.
- Curated EVM `start_at` is documented as `latest` or `earliest`. A numeric historical start is documented for Edge EVM, not clearly for curated datasets.
- No pipeline is authorized. Live validation stays blocked.
- Calendar expiry of the $100 grant is not stated on the pricing page.

## Exact unresolved facts and consequences

| Fact | Why unresolved | Consequence |
| --- | --- | --- |
| dRPC Free key can call Robinhood 4663 | Chainlist says Premium; Free uses public nodes; Robinhood quickstart says a free account can access Premium endpoints | No dRPC probe or route enablement |
| dRPC Free archive / WSS / debug | Current plans table says No; older blogs disagree | Historical state reads stay unavailable on Free |
| dRPC Free cutoff and reset clock | Billing FAQ describes paid overage; reset wording conflicts | Probe stays refused; do not exhaust quota to test cutoff |
| dRPC Robinhood Free `eth_getLogs` range | Robinhood page omits the 100-block Free constraint used on other chains | Writer range stays at today's fail-closed default |
| dRPC Free historical header/log/receipt depth | Free Archive is No; full nodes are described as current state plus 128 blocks | Catch-up cannot assume Free historical reads |
| dRPC testnet method coverage | Testnet is listed; no dedicated testnet API reference was found | Testnet cannot be treated as a substitute for mainnet 4663 |
| Validation Cloud Free cutoff | Billing page does not say Free stops at 50M | Probe stays refused |
| Validation Cloud remaining CU and cycle dates | Account-specific | Local 50M cap cannot be reconciled to the dashboard |
| Validation Cloud live archive and 2,000-block range | Docs only | Capabilities stay unprobed |
| Validation Cloud log-count and response-size caps | Robinhood page documents only the 2,000-block range | Completeness checks cannot assume a provider log-count cap |
| Validation Cloud WSS notification CU vs a 10-minute window | 10 CU per notification. Robinhood ~0.1 s block time is `assumed`. Even 1-second heads for 10 minutes exceed 2,000 CU | An uncapped `newHeads` subscription can exceed the 2,000 CU probe bound |
| QuickNode plan, remaining credits, expiry, billing version | Account-specific | Provider stays disabled |
| QuickNode hard spending limit | Paid overage is documented; no hard cap is documented | Stream and RPC stay unauthorized |
| QuickNode Robinhood `eth_getLogs` range | Robinhood method page is silent; general EVM KB is not Robinhood-specific | Writer range stays at today's fail-closed default |
| QuickNode trial end behavior | Terms say an uncancelled trial may bill; trial KB says services disable | Do not assume trial no-overage after the 30-day term |
| Goldsky remaining Starter credits and any expiry | Account-specific | Provider stays disabled |
| Goldsky Starter pipeline product actually in the dashboard | Prior inspection listed datasets; no pipeline authorized | No pipeline sample |
| Goldsky `_gs_op` insert letter on Robinhood Turbo | Turbo transforms docs use `i`/`u`/`d`; Edge EVM docs use `c`/`d`; adapter deletes only on `d` | A later live sample must confirm insert/update letters before treating deletes as complete |
| Goldsky curated EVM numeric `start_at` | Sources overview documents `latest` or `earliest` for EVM; FAQ mentions a recent block number for testing | Backfill start semantics stay unconfirmed without a later approved sample |

## Local engineering added in this pass

- Documented method-weight tables and conservative probe estimates.
- Credential-safe dry-run probe runner. Live mode is refused.
- Offline validator `pnpm validate:discovery-remaining-providers`.
- `DiscoveryIngestBudget` can charge dRPC and Validation Cloud with documented conservative CU. Default construction remains Alchemy. QuickNode and Goldsky cannot be charged as RPC CU.
- Goldsky Raw Blocks windows must be contiguous and parent-linked.
- Routing, quota hard limits, writer defaults, and activation flags are unchanged.

dRPC and Validation Cloud still have documented 50M CU local ledger entries from the previous pass. Those entries are included-allowance accounting, not a finding that provider-side Free cutoff is proven.

## Bounded probe proposals

Shared rules: chain 4663 only, 10 minutes, concurrency 1, zero retries after transport failure, owner-injected credentials, no writer, no production database, no quota exhaustion.

### dRPC

Still refused. If later approved after dashboard confirmation: 12 HTTPS requests, 2,000 CU, one concurrent request, zero retries. Do not request archive, debug, or WSS on Free. Do not test cutoff by spending the pool.

### Validation Cloud

Still refused. If later approved after dashboard confirmation: 12 HTTPS requests, one WSS `newHeads` subscribe and unsubscribe, at most 8 notifications, 2,000 CU, 10 minutes, chain 4663 only. The notification cap is required because each notification is documented at 10 CU.

### QuickNode and Goldsky

No live probe is proposed. Both remain blocked until credit expiry, consumption, and hard spending protections are confirmed. No stream or pipeline.

## Refusal conditions

Refuse live use when any of the following is true:

- Free or starter cutoff / hard spending protection is unconfirmed
- Method or stream weights needed for the local cap are unconfirmed
- Robinhood chain access on the actual key or plan is unconfirmed
- Archive, range, receipts, or reorg behavior required by the job is unprobed
- Owner approval naming provider, credential handle, request cap, CU/credit cap, time cap, and cost cap is missing
- The request would retrieve or print credentials
- The request would start a stream, pipeline, sink, webhook, writer, or production write

## Sources retrieved December 25, 2026

- https://drpc.org/pricing
- https://drpc.org/docs/pricing/plans
- https://drpc.org/docs/pricing/requests
- https://drpc.org/docs/pricing/compute-units
- https://drpc.org/docs/howitworks/ratelimiting
- https://drpc.org/docs/robinhood-api
- https://drpc.org/docs/robinhood-api/eventlogs/eth_getLogs
- https://drpc.org/docs/ethereum-api/eventlogs/eth_getLogs
- https://drpc.org/docs/polygon-api/eventlogs/eth_getLogs
- https://drpc.org/docs/robinhood-api/accountinfo/eth_getCode
- https://drpc.org/docs/howitworks/archive-nodes
- https://drpc.org/chainlist.md
- https://docs.validationcloud.io/nodeapi/about/billing
- https://docs.validationcloud.io/nodeapi/about/supported-chains
- https://docs.validationcloud.io/nodeapi/robinhood-chain/overview
- https://docs.validationcloud.io/nodeapi/robinhood-chain/execution-api/eth_getlogs
- https://docs.validationcloud.io/nodeapi/robinhood-chain/execution-api/eth_subscribe
- https://docs.validationcloud.io/nodeapi/about/changelog
- https://docs.validationcloud.io/nodeapi/about/admin-api-keys/create-endpoint
- https://www.quicknode.com/pricing
- https://www.quicknode.com/pricing.md
- https://www.quicknode.com/terms
- https://support.quicknode.com/articles/5387074982-1-month-free-trial
- https://www.quicknode.com/docs/platform/billing
- https://www.quicknode.com/docs/streams/billing
- https://www.quicknode.com/docs/streams/reorg-handling
- https://www.quicknode.com/docs/streams/faq
- https://www.quicknode.com/docs/robinhood/eth_getLogs
- https://support.quicknode.com/articles/5364861616-monthly-usage-limits
- https://support.quicknode.com/articles/3261121056-understanding-the-10-000-block-range-limit-for-querying-logs-and-events
- https://docs.goldsky.com/pricing/summary
- https://docs.goldsky.com/chains/robinhood-chain
- https://docs.goldsky.com/chains/supported-networks
- https://docs.goldsky.com/turbo-pipelines/delivery-guarantees
- https://docs.goldsky.com/turbo-pipelines/transforms/overview
- https://docs.goldsky.com/turbo-pipelines/sources/overview
- https://docs.goldsky.com/turbo-pipelines/sources/evm
- https://docs.goldsky.com/turbo-pipelines/sources/edge-evm
- https://app.goldsky.com/explore/robinhood_mainnet/raw_blocks
- https://app.goldsky.com/explore/robinhood_mainnet/raw_logs
