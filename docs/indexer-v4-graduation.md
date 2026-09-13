# PairFi indexer: V2 vs V4 graduation

This is a technical data-layer note. PairFi is **not** publicly deployed on Robinhood Chain mainnet (`4663`). Do not treat this document as a mainnet launch announcement.

## V2 graduation (legacy / 46630 testnet)

On-chain `PairRegistry.recordGraduation(pairId, ammPool)` writes a Uniswap V2 pair address into `Pair.ammPool` and emits `MarketGraduated(pairId, v2Pool, graduatedAt)`.

Indexed representation:

- `Pair.status = GRADUATED`
- `Pair.ammPool =` the V2 pair address
- no `PairV4Graduation` row
- API `graduationKind = "V2"`
- post-graduation trades come from that address’s V2 `Sync` / `Swap` logs

Existing 46630 / PFTL markets stay on this path. `contracts/deployments/46630.json` is V2/mock-graduation infrastructure and must not be rewritten as V4.

## V4 graduation sidecar

On-chain `PairRegistry.recordV4Graduation` **does not** write `ammPool`. The on-chain pair field stays `address(0)`. The sidecar (`getV4Graduation`) stores:

| Field | On-chain type | Database / API |
| --- | --- | --- |
| `poolId` | `bytes32` | hex string (66 chars). **Not an address.** |
| `positionId` | `uint256` | decimal string (not a JS number) |
| `hook` | `address` | lowercase address |
| `locker` | `address` | lowercase address |
| `fee` | `uint24` | 32-bit int / JSON number |
| `tickSpacing` | `int24` | 32-bit int / JSON number |
| dust, amounts, `sqrtPriceX96`, `liquidity` | `uint256` / `uint160` / `uint128` | `Decimal(78,0)` or decimal strings |

`MarketGraduated(pairId, locker)` still fires so legacy listeners see a graduation, but the indexed `ammPool` argument is the **locker**, not a V2 pool. The indexer must not subscribe that locker for V2 `Sync`/`Swap`.

API for a V4 market:

- `status = "GRADUATED"`
- `graduationKind = "V4"`
- `ammPool = null`
- `v4.poolId` / `positionId` / `hook` / `locker` / `fee` / `tickSpacing` / dust as exact values

## Why V4 `ammPool` is null

`poolId` is `keccak256(abi.encode(PoolKey))`, a 32-byte id. Folding it into `ammPool` (a 20-byte address column) would corrupt both V2 and V4 consumers. V2 keeps the address column; V4 uses the sidecar.

## Canonical events and source of truth

PairRegistry storage is authoritative. The indexer reads `getPair` and `getV4Graduation` **separately**.

- `getPair` is required. If it fails, graduation venue is not invented from `MarketGraduated.args.ammPool` (on V4 that argument is the locker).
- `getV4Graduation` is optional. The PairRegistry deployed on Robinhood testnet **46630** predates this getter; a revert / missing selector is treated as **V4 capability unavailable**, not as a failed pair read. A non-zero `getPair.ammPool` on that path is **V2**.
- A V4-capable registry with `poolId == bytes32(0)` and a non-zero `getPair.ammPool` is also **V2**.
- A non-zero sidecar `poolId` is **V4**; indexed `ammPool` stays null and the locker is never subscribed as a V2 pool.

Do not hardcode `chainId == 46630` for this decision. Capability and on-chain state decide the path.

| Event | Contract | Role |
| --- | --- | --- |
| `V4GraduationRecorded` | PairRegistry | Canonical sidecar. Always emitted on successful V4 graduation. |
| `GraduationCompleted` | BondingCurve | Same sidecar fields plus token amounts. Always emitted on the V4 curve path; treated as an idempotent merge. |
| `GraduationDustRecorded` | BondingCurve | `graduationDustBase` / `graduationDustQuote`. V4 path only. |
| `V4LiquidityPositionCreated` | V4LiquidityManager | Optional extras (ticks, `sqrtPriceX96`, liquidity). Indexed only when a V4 manager address is configured. **Not present on 46630.** |

The indexer does not depend on `V4LiquidityPositionCreated` to mark a market graduated.

`GraduationDustRecorded` is update-only. The indexer will not create a sidecar without a valid `bytes32 poolId` (an empty row would be an invalid V4 record). In `BondingCurve._graduate`, PairRegistry sidecar events are emitted during `recordV4Graduation` before the curve’s dust log. The indexer also processes PairRegistry (static) logs before bonding-curve (dynamic) logs in the same batch, so the sidecar row exists before dust is applied. Replay of the same dust event updates the same `pairId` row.

## Frontend vs routing

```
V4 FRONTEND DISPLAY: IMPLEMENTED
V4 GRADUATION DATA: IMPLEMENTED
V4 SWAP ROUTING CODE: IMPLEMENTED
PUBLIC PAIRFI 4663 V4 TRADING: NOT ENABLED
V4 SWAP INDEXING: NOT YET IMPLEMENTED
```

See `docs/v4-frontend-integration.md` and `docs/v4-trading-routing.md`.

## V4 swap ingestion

**DEFERRED TO THE SWAP INDEXER & PORTFOLIO MILESTONE.**

This layer stores graduation metadata only. It does not ingest Uniswap V4 `PoolManager` swaps, so post-graduation V4 volume / trade history is not available yet. `Trade.venue = "AMM"` remains the V2 pool path. Routing/execution is proven separately; do not invent client-side Trade rows.

## 4663

No PairFi production deployment artifact exists for chain `4663`. Do not create `contracts/deployments/4663.json` from this work. Local 4663 usage so far has been Anvil forks of Robinhood mainnet contracts, not a public PairFi deploy.
