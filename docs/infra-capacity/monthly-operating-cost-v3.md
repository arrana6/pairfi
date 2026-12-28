# Monthly operating cost without Alchemy credits v3

Analysis date: **2026-12-28**. Accepted RPC baseline `e3a3349`. Accepted hybrid baseline `1a096d1`. Stay-live figures remain offline models, not a running writer.

Alchemy startup credits and partnership support are removed as funding assumptions. Alchemy PAYG remains an optional cost comparison.

## Optional Alchemy PAYG comparison

| Case | CU/month | PAYG USD | FAQ `$0.525`/M | Fits Free? |
| --- | ---: | ---: | ---: | --- |
| Full stay-live, 10-block | `2,144,142,000` | `$979.86` | `$1,125.67` | No |
| Full stay-live, 200-block | `1,280,763,000` | `$591.34` | `$672.40` | No |
| Every-block headers, writer rate | `336,600,000` | `$166.47` | `$176.72` | No |
| Every-block headers above Free | `306,600,000` | `$152.97` | `$160.97` | n/a |
| Dated live catch-up, Free 10-block | `859,427,280` | `$401.74` | `$451.20` | No |
| Catalog from `8928`/`9070`, Free 10-block V2 worst case | `2,606,150,340` | `$1,187.77` | `$1,368.23` | No |

These PAYG figures assume paid monthly CU. Account capabilities remain unprobed. They are not a partnership price.

## Zero-credit hybrid scenarios

| Scenario | Cash USD/month | What it buys | Complete coverage? |
| --- | ---: | --- | --- |
| Free-first | `$0` | Graph Free slices after later approval; Alchemy Free sparse verification | No |
| Pinax Pro sequenced | `$49` | History in two mixed months, then tip, if later verified | Extraction yes across months; verification incomplete on Free |
| Graph Scaling sequenced | `$100` | Dedicated history month, then tip months, if terms verify | Extraction yes across months; verification incomplete on Free |
| Scaling + Pinax Pro | `$149` | Same-month history and tip at multiplier 1 if both verify | Extraction yes; verification incomplete on Free |
| Scaling + overage reference | `$119.85` writer / `$141.36` dashboard | Same-month Scaling-only if Agent 4 overage later verifies | Extraction only |
| Continuous canonical Pinax Pro tip month | `$201.97` | Pinax Pro `$49` + continuous every-block header PAYG with Free offset, if later verified | Continuous yes; history needs prior months; history headers separate |
| Continuous canonical sequenced tip month | `$252.97` | Scaling `$100` + continuous every-block header PAYG with Free offset | Continuous yes; history headers separate |
| Continuous canonical simultaneous | `$301.97` | `$149` extraction + `$152.97` header PAYG | Continuous yes; history headers separate |
| History every-block headers | `$1,304.58` | `2,895,722,420` CU after Free offset | History verification only |
| History month Scaling + history headers | `$1,404.58` | Scaling plus history header PAYG | History extraction and every-block history headers |
| Optional RPC-only stay-live | `$979.86` | Accepted 10-block writer | Continuous yes; history separate |

`$250` still does not fit Scaling plus every-block header PAYG with Free offset (`$252.97`). `$500` can fund canonical simultaneous coverage and still cannot fund 10-block RPC stay-live.

## Isolation

Discovery and trading budgets stay separate. Uniswap `6` RPS is not a discovery capacity source. Trading, autopilot, and agent RPC rates remain unmeasured and are not included above.
