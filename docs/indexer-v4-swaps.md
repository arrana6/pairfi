# PairFi indexer: Uniswap V4 swaps

Technical data-layer note. PairFi is **not** publicly deployed on Robinhood Chain mainnet (`4663`). Public V4 trading stays disabled.

```
V4 ROUTING CODE: IMPLEMENTED
V4 ROUTING FORK VALIDATION: IMPLEMENTED
V4 SWAP INDEXING: IMPLEMENTED
V4 PORTFOLIO HISTORY SUPPORT: IMPLEMENTED
PUBLIC PAIRFI 4663 DEPLOYMENT: NOT DONE
PUBLIC PAIRFI 4663 V4 TRADING: NOT ENABLED
```

`PAIRFI_ENABLE_V4_TRADING` is a frontend execution flag. It does **not** gate indexing.

## Architecture (unchanged curve / V2 path)

```
BondingCurve Buy/Sell  → recordTrade(venue=CURVE) → Trade + Position + snapshots
V2 pair Sync/Swap      → recordTrade(venue=AMM)   → Trade + Position + snapshots
ERC-20 Transfer        → Holder balance           → portfolio quantity
```

V4 adds one more source. It does not replace the above.

```
PoolManager Swap(poolId ∈ PairV4Graduation)
  → evaluateV4Swap (fail closed)
  → recordTrade(venue=V4)
  → Trade + Position + snapshots + pair volume
```

Holders are **not** updated from Swap deltas. The PairFi token is already in the dynamic Transfer watch set. Applying both would double-count.

## PoolManager is one global contract

Unlike V2, there is no per-pool contract to subscribe.

- Address (Robinhood 4663): `0x8366a39CC670B4001A1121B8F6A443A643e40951`
- Override: `INDEXER_V4_POOL_MANAGER`
- Not inferred on 46630
- PairFi membership is `PairV4Graduation.poolId` (bytes32)

Unknown Uniswap V4 pools are ignored. No Pair / Trade / Holder / volume is created from them.

## Log filtering

1. Load known PairFi `poolId`s from the sidecar (and refresh after static graduation logs in the same batch).
2. Query `Swap` on PoolManager with indexed `id` topic OR, in chunks (`INDEXER_V4_POOL_ID_CHUNK`, default 50).
3. If the RPC cannot apply a multi-value topic filter, fall back to a PoolManager `Swap` scan and drop non-member `poolId`s client-side.
4. If no PairFi V4 sidecars exist, skip the PoolManager query entirely.

## Event

Official v4-core `IPoolManager.Swap`:

```
event Swap(
  PoolId indexed id,
  address indexed sender,
  int128 amount0,
  int128 amount1,
  uint160 sqrtPriceX96,
  uint128 liquidity,
  int24 tick,
  uint24 fee
)
```

Topic0 = `keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)")`.

`amount0` / `amount1` are the `swap()` BalanceDelta accounted to `msg.sender`:

- negative = caller paid that currency (input, fee-inclusive)
- positive = caller received that currency (output)

The IPoolManager comment says “pool balance”; the implementation emits the caller delta. PairFi uses the implementation / fork receipts.

`fee` is pips (hundredths of a bip), not a token amount. Stored in `Trade.poolFeePips`. `Trade.fee` stays 0 for V4 so curve/V2 token-fee history is not corrupted.

## Attribution

`Swap.sender` is the unlock/swap caller (Universal Router on the official PairFi path), **not** the user.

Canonical trader: `transaction.from`.

Never attribute to PoolManager, Universal Router, Permit2, hook, or locker.

If `tx.from` cannot be fetched, or is an infrastructure wallet: **skip the trade** (schema `Trade.wallet` is required). Aggregate market data is not invented without a persisted Trade.

`getTransaction` is cached per indexer process (bounded map) so multiple Swap logs in one transaction do not each hit RPC.

`tx.to` is diagnostic only. A compatible third-party router swap on a PairFi `poolId` is indexed if `tx.from` is a safe user wallet.

## BUY / SELL

Mapped from signed deltas after currency0/1 → base/quote:

- BUY: quote delta < 0 and base delta > 0 (user pays quote, receives PairFi token)
- SELL: base delta < 0 and quote delta > 0
- any other sign pair: skip

Base is not assumed to be currency0.

## Price, volume, candles

- Execution price = `quoteAmount / baseAmount` with the same decimal-safe helper as V2 reserve price (`v4TradePriceQuote`). Not `sqrtPriceX96`.
- Quote-side amount only for USD volume. Quote decimals are respected (WETH 18, USDG 6).
- `recordTrade` already writes `PriceSnapshot` buckets, so V4 rows continue the existing candle pipeline after graduation.

## Restart / reorg

Uniqueness remains `(txHash, logIndex)`. Replay of the same range does not insert a second Trade and does not increment volume.

There is still no full reorg rewind. `IndexerState.lastBlock` only advances. V4 is no less safe than curve/V2. No extra finality delay was added.

## Venue

| Value | Meaning |
| --- | --- |
| `CURVE` | Bonding-curve Buy/Sell |
| `AMM` | Legacy Uniswap V2 pool (unchanged historical rows) |
| `V4` | PairFi PoolManager Swap |

Paused / deprecated V4 markets still index an actual on-chain PairFi Swap. Historical venue is not rewritten from current status.

`ammPool` may be null. V4 markets are selected by sidecar `poolId`.
