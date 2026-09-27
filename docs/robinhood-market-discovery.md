# Robinhood Market Discovery Layer (Phase 1)

Read-only discovery of on-chain markets on Robinhood Chain **4663**. PairFi is not treated as the only venue. This subsystem does not send transactions, request a wallet signer, or enable Buy/Sell routing.

## Current architecture reused

- Prisma / Postgres (additive tables only; existing `Token` / `Pair` / `Trade` untouched)
- `lib/chart/config.ts` candle intervals (`1m` … `1w`)
- Uniswap V4 PoolKey / PoolId helpers in `lib/trading/v4/pool-key.ts`
- V4 swap delta mapping in `lib/indexer/v4-swap.ts` (`mapSwapDeltas`)
- Canonical 4663 Uniswap addresses in `lib/chain/uniswap.ts` plus Uniswap deployment docs
- Existing public layout, badges, and API `json()` serialization

The 46630 PairFi protocol indexer (`pnpm indexer`) is **not** this process. Do not restart or retarget it.

## New components

| Path | Role |
| --- | --- |
| `lib/discovery/*` | Venue registry, metadata sanitization, pricing, OHLCV, engine, APIs |
| `indexer/discovery/index.ts` | Read-only 4663 poller + optional WS transport |
| `app/api/discovery/*` | Markets, asset, search, graph, passport, status |
| `app/(public)/discovery` | Internal preview UI |
| `scripts/validate-market-discovery.ts` | Deterministic unit tests |
| `scripts/verify-discovery-venues.ts` | Live bytecode / `poolManager()` checks |

## Venues

### Uniswap V4 — READY

| Field | Value |
| --- | --- |
| Factory / manager | `0x8366a39CC670B4001A1121B8F6A443A643e40951` (PoolManager singleton) |
| StateView | `0xF3334192D15450CdD385c8B70e03f9A6bD9E673b` |
| Quoter | `0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94` |
| PositionManager | `0x58daec3116aae6D93017bAAea7749052E8a04fA7` |
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` |
| Universal Router | `0x8876789976dEcBfCbBbe364623C63652db8C0904` |
| WETH | `0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73` |
| USDG | `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` |
| Pool creation | `Initialize` on PoolManager |
| Swap | `Swap` on PoolManager (identity is `PoolId`, not a pair address) |
| Liquidity | `ModifyLiquidity` + `Swap.liquidity`; StateView `getLiquidity` / `getSlot0` |
| Quote/base | Canonical USDG then WETH/native; else Uniswap currency0/currency1 sort |
| Pricing | Post-swap `sqrtPriceX96`; fallback swap amount ratio. USD only via USDG peg or WETH/USDG |

Sources: [Uniswap v4 deployments](https://developers.uniswap.org/docs/protocols/v4/deployments), [Uniswap/contracts deployments/4663.md](https://github.com/Uniswap/contracts/blob/main/deployments/4663.md), existing PairFi fork constants.

### Uniswap V2 — READY for full catalog

| Field | Value |
| --- | --- |
| Factory | `0x8bcEaA40B9AcdfAedF85AdF4FF01F5Ad6517937f` |
| Pool creation | `PairCreated` |
| Swap | `Swap` on the pair contract |
| Liquidity | `Sync` reserves |
| Classification | `OTHER_SUPPORTED_DEX` |

V1 catalog scans every historical `PairCreated` from the proven factory start (block 8928) to a frozen safe-head cap. `PairCreated` is enough to persist the market. Swap history is **not** required before the pair is searchable.

### Uniswap V3 — documented, not enabled

Factory `0x1f7d7550B1b028f7571E69A784071F0205FD2EfA` (Uniswap 4663 deployments). Per-pool adapters are deferred.

### PairFi native — not on 4663

No PairFi factory is deployed on 4663. Classification `PAIRFI_NATIVE` exists for tests and a future adapter. 46630 stays on the existing protocol indexer.

## Market identity

`marketKey = {chainId}:{venueId}:{poolId}`

`ABC/WETH` on Uniswap V4 and `ABC/WETH` on Uniswap V2 are two markets. Pair Graph consumes those independent rows.

## Data model

Additive Prisma models: `DiscoveredAsset`, `MarketVenue`, `DiscoveredMarket`, `DiscoveredSwap`, `LiquiditySnapshot`, `DiscoveredCandle`, `DiscoveryIndexerState`.

Unique keys support idempotent replay (`txHash+logIndex`, `chainId+venueId+poolId`).

A token with no market can exist as `DiscoveredAsset`. This phase does **not** scan every `CREATE` on the chain. Priority is tradeable pool discovery. Future token discovery can subscribe to `TokenFactory` / `CREATE` traces and insert assets with `NO ACTIVE MARKET` until an `Initialize` / `PairCreated` arrives.

## Price rules

- Native pair price (`priceQuote`) is always quote per 1 base from pool math or swaps.
- USD display (`priceUsd`) is set only when the quote is canonical USDG (1:1 peg, documented) or WETH/native ETH with an indexed WETH/USDG (or ETH/USDG) market.
- Unknown quotes never become USD.

## OHLCV

Candles are aggregated from indexed swaps for `1m 5m 15m 1h 4h 1d 1w`. Empty buckets are omitted. Buy/sell counts are stored only when swap direction maps cleanly.

## V1 public product

Public V1 is the existing PairFi launch product plus a Robinhood market explorer on the home page. Pair Graph and Pair Passport stay in the codebase and behind direct routes; they are not part of the public navigation.

Default home ranking is PairFi-first, then other 4663 venues. That is product order, not invented volume or activity.

### Trending formula

Never displayed. Missing inputs are 0.

```
score = (volume24hUsd ?? 0) + (trades24h ?? 0) * 25 + recencyBoost
recencyBoost = last trade < 1h → 100; < 24h → 10; else 0
```

Inactive PairFi markets are not boosted on Trending / Top Volume / Liquidity.

## Historical backfill

Proven start blocks (Uniswap/contracts `deployments/4663.md` + Blockscout):

| Venue | Address | Start block | Deploy tx |
| --- | --- | --- | --- |
| Uniswap V4 PoolManager | `0x8366a39CC670B4001A1121B8F6A443A643e40951` | 9070 | `0x4fb28d4935866f462582c6c931c6f2705e55f5be5eb178c7d8d9329a95c44c41` |
| Uniswap V2 Factory | `0x8bcEaA40B9AcdfAedF85AdF4FF01F5Ad6517937f` | 8928 | `0x2fc08b6c72d5f2120cec9f3be8ed0b45c210d51adbc87f33b2135886681edaf7` |

```
pnpm discovery:indexer   # live tail, existing Railway worker (do not replace)
pnpm discovery:backfill  # catalog-only history, checkpoints `uniswap-v4-history` / `uniswap-v2-history`
```

Do **not** scan 67M+ blocks in 200-block windows (~679k RPC calls). Catalog backfill uses adaptive `eth_getLogs` windows (start 500k, min 1k, max 2M). Windows shrink on provider `exceeds limit of 10000` **and** on timeout / HTTP failures, then grow when ranges are sparse. The target end block is frozen at first run (`catalog-target` = head − confirmations) so restarts never chase tip or restart from the deployment block.

Phases:

1. **Catalog** — V4 `Initialize` + V2 `PairCreated` only. A pool with zero swaps is still a market.
2. **Enrich** — current StateView / `getReserves` price and liquidity. Missing recent trades stay zero, not hidden.
3. **Recent swaps** — default ~7 days (`DISCOVERY_RECENT_BLOCKS`, ~3.93M blocks). V4 via PoolManager; V2 only for already-active or newly created pairs. Genesis swap ingestion is not automatic.
4. **Detail reads** — market, candle and swap APIs render existing indexed data only. Opening a market does not start RPC ingestion or persist swaps/candles. Missing history remains empty until an explicitly started ingestion worker supplies it. No fabricated candles.

Live checkpoints stay `uniswap-v4` / `uniswap-v2`. History never overwrites them. Writes are idempotent (`marketKey`, `txHash+logIndex`).

One contract address = one `DiscoveredAsset`. That asset may have many markets (V4 ETH, V4 USDG, V2 WETH, …).

## Live discovery

```
ROBINHOOD_MAINNET_RPC_URL=https://…   # required for production-quality ingestion
ROBINHOOD_MAINNET_WS_URL=wss://…      # optional; HTTP polling always works
DISCOVERY_LOOKBACK_BLOCKS=5000        # default bounded window
DISCOVERY_START_BLOCK=                # optional absolute start
DISCOVERY_END_BLOCK=                  # optional inclusive cap so a bounded run does not chase head
DISCOVERY_BATCH_SIZE=200              # live near-head batch
DISCOVERY_CONFIRMATIONS=8
DISCOVERY_POLL_MS=4000
DISCOVERY_HISTORY_RANGE=500000        # catalog adaptive start window
DISCOVERY_RECENT_BLOCKS=3927000       # ~7d recent swap window
DISCOVERY_SKIP_ENRICH=0
DISCOVERY_SKIP_RECENT=0
```

Never put these secrets in `NEXT_PUBLIC_*`.

```
pnpm discovery:indexer
```

Restart-safe: resumes from `DiscoveryIndexerState.safeBlock` (last ingested minus confirmations). Duplicate logs upsert.

## APIs (additive)

| Route | Purpose |
| --- | --- |
| `GET /api/discovery/markets` | Filters: `venue`, `base`, `quote`, `q`, `new`, `limit`, `cursor` |
| `GET /api/discovery/markets/:chainId/:venueId/:poolId` | Market details + recent swaps |
| `GET /api/discovery/markets/:chainId/:venueId/:poolId/candles?interval=` | OHLCV |
| `GET /api/discovery/assets/:address` | Asset + all discovered markets |
| `GET /api/discovery/search?q=` | Name, symbol, token CA, pool id/address |
| `GET /api/discovery/graph/:address` | Pair Graph backend contract |
| `GET /api/discovery/passport/:address` | Pair Passport facts for an asset (no risk scores) |
| `GET /api/discovery/markets/:chainId/:venueId/:poolId/passport` | Market-centric Pair Passport |
| `GET /api/discovery/status` | Indexer checkpoints + venue registry |
| `GET /api/home/markets` | Homepage PairFi-first feed: `board`, `venue`, `offset`, `limit` |
| `GET /api/discovery/markets/:chainId/:venueId/:poolId/swaps` | Paginated recent swaps |

Existing `/api/markets` is unchanged.

## Public V1 UI

The homepage (`/`) is the Robinhood market explorer. Immediately below the unchanged PairFi hero: **Live Robinhood Markets**. Pair Graph and Pair Passport stay out of public navigation. Market detail `/discovery/markets/:chainId/:venueId/:poolId` shows chart, token/contract info, related markets, and recent swaps — not the Pair Passport presentation.

## Internal UI

`/discovery` — internal preview table (Pair, Venue badge, Price, Liquidity, Volume, Trades, Age). Not linked from main nav.

Pair Graph (`/discovery/assets/:address/graph`) and Pair Passport (`/discovery/markets/:chainId/:venueId/:poolId/passport`) remain as internal/direct routes. Backend contracts are unchanged.

Holder count, top holder concentration, and creator holdings are **not** shown unless an authoritative indexer value exists. Discovery does not currently provide those fields for Uniswap markets; they are listed as future Passport enrichment.

## Backfill / production infrastructure

| Item | Requirement |
| --- | --- |
| Archive / high-capacity RPC | Helpful, not required if windows stay under the 10k-log provider cap |
| WebSocket | Optional. HTTP polling is the live path. |
| Public `rpc.mainnet.chain.robinhood.com` | Usable for catalog `Initialize` / `PairCreated` with adaptive ranges. Do not hammer it with 200-block swap scans. |
| Catalog V4 | `Initialize` on PoolManager from block 9070 to frozen cap |
| Catalog V2 | `PairCreated` on factory from block 8928 to frozen cap. Compare count to `allPairsLength` after the scan. |
| Swap history | Explicit recent-window ingestion + live tail. Detail page reads never ingest or persist. Not genesis-for-every-pool. |

Live Railway service remains `pnpm discovery:indexer`. Historical catalog is `pnpm discovery:backfill` as a separate one-off process against the same preview Neon. Do not add a paid Railway service without approval.

## Security

External `name`/`symbol` are truncated, control/HTML stripped, and never executed. One reverting ERC-20 cannot stop the batch. Decimals outside 0–36 are rejected.

## How to add raw new-token discovery later

1. Optional adapter on `TokenFactory.TokenCreated` (PairFi-only) and/or `eth_getLogs` for ERC-20 `Transfer` from zero after `CREATE`.
2. Insert `DiscoveredAsset` with `NO ACTIVE MARKET`.
3. Do not invent OHLCV/price until a market exists.

## Safety

- No 4663 transactions
- No Solidity / fee / graduation / admin changes
- No Preview Neon usage in this milestone (local `DATABASE_URL` only)
- Do not merge until live-discovery accuracy is reviewed

## Homepage pagination and ranking

The homepage ranks and paginates in PostgreSQL before hydrating the selected page. Default All keeps PairFi-native markets first; every ordering has a source/ID tie-breaker. New uses a seven-day creation window. Top Volume aggregates indexed swaps across the selected discovery catalog, valuing canonical USDG quotes only; unavailable USD volume remains null. Trending retains the formula above, with missing inputs contributing zero. Counts, page membership and hydration use one repeatable-read snapshot per response. Offset pagination is deterministic for unchanged data; live changes between requests can move rows.

Native and external feed failures are reported separately from valid empty results. No schema migration is required for this change.

Run `pnpm validate:launch-round1` for local PostgreSQL regression tests. It requires `initdb`, `pg_ctl`, and `createdb` on PATH, creates disposable loopback-only clusters under `.local/`, clears inherited database settings, and stops only its own cluster. It never reads `.env` or contacts hosted services. `pnpm build` still invokes hosted migrations; use isolated static validation instead when hosted access is prohibited.
