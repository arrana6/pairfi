# PairFi Uniswap V4 Graduation — Engineering Specification

Status: production target (local Foundry core). V2 mock graduation remains the legacy / Robinhood Testnet state-machine reference. This document does **not** change bonding-curve trading fees, creator-fee splits, or launch economics.

## Intended production flow

```
ACTIVE_CURVE
  → threshold reached
  → GRADUATING
  → permissionless graduate()  (or privileged completeGraduation() during global pause)
  → derive PairFi V4 PoolKey (never caller-supplied)
  → initialize pool at FINAL CURVE PRICE (never oracle)
  → mint full-range V4 liquidity
  → PositionManager NFT / PoolManager position custody → immutable GraduationLocker
  → PairRegistry records V4 poolId / position / hook / fee / tickSpacing
  → GRADUATED
```

Oracle usage is launch sizing / USD valuation only. Graduation price is the bonding curve’s final spot.

---

## 1. PoolKey fields

PairFi derives a single canonical `PoolKey` per market. Callers cannot supply a pool address or `PoolKey`.

| Field | Source |
| --- | --- |
| `currency0` | `min(baseToken, quoteAsset)` as `Currency` |
| `currency1` | `max(baseToken, quoteAsset)` as `Currency` |
| `fee` | PairFi-approved constant (test/default: `3000` = 0.30%) |
| `tickSpacing` | PairFi-approved constant matching that fee tier (`60`) |
| `hooks` | Immutable PairFi no-remove hook (CREATE2-mined address) |

`fee` is a static Uniswap LP fee. The dynamic-fee bit (`0x800000`) is **not** set. No creator-fee or dynamic-fee hook logic ships in this version.

## 2. Token ordering

Uniswap V4 requires `currency0 < currency1` (address sort). PairFi always sorts:

```
currency0 = base < quote ? base : quote
currency1 = base < quote ? quote : base
```

`sqrtPriceX96` is always `sqrt(amount1 / amount0)` in **raw token units**, not “base/quote” human units.

## 3. Fee

Default / test fee: **3000** (0.30%, hundredths of a bip). Chosen to match the conventional Uniswap medium tier and typical V2 0.30% pool fee. Bonding-curve `FeeManager` trading fees are unchanged.

## 4. tickSpacing

Default / test tick spacing: **60**, the official Uniswap spacing for the 0.30% tier.

## 5. Hook

`PairFiGraduationHook` is a minimal V4 hook. It has two jobs: (1) make graduation liquidity structurally non-removable, and (2) prevent a stranger from initializing the PairFi `PoolKey` at another price (which would brick retry).

Official flags (from `v4-core` `Hooks.sol`, do not invent bits):

- `BEFORE_INITIALIZE_FLAG = 1 << 13`
- `BEFORE_REMOVE_LIQUIDITY_FLAG = 1 << 9`

`getHookPermissions()` sets **only** `beforeInitialize` and `beforeRemoveLiquidity`.

Behavior:

- `beforeInitialize`: revert unless `sender` is the immutable GraduationLocker (the only contract allowed to call `PoolManager.initialize` for PairFi pools).
- `beforeRemoveLiquidity` with `liquidityDelta < 0` → revert (`GraduationLiquidityLocked`). Principal cannot be removed.
- `liquidityDelta == 0` → allow. Official `Hooks.beforeModifyLiquidity` treats `liquidityDelta <= 0` as the remove path; a zero-delta poke is how future fee collection can run **without** unlocking principal.

No swap hooks, no donate hooks, no fee overrides, no hook deltas.

The hook address **must** encode both flags in its low 14 bits (`0x2200`). Tests may `deployCodeTo` that address. Production uses CREATE2 + official `HookMiner` (`v4-periphery/test/shared/HookMiner.sol`). The miner script is local-only and must not be pointed at Robinhood Mainnet 4663 or Testnet 46630.

## 6. poolId derivation

Official `PoolIdLibrary.toId(PoolKey)`:

```
poolId = keccak256(abi.encode(poolKey))  // 5 × 32-byte slots, 0xa0 bytes
```

PairFi never accepts an arbitrary `poolId`. The registry stores the derived id after a successful atomic graduation.

## 7. Final curve price calculation

At the instant `graduate()` runs:

```
quoteReserve = realQuoteReserve          // quote raw units, fees already excluded
baseRemaining = totalSupply - tokensSold // base raw units (PairFiToken is 18 decimals)
vT = virtualToken0 - tokensSold
quotePer1e18Base = (virtualQuote0 + quoteReserve) * 1e18 / vT
```

This is the bonding curve’s `currentPrice()` — quote raw units per `1e18` base raw units. It is **not** an oracle price and **not** a caller-supplied price.

If `vT == 0` or `quotePer1e18Base == 0`, graduation reverts (`InvalidPrice`).

## 8. sqrtPriceX96 calculation

Integer-only. No floating point.

`sqrtPriceX96 = sqrt(amount1 / amount0) * 2^96` encoded as:

```
ratioX192 = mulDiv(amount1, 2^192, amount0)
sqrtPriceX96 = sqrt(ratioX192)            // OpenZeppelin Math.sqrt
```

Bounds: `TickMath.MIN_SQRT_PRICE < sqrtPriceX96 < TickMath.MAX_SQRT_PRICE`.

Mapping from curve price to `(amount0, amount1)`:

- If `base < quote`: `amount0 = 1e18`, `amount1 = quotePer1e18Base`
- If `quote < base`: `amount0 = quotePer1e18Base`, `amount1 = 1e18`

This is equivalent to `amount1/amount0 = quote_raw/base_raw` or the reciprocal, depending on address order.

## 9. 18/18 decimal handling

PairFiToken is always 18 decimals. WETH / 18-decimal quotes use the formulas above directly: `quotePer1e18Base` is already in 18-decimal quote wei per 1 token.

Example: 1 token = 0.01 WETH → `quotePer1e18Base = 1e16`. If token is `currency0`, `encodeSqrtRatioX96(1e16, 1e18)`.

## 10. 18/6 decimal handling

USDG (6 decimals) reserves and `currentPrice()` are already in 6-decimal raw units. No extra decimal scaling is applied on top of `quotePer1e18Base`.

Example: 1 token = 1 USDG → `quotePer1e18Base = 1e6`. Raw ratio `quote/base = 1e6/1e18 = 1e-12` when USDG is `currency1`.

## 11. Full-range tick boundaries

Use official `TickMath` usable ticks snapped to `tickSpacing`:

```
tickLower = (MIN_TICK / tickSpacing) * tickSpacing   // Solidity truncates toward zero
tickUpper = (MAX_TICK / tickSpacing) * tickSpacing
```

For `tickSpacing = 60`: `tickLower = -887220`, `tickUpper = 887220`.

Do **not** mint concentrated / narrow ranges. Liquidity is permanent, passive, and creator-proof.

## 12. NFT custody

`GraduationLocker` is the immutable custodian.

Production custody model (strongest lock):

1. The locker (or PositionManager mint with `recipient = locker`) is the owner of the V4 position.
2. If a PositionManager ERC-721 is minted, it is transferred only to the locker.
3. The locker records `pairId → {poolId, positionId, tickLower, tickUpper, salt, liquidity}`.
4. The locker implements `onERC721Received` so a PositionManager NFT can land here.
5. The locker exposes **no** `transferFrom` / `safeTransferFrom` / `decreaseLiquidity` / principal withdrawal.

A PairFi soulbound receipt `positionId` is assigned so the registry and indexer have a stable uint256 even when the underlying V4 position is PoolManager-owned (owner = locker, not a transferable NFT). When a PositionManager token is used, `positionId` is that ERC-721 `tokenId`.

## 13. Liquidity locking invariant

**Graduation principal can never be withdrawn by the creator, an admin, a random wallet, or the locker itself.**

Enforced by three independent layers:

1. **Hook** — `beforeRemoveLiquidity` reverts on `liquidityDelta < 0`.
2. **Locker** — no function decreases liquidity, transfers the NFT, or sends graduation inventory to an admin.
3. **Manager** — no leftover-sweep-as-treasury; no arbitrary `PoolKey`; no general withdrawal.

Fee collection (future) may use `liquidityDelta == 0` only. Autocompounding is out of scope.

## 14. Graduation event schema

PairFi emits its own canonical records. Do not rely solely on Uniswap logs.

### `GraduationReached` (curve, existing)

```
GraduationReached(uint256 realQuoteReserve, uint256 tokensSold)
```

Emitted when the market first enters `GRADUATING`.

### `GraduationCompleted` (curve)

```
GraduationCompleted(
    bytes32 indexed pairId,
    bytes32 indexed poolId,
    uint256 positionId,
    address base,
    address quote,
    uint256 baseAmount,
    uint256 quoteAmount,
    uint24 fee,
    int24 tickSpacing,
    address hook,
    address locker
)
```

### Manager / locker

```
V4LiquidityPositionCreated(
    bytes32 indexed pairId,
    bytes32 indexed poolId,
    uint256 positionId,
    address indexed locker,
    address currency0,
    address currency1,
    uint256 amount0,
    uint256 amount1,
    uint128 liquidity,
    int24 tickLower,
    int24 tickUpper,
    uint160 sqrtPriceX96
)

GraduationPositionLocked(
    bytes32 indexed pairId,
    bytes32 indexed poolId,
    uint256 positionId,
    uint128 liquidity
)
```

V2 mock path continues to emit the legacy `Graduated(address ammPool, uint256 baseLiquidity, uint256 quoteLiquidity)`.

## 15. Retry behavior

`graduate()` is permissionless once `CurveState.GRADUATING`.

If any external V4 step fails (initialize, mint, custody, amount validation, FoT check, dust), the **entire transaction reverts**. Curve state remains `GRADUATING`. Reserves stay on the curve. Anyone may retry.

`graduate()` is **not** blocked by per-market pause or deprecation (S2). A global emergency trading pause **may** temporarily block `graduate()`.

## 16. Failed graduation behavior

| Failure | Result |
| --- | --- |
| Pool already initialized (stranger or prior partial attempt that cannot happen atomically) | revert; stay `GRADUATING` |
| `initialize` revert / invalid sqrt price | revert; stay `GRADUATING` |
| Mint / settle / NFT custody revert | revert; stay `GRADUATING` |
| Leftover inventory `> maxDust(provided)` | revert; stay `GRADUATING` |
| Fee-on-transfer / rebasing shortfall | revert; stay `GRADUATING` |
| Success | `GRADUATED` + locked position |

Never mark `GRADUATED` without a valid locked position. Never leave a half-migrated market. Checks-effects-interactions plus `nonReentrant`: state is set to `GRADUATED` before external calls so a callback cannot double-graduate; a failing call reverts the state change.

## 17. Leftover handling

**Do not** carry forward V2 `sweepResidual` leftover-as-treasury behavior.

After mint:

1. Compute unused base and unused quote still held by the manager/locker from this graduation.
2. If either unused amount exceeds the explicit dust cap, revert.
   - `DUST_ABS = 1000` raw units
   - `DUST_BPS = 10` (0.10% of the provided amount)
   - `maxDust(provided) = max(DUST_ABS, provided * DUST_BPS / 10_000)`
   Full-range V4 mint rounding at 18-decimal scale exceeds 1000 wei; the bps cap keeps leftovers economically tiny without treating them as treasury.
3. If unused amount is within the cap, refund that dust to the **bonding curve** (fee pot), never to treasury or admin.
4. V4 manager has **no** residual sweep function.

## 18. Pause / deprecate behavior (S2 — graduating-funds trap)

Audit finding: a market can reach `GRADUATING` then be paused or deprecated such that `graduate()` can never run, trapping user reserves.

New invariant: **a market that has legitimately reached `GRADUATING` always has a safe path to complete the predetermined graduation. Nobody can extract graduation principal.**

| Control | Trading (buy/sell) | `graduate()` | Privileged `completeGraduation()` |
| --- | --- | --- | --- |
| Market `PAUSED` | blocked | **allowed** | allowed (same predetermined ops) |
| Market `DEPRECATED` | blocked permanently | **allowed** | allowed |
| Global `tradingPaused` | blocked | temporarily blocked | **allowed** (EMERGENCY / SUPER_ADMIN only) |

Registry `recordGraduation` / `recordV4Graduation` must accept completion when the **underlying lifecycle** is `GRADUATING`, even if the current status is `PAUSED` or `DEPRECATED`. Deprecation stores that underlying status so completion is not bricked.

`completeGraduation()` may **only** run the same predetermined migration as `graduate()`. It must never transfer reserves to an admin wallet. There is **no** general admin withdrawal.

## 19. Post-graduation fee assumptions

- Bonding-curve creator fees and protocol fees accrued **before** graduation remain on the curve and stay claimable / sweepable exactly as today. They are not AMM inventory.
- The V4 pool charges the static `PoolKey.fee` (0.30% in tests) on post-graduation swaps. This is Uniswap LP fee accounting, not a PairFi creator-fee change.
- Future PairFi fee collection from the locked position must use zero-delta poke / collect, never `decreaseLiquidity` of principal. Not implemented in this version.
- No dynamic fees, no hook-based swap fees.

## 20. Indexer fields required later

Do **not** silently store `poolId` in `ammPool`. V2 `ammPool` stays an address (V2 pair or zero for V4).

On-chain (`PairRegistry` sidecar, not a `Pair` struct rewrite):

| Field | Type | Notes |
| --- | --- | --- |
| `poolId` | `bytes32` | `PoolId.unwrap` |
| `positionId` | `uint256` | PositionManager tokenId or PairFi receipt id |
| `hook` | `address` | no-remove hook |
| `fee` | `uint24` | pool fee |
| `tickSpacing` | `int24` | pool spacing |
| `locker` | `address` | GraduationLocker |
| `currency0` / `currency1` | `address` | sorted |
| `sqrtPriceX96` | `uint160` | opening price |
| `tickLower` / `tickUpper` | `int24` | full-range |
| `liquidity` | `uint128` | minted liquidity |

Events listed in §14 are the canonical indexer source. Prisma / frontend / pair-detail liquidity UI are **out of scope** for this change.

---

## Lifecycle (unchanged names)

`ACTIVE_CURVE → GRADUATING → GRADUATED`

V2 mock `LiquidityManager` remains for legacy / testnet tests. Production target is V4-only.

## Unsupported quotes

Fee-on-transfer and rebasing quote tokens are **rejected** (exact-balance check after `transferFrom`). They are not supported as graduation inventory.

## Official V4 dependencies (pinned)

Installed under `contracts/lib/` for local Foundry (no public-chain deploy):

| Package | Pin | Used surfaces |
| --- | --- | --- |
| `Uniswap/v4-core` | official tag **v4.0.0** | `PoolManager`, `IPoolManager`, `PoolKey`, `PoolId` / `PoolIdLibrary`, `Currency`, `Hooks`, `TickMath`, `StateLibrary`, `IUnlockCallback`, `IHooks` |
| `Uniswap/v4-periphery` | official `main` at install (2026-09-12) | `LiquidityAmounts`, `HookMiner` (`test/shared/HookMiner.sol`), `IPositionManager` available for later POSM mint |

Nested unused submodule trees (duplicate OZ / forge-std / nested v4-core) were pruned after compile/test. Remappings live in `contracts/remappings.txt`.

Hook flags are **only** the official `Hooks.sol` bits: `BEFORE_INITIALIZE_FLAG = 1 << 13`, `BEFORE_REMOVE_LIQUIDITY_FLAG = 1 << 9`.

## Deployment constraints

- No deploy to Robinhood Mainnet 4663.
- Do not redeploy Robinhood Testnet 46630 as part of this work.
- Do not wire Robinhood mainnet Uniswap / hook addresses into `Deploy.s.sol`.
- Local / unit-test only.
