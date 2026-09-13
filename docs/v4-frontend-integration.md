# PairFi V4 frontend integration

Technical boundary for display + gated V4 execution. PairFi is **not** publicly deployed on Robinhood 4663.

```
V4 FRONTEND DISPLAY: IMPLEMENTED
V4 GRADUATION DATA: IMPLEMENTED
V4 SWAP ROUTING CODE: IMPLEMENTED
V4 ROUTING FORK VALIDATION: IMPLEMENTED
V4 SWAP INDEXING: IMPLEMENTED
V4 PORTFOLIO HISTORY SUPPORT: IMPLEMENTED
PUBLIC PAIRFI 4663 DEPLOYMENT: NOT DONE
PUBLIC PAIRFI 4663 V4 TRADING: NOT ENABLED
```

See `docs/v4-trading-routing.md` for router identity, PoolKey reconstruction, Permit2, and the local fork proof.

## Display states

| State | API | Trading execution |
| --- | --- | --- |
| ACTIVE_CURVE | `status = ACTIVE_CURVE`, `graduationKind = NONE` | Existing bonding-curve buy/sell |
| V2_GRADUATED | `status = GRADUATED`, `graduationKind = V2`, `ammPool` set | Existing 46630 V2 router |
| V4_GRADUATED | `status = GRADUATED`, `graduationKind = V4`, `ammPool = null`, `v4.poolId` set | Informational unless `PAIRFI_ENABLE_V4_TRADING` is on **and** routing metadata validates on chain 4663 |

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

## Execution gate

- Default: V4 swaps stay disabled (`PAIRFI_ENABLE_V4_TRADING` unset/false).
- Preview lock (`PAIRFI_PREVIEW_LOCK_TRADING`) still overrides curve, V2, and V4.
- 46630 never uses the Universal Router V4 path.

## Deferred

- Native ETH sentinel routing
- Signed EIP-712 Permit2 (on-chain Permit2 allowance is what shipped)
- PUBLIC PAIRFI 4663 DEPLOYMENT and public V4 trading (implemented in code and fork-validated; not publicly deployed or enabled)
