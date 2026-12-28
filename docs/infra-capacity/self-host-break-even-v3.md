# Self-hosted break-even v3

Analysis date: **2026-12-28**. Plan C research in `plan-c-self-hosted-v1.md` is preserved. Implementation remains deferred until funding and separate approval.

No node invoice, disk quote, or bandwidth measurement exists. A self-hosted monthly cost `S` is unknown. Do not invent a monthly node price.

Agent 4 finding: Substreams is not a self-hosted substitute.

## Unresolved feasibility

| Requirement | Status |
| --- | --- |
| Robinhood Chain 4663 node software and sync source | Unresolved |
| Archive depth from blocks `8928` and `9070` | Unresolved |
| `eth_getLogs` range, receipts, and `eth_call` | Unresolved |
| Reorg and checkpoint behavior versus hosted RPC | Unresolved |
| Hardware, disk, and bandwidth for chain growth | Unmeasured |
| Hosting location, backups, and monitoring | Unresolved |
| Isolation from trading RPC | Required, not provisioned |
| Operator on-call and upgrade path | Unresolved |
| Actual monthly invoice | Unmeasured |

## Break-even inequalities

`S` is unknown. Hosted comparison costs exclude Alchemy credits.

| Hosted scenario | Monthly cash | Break-even |
| --- | ---: | --- |
| `$0` incomplete free-first | `$0` | Self-host is a coverage decision, not a cheaper incomplete plan |
| Sequenced Pinax Pro extraction | `$49` | `S < 49` and same incomplete job |
| Sequenced Graph Scaling extraction | `$100` | `S < 100` |
| Simultaneous Scaling + Pinax Pro | `$149` | `S < 149` |
| Canonical sequenced tip month | `$252.97` | `S < 252.97` |
| Canonical simultaneous continuous headers | `$301.97` | `S < 301.97` |
| History every-block headers after Free offset | `$1,304.58` | `S < 1304.58` and headers only |
| Optional Alchemy 200-block stay-live | `$591.34` | `S < 591.34` |
| Optional Alchemy RPC-only stay-live | `$979.86` | `S < 979.86` |

## Assumption bands, not quotes

| Assumed `S` USD/month | Below `$100` extraction? | Below `$149` simultaneous? | Below `$252.97` canonical sequenced? | Below `$301.97` canonical simultaneous? | Below `$979.86` RPC stay-live? |
| ---: | --- | --- | --- | --- | --- |
| `50` | Yes | Yes | Yes | Yes | Yes |
| `100` | No | Yes | Yes | Yes | Yes |
| `150` | No | No | Yes | Yes | Yes |
| `250` | No | No | Yes | Yes | Yes |
| `500` | No | No | No | No | Yes |
| `1,000` | No | No | No | No | No |

These bands are labeled assumptions. They are not hardware quotes.

## Decision

Keep Plan C deferred. Compare numerically only after a real quote shows `S` below the cheapest sustainable hosted complete-coverage cost. If Scaling plus Pinax Pro terms hold, that complete hybrid continuous-header cost is `$301.97` with Free offset, or `$315.47` without Free offset. If that hybrid is unavailable, compare against optional Alchemy PAYG `$591.34` or `$979.86`. History every-block headers remain a separate `$1,304.58` bill. A quote below `$49`, `$100`, `$149`, or `$166.47` is not enough, because those figures are incomplete jobs. Do not provision a node, change routing, or treat the stub as capacity.
