# PairFi V4 frontend integration

Technical boundary for the next agent. PairFi is **not** publicly deployed on Robinhood 4663.

```
V4 FRONTEND DISPLAY: IMPLEMENTED
V4 GRADUATION DATA: IMPLEMENTED
V4 PRODUCTION SWAP ROUTING: NOT YET IMPLEMENTED
V4 SWAP INDEXING: NOT YET IMPLEMENTED
UNIVERSAL ROUTER SELECTION: NOT YET FINALIZED
```

## Display states

| State | API | Trading execution |
| --- | --- | --- |
| ACTIVE_CURVE | `status = ACTIVE_CURVE`, `graduationKind = NONE` | Existing bonding-curve buy/sell |
| V2_GRADUATED | `status = GRADUATED`, `graduationKind = V2`, `ammPool` set | Existing 46630 V2 router |
| V4_GRADUATED | `status = GRADUATED`, `graduationKind = V4`, `ammPool = null`, `v4.poolId` set | **None.** Informational / locked |

`GRADUATED + ammPool = null` is valid for V4. Do not treat it as still-on-curve or broken.

## Identity labels

| Thing | Label | Explorer |
| --- | --- | --- |
| Token | Token Contract Address | address/token OK |
| Curve | Bonding Curve Address | address OK |
| Legacy V2 | V2 Pool Address | address OK |
| V4 pool | V4 Pool ID | **never** `/address/<poolId>` — bytes32 copy only |
| Locker | Graduation Locker | address OK |
| Hook | Graduation Hook | address OK |

## Deferred (do not implement here)

- Uniswap V4 swap routing from this DApp
- Universal Router selection
- Permit2
- V4 PoolManager swap indexing

Preview lock (`PAIRFI_PREVIEW_LOCK_TRADING`) still applies to curve and legacy V2 execution.
