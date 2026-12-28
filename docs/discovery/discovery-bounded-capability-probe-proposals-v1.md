# Discovery bounded capability-probe proposals v1

Proposals only. No live RPC, Substreams, GraphQL, dashboard, or provider request is authorized by this note. Each probe requires later owner approval, a dedicated discovery credential, and a hard local cutoff.

These probes do not start a writer, lift writer limits, activate streams, pipelines, sinks, or webhooks, or write production databases.

## Shared limits for every probe

| Limit | Proposed bound |
| --- | --- |
| Chain | 4663 only |
| Wall clock | 10 minutes |
| Concurrent requests | 1 |
| Retries | 0 after the first transport failure |
| Credentials | Owner-injected at runtime. Never copied into source control. |
| Writer | Unstarted |
| Production database | Untouched |
| Success criterion | Record method availability, range, and cutoff. Record archive only when the provider plan documents archive. Do not ingest history. |

If a documented free hard limit is missing, the probe stays refused.

## Alchemy

Already live-verified earlier for dedicated discovery RPC. No new Alchemy probe is proposed in this pass.

Proposed remaining budget if a later confirmation is approved: 2,000 CU, 20 requests, 10-block `eth_getLogs`.

## QuickNode

Blocked until remaining credits, expiry, and a hard cap are confirmed. No probe is proposed.

## Goldsky

Blocked until credit expiry and consumption limits are confirmed. No pipeline probe is proposed.

## The Graph Market

No stream, sink, or worker activation. A later approved fixture-range completeness check, if authorized, would be limited to 1,000 processed blocks, 16 MiB egress, 1 worker, 1 stream, and 10 minutes.

## dRPC

Purpose: confirm Free-key Robinhood access, near-head headers, a small `eth_getLogs` window, and receipts. Current plans docs say Free Archive, Debug & Trace, and WebSocket are unavailable. Do not request archive, debug, or WSS on Free.

| Bound | Value |
| --- | --- |
| Requests | 12 |
| Compute units | 2,000 of the documented 50M monthly pool |
| Blocks touched | finalized head, head-32, and one 10-block log window |
| Time | 10 minutes |
| Cost | $0 on Free, subject to later cutoff confirmation |

Proposed calls: `eth_chainId`, `eth_blockNumber`, `eth_getBlockByNumber` at head and head-32, `eth_getLogs` for 1, 10, and 11 blocks, `eth_getBlockReceipts` if documented.

Fail closed if Free-key Robinhood access, range, or cutoff cannot be established. Do not exhaust the 50M pool to test cutoff.

## Validation Cloud

Purpose: confirm the provisioned Robinhood mainnet HTTPS/WSS endpoint, archive, log range, and cutoff.

| Bound | Value |
| --- | --- |
| Requests | 12 HTTPS; 1 WSS `eth_subscribe` newHeads then unsubscribe; at most 8 notifications |
| Compute units | 2,000 of the documented 50M monthly pool |
| Blocks touched | finalized head, head-32, and one 10-block log window |
| Time | 10 minutes |
| Cost | $0 on Free, subject to later cutoff confirmation |

Fail closed if the endpoint is not chain 4663 or if archive/range/cutoff remain unknown. Each WSS notification is documented at 10 CU, so the notification cap is required.

## Chainstack

Purpose: confirm Developer-plan 3M RU, 25 RPS, 100-block free `eth_getLogs`, and full-node archive refusal.

| Bound | Value |
| --- | --- |
| Requests | 15 |
| Request units | 30 of the documented 3M monthly pool |
| Blocks touched | one 100-block log window and one 101-block refusal check |
| Time | 10 minutes |
| Cost | $0; extra usage stays disabled |

Do not request Growth features, IP allowlists, or Origin restrictions.

## Pinax

Purpose: confirm Robinhood mainnet RPC and Extended Substreams listing without starting a hosted stream.

RPC proposal:

| Bound | Value |
| --- | --- |
| Requests | 10 of the documented 120/minute |
| Shared allowance | 60 usd-micro of the documented $25 |
| Blocks touched | finalized head and one 10-block log window |
| Time | 10 minutes |

Substreams proposal, only after a separate stream approval:

| Bound | Value |
| --- | --- |
| Processed blocks | 100 |
| Egress | 4 MiB |
| Workers | 1 of 5 per stream |
| Shared allowance | 1,000 usd-micro |
| Time | 10 minutes |

Robinhood Sepolia Substreams stays unavailable. No sink or webhook.

## Uniswap

Optional trading adapter only. Agent 2 safety boundaries remain unchanged. No discovery probe.

## Approval required

Each live probe needs a later owner approval naming provider, credential handle, request cap, CU/RU/block/egress cap, time cap, and cost cap. Until that approval, adapters stay fixture-only and routes stay fail-closed.
