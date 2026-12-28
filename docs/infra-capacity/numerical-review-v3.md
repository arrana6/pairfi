# Independent numerical review v3

Review date: 2026-12-28. Supplementary no-credit free-first package. The reviewer did not author the model. No live RPC, provider request, database, credential, or git write was used.

Accepted RPC baseline remains commit `e3a3349`. Accepted hybrid baseline remains commit `1a096d1`. Sizing heads remain the 2026-12-23 inventory snapshot: finalized `144795056`, confirmed `144795048`. Those heads are not a 2026-12-28 live observation.

## Verdict

**PASS**

Independent recomputation matches the required v3 figures. Accepted RPC and hybrid files were not rewritten. `validate_model.py`, `validate_hybrid.py`, and `validate_free_first.py` print `ok`.

## Required recomputations

| Check | Independent result | Verdict |
| --- | --- | --- |
| History span | `144,795,048 - 8,928 + 1 = 144,786,121` | PASS |
| Graph Free `1,000` B/block bind | `5 GiB / 1,000 = 5,368,709.12` | PASS |
| History gap / months at bind | `139,417,411.88` / `26.9685` | PASS |
| Tip-first near-head gap | writer `11,461,290.88`; dashboard `18,631,290.88` | PASS |
| Combined mixed `1,000` B | `18,621,295.12`; covers `16.83M`, not `24M` | PASS |
| Alchemy Free headers | `1,500,000` reads; gap CU `306,600,000` | PASS |
| PAYG | stay-live `$979.86`; headers `$166.47`; Free offset `$152.97`; sequenced `$252.97`; simultaneous `$301.97` | PASS |
| Writer same-month Scaling overage | extra `6,616,121` blocks; cash `$119.848363` | PASS |
| Dashboard same-month Scaling overage | extra `13,786,121` blocks; cash `$141.358363` | PASS |
| Pinax Pro vs history | `114,285,714 < 144,786,121` | PASS |
| Scaling history egress threshold | `3,708.03` B/block | PASS |
| FAQ / catch-up / catalog | `$1,125.67` / `$401.74` / `$1,187.77` | PASS |
| Five-day writer growth | `2,805,000`, sensitivity, not a live head | PASS |
| Credits / `S` / activation | credits false; `S` null; activation unchanged | PASS |
| Units and unverified guarantee | separate; Pinax, dRPC, Validation Cloud, QuickNode, Goldsky excluded | PASS |

Additional figures also recompute: history every-block headers `2,895,722,420` CU, `$1,304.58` after Free offset; Pinax Pro mixed `106,020,692` blocks/month; two mixed months cover history; Pinax Pro plus continuous headers `$201.97`.

## Claim checks

- Alchemy credits and partnership support are not assumed. PAYG remains an optional comparison.
- Self-host monthly cost remains unknown. Bands are labeled assumptions.
- Activation sequence is unchanged.
- Graph Free is a documented quota with an unverified stream. After review, gap fields were renamed from `guaranteed_*` to `documented_graph_free_*`.
- Canonical `$252.97` / `$301.97` price continuous every-block headers. History headers remain a separate bill.

## Residual notes

- Display rounding: docs print `5,368,709` and `18,621,295`; exact values keep `.12`.
- Pinax Pro two-month history fit assumes multiplier `1.0`, `1,000` B/block, and no RPC share of the `$200` ledger.
- Graph Scaling overage remains Agent 4 documented paid reference, not live-verified.
