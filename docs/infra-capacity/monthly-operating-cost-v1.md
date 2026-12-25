# Sustainable monthly operating cost v1

Analysis date: 2026-12-25. Stay-live figures are offline models, not a running writer.

## RPC-only stay-live

| Case | CU/month | PAYG USD | FAQ $0.525/M | Fits Free? |
| --- | ---: | ---: | ---: | --- |
| GetLogs only, 10-block | 908,820,000 | $423.97 | $477.13 | No |
| Full stay-live, 10-block | 2,144,142,000 | $979.86 | $1,125.67 | No |
| Full stay-live + 25% headroom | 2,680,177,500 | $1,221.08 | $1,407.09 | No |
| Full stay-live, 200-block getLogs, overhead unchanged | 1,280,763,000 | $591.34 | $672.40 | No |
| Full stay-live, provider cap 2,000, near-head batch still 200 | 1,280,763,000 | $591.34 | $672.40 | No |
| Every-block headers only | 336,600,000 | $166.47 | $176.72 | CU fits Free month, but stay-live writer does not |

GetLogs-only PAYG: first 300M at $0.50 = $150, remainder 608.82M at $0.45 = $273.97, total $423.97.

A sustainable Alchemy RPC month for the current writer model is about **$980**, or **$1,126** on the FAQ flat rate, before historical jobs, retries beyond the 25% case, and trading isolation overhead.

## Hybrid monthly sketches

These remain estimates. Stream activation is unauthorized.

| Case | Sketch | Cost | Label |
| --- | --- | --- | --- |
| Graph Free historical + Alchemy Free verification | 7M processed blocks + 30M CU | $0 | Incomplete. Cannot cover 16.83M monthly blocks or 2.14B stay-live CU. |
| Pinax Free historical | $25 shared | $0 extra | Unverified; excluded from guarantee |
| Pinax Pro historical | $49 with $200 included | $49 | Documented price; live unverified |
| Sampled header verify at 10% | 33,660,000 CU | $16.83 PAYG | Assumption from earlier hybrid review; sample rate not chosen |
| QuickNode tip stream | earlier Scale sketch | $499 | Assumed; account unverified; disabled |

Hybrid stay-live still needs a verification RPC. Every-block headers alone are 336.6M CU/month.

## $0 / $50 / $100 / $250 / $500 operating envelopes

| Monthly paid budget | Sustainable operation |
| ---: | --- |
| $0 | Development, incomplete historical slices, sparse verification, explicit gaps |
| $50 | Pinax Pro or Chainstack Growth if later approved; not RPC stay-live |
| $100 | Same, plus a small PAYG verification budget; still not stay-live |
| $250 | Larger historical or verification budget; still below 10-block stay-live |
| $500 | About 1.078B Alchemy PAYG CU; still below 2.144B 10-block stay-live and below 1.281B 200-block stay-live with unchanged overhead |

Sustainable complete stay-live on the current 10-block writer model needs about $980/month PAYG, plus catch-up and historical jobs in the months they run.

## Isolation

Discovery and trading budgets stay separate. Uniswap 6 RPS is not a discovery capacity source. Trading, autopilot, and agent RPC rates are unmeasured and are not included in the $980 discovery stay-live figure.
