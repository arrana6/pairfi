# WS3 Market Terminal — missing API contracts

Workstream 3 consumes existing Discovery read APIs. It does not change Workstream 2 route handlers.

Where a Market Terminal surface needs a field the current APIs do not send, the UI withholds the figure. This file is the contract Workstream 2 (or a later read-path change) would need to add. No mock payloads are used in the product UI.

## Existing APIs WS3 uses

| Surface | Request | Notes |
| --- | --- | --- |
| Token search | `GET /api/search?q=&scope=terminal` | Name, symbol, CA, pool id. Discovery-only on `/` and `/discovery*`. |
| Discovery search | `GET /api/discovery/search?q=` | Same index; used by merge. |
| Token detail | `GET /api/discovery/assets/:address` | Asset identity + related `markets[]`. |
| Pool list | `GET /api/discovery/markets?...` | Screener rows include `windows` and `freshness` when the local/hosted read path attaches them. |
| Pool detail | `GET /api/discovery/markets/:chainId/:venueId/:poolId` | Market, retained swaps, related markets. |
| Candles | `GET /api/discovery/markets/:chainId/:venueId/:poolId/candles?interval=&limit=` | Pool OHLCV. Intervals: `5m`, `1h`, plus stored extras. |
| Swaps | `GET /api/discovery/markets/:chainId/:venueId/:poolId/swaps?cursor=&limit=&minUsd=` | Retained swap tape. |
| Status | `GET /api/discovery/status` | Counts, checkpoints, history. |

## Missing or incomplete contracts

### 1. Window metrics on the asset payload

**UI surfaces:** `/discovery/assets/[address]` token detail (5m / 1h change, 5m / 1h volume, 1h buys/sells/txns).

**Current behavior:** `lib/discovery/view.ts` documents that `windows` and `freshness` are present on the markets list, search, and market detail, and **absent from asset payloads**. `getDiscoveryAsset` maps markets without attaching window extras.

**Needed request**

```
GET /api/discovery/assets/:address
```

**Needed response addition** (each `markets[]` row, same shape as list/detail):

```ts
windows?: {
  m5: DiscoveryWindowMetrics;
  h1: DiscoveryWindowMetrics;
};
freshness?: {
  lastSwapAt: string | null;
  metricsAsOf: string | null;
};
change24hPct?: string | null;
```

`DiscoveryWindowMetrics` is defined in `lib/discovery/terminal-metrics.ts` (`coverage`, `volumeUsd`, `trades`, `buys`, `sells`, `priceChangePct`, reasons). Missing coverage must stay `incomplete` / `unavailable`. Null is not zero.

Until this exists, token detail shows 24h fields that the asset payload already sends (`liquidityUsd`, `volume24hUsd`, `trades24h`, `metricsCoverage`) and tells the visitor to open a pool for 5m/1h windows.

### 2. Token-level candles

**UI surfaces:** token detail chart.

**Current behavior:** candles exist only per pool:

```
GET /api/discovery/markets/:chainId/:venueId/:poolId/candles?interval=5m|1h&limit=
```

There is no token-level OHLCV series. WS3 charts **one selected pool** (`?pool=<marketKey>`) using that pool API. It does not blend pools into a synthetic token chart.

**Needed request (only if a true token chart is required)**

```
GET /api/discovery/assets/:address/candles?interval=5m|1h&limit=&quote=USD|quote
```

**Needed response**

```ts
{
  address: string;
  interval: "5m" | "1h";
  basis: "single-pool" | "volume-weighted";
  poolKeys: string[];
  completeness?: "canonical" | "incomplete" | "unverified" | "expired" | null;
  freshness?: "fresh" | "stale" | "unknown" | "unavailable" | null;
  candles: Array<{
    t: string;
    o: string; h: string; l: string; c: string;
    oUsd: string | null; hUsd: string | null; lUsd: string | null; cUsd: string | null;
    volumeBase: string; volumeQuote: string; v: string; n: number;
  }>;
}
```

A volume-weighted series must document the pool set and withhold bars when coverage is incomplete. Do not invent USD when `cUsd` is null.

### 3. Token-level trade tape

**UI surfaces:** token detail transactions.

**Current behavior:** swaps are per pool (`.../swaps`). Token detail shows the selected pool's retained swaps from that pool API and states that token-level trades are not indexed. It does not blend pools into a synthetic token tape.

**Needed request**

```
GET /api/discovery/assets/:address/swaps?cursor=&limit=&minUsd=
```

**Needed response**

```ts
{
  address: string;
  swaps: Array<{
    id: string;
    marketKey: string;
    venueId: string;
    poolId: string;
    txHash: string;
    timestamp: string;
    side: string;
    baseAmount: string;
    quoteAmount: string;
    priceQuote: string;
    priceUsd: string | null;
    trader: string | null;
  }>;
  nextCursor: string | null;
}
```

Empty means no retained swaps in the index, not that the token never traded.

### 4. Token holders and unique traders

**UI surfaces:** token detail.

**Current behavior:** Discovery asset and market APIs do not return holder counts, holder lists, or unique trader counts. Native `/api/pairs/:pairId/holders` is a different chain surface and is not used on the 4663 terminal.

**Needed request**

```
GET /api/discovery/assets/:address/holders?limit=&cursor=
GET /api/discovery/markets/:chainId/:venueId/:poolId/traders?window=1h|24h
```

**Needed response (holders)**

```ts
{
  address: string;
  holderCount: number | null;
  holderCountReason?: string;
  holders: Array<{ address: string; balance: string; sharePct: string | null }>;
  nextCursor: string | null;
  asOf: string | null;
}
```

**Needed response (traders)**

```ts
{
  marketKey: string;
  window: "1h" | "24h";
  uniqueTraders: number | null;
  coverage: "complete" | "incomplete" | "unavailable";
  reason?: string;
}
```

Do not estimate holders from liquidity or swap counts.

### 5. `change24hPct` on asset market rows

**UI surfaces:** token detail 24h change column.

**Current behavior:** local market **detail** computes `change24hPct`. The asset mapper uses `marketView` without that extra, so asset rows typically omit `change24hPct`.

**Needed:** include `change24hPct: string | null` on each asset `markets[]` row, using the same 24h anchor rules as market detail. Null stays unavailable.

### 6. Hosted asset payload parity

**UI surfaces:** token detail on hosted Discovery.

**Needed:** hosted `GET /assets/:address` (consumed via `readDiscovery`) must return the same market metric fields as local `getDiscoveryAsset`: `liquidityUsd`, `volume24hUsd`, `trades24h`, `metricsCoverage`, `venueId`, `venueName`, `classification`, and eventually `windows` / `freshness` / `change24hPct`. WS3 does not change the hosted client.

## Shared-file and Workstream 4 dependencies

WS3 does not edit `package.json` or `components/global-search.tsx` so those files stay available to Workstream 2 and Workstream 4.

| Need | Why WS3 did not implement it here | Current independent path |
| --- | --- | --- |
| Header search: Enter on a contract address opens `/discovery/assets/:address` | Requires a `GlobalSearch` edit | Screener search on `/discovery` opens token detail for a 20-byte contract. Header `GlobalSearch` stays unchanged. |
| Header search rows: liquidity / 24h volume labels | Same shared component | Pool screener and token detail already show those fields from Discovery APIs. |
| `package.json` scripts `validate:ws3-market-terminal` | Shared manifest | Run `node --import tsx scripts/validate-ws3-market-terminal.ts` and `node --import tsx scripts/validate-ws3-market-terminal-ui.tsx`. |

Header search already calls `GET /api/search?scope=terminal` on `/discovery*`. Missing empty-copy helpers on the 8534fab `GlobalSearch` file are a pre-existing shared-search gap, not a WS3 mock.

## Out of scope for these contracts

- Trading, quotes, or order execution
- Invented FDV, holder, or blended token charts
- Workstream 2 handler edits in this workstream
