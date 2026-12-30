# Oracle discovery API for the isolated visual Preview

The API is a separate localhost HTTP process. A free Cloudflare Quick Tunnel provides HTTPS; Vercel calls it server-side using a branch-scoped bearer token. PostgreSQL stays on localhost. Database credentials are loaded by systemd from the existing VM-only configuration through `LoadCredential`; they are never copied to Vercel.

## Offline build / smoke (local Mac — no AWS, no DB)

Four source inputs must be present in the working tree before install:

| Path | Role |
|---|---|
| `scripts/discovery-api/queries.ts` | list/search/detail hydrate with `{windows:true}` |
| `lib/discovery/terminal-metrics-sql.ts` | `readTerminalWindows`, tag `layer1:terminal-windows` |
| `lib/discovery/terminal-metrics.ts` | window builders |
| `lib/discovery/view.ts` | emits `windows` / `freshness` |

```bash
node scripts/discovery-api/build.mjs server
# or one-shot smoke (build + syntax + metafile four-file check + tag count):
node scripts/discovery-api/smoke-artifact.mjs
grep -o 'layer1:terminal-windows' .local/discovery-api/server.mjs | wc -l   # must be ≥ 1
node --check .local/discovery-api/server.mjs
```

The generated bundle is ignored under `.local/discovery-api`. The bundle aliases Prisma's generated module to SQL tags only. It reuses the existing catalog ranking query, rolling metric SQL, market view, swap/candle serialization, pricing and change calculations, without starting Prisma's query engine or hydrating the catalog.

## systemd templates

| Unit | Host |
|---|---|
| `pairfi-discovery-api.service` | Oracle x86_64 (`linux-x64` Node, `MemoryMax=128M`) |
| `pairfi-discovery-api.aws-arm64.service` | AWS Mumbai `m7g.xlarge` ARM64 (`linux-arm64` Node, `MemoryMax=512M`) |
| `pairfi-discovery-tunnel.service` | Quick Tunnel → `127.0.0.1:4188` (either host) |

These are installation templates, not automatic installers. Do not copy the Oracle x86_64 `ExecStart` Node path onto Mumbai. Full Mumbai sequence: `docs/market-terminal/AWS-16GB-RUNBOOK.md`.

Oracle API limits (2 GB guest): 128 MiB RAM, no swap, 64 MiB Node old space, one PostgreSQL connection, read-only transactions, 3.5-second SQL timeout, 4.8-second request deadline, two running requests plus a bounded FIFO queue of four (each waits at most 1.5 s, and a client that disconnects leaves the queue; anything beyond that is 429 `temporarily_busy` with `Retry-After: 1`; the 4.8-second deadline includes the wait), 240 authenticated requests/minute, 64 KiB body limit and bounded query results. Cloudflared is separately capped at 80 MiB. Only the Discovery API / tunnel units may be stopped/restarted during Preview work. No worker or PostgreSQL restart is required.

## Read surface

- `GET /health`: non-sensitive process health.
- `GET /home`: external-only page.
- `/home` boards: `all`, `pairfi`, `trending`, `new`, `volume`, `liquidity` are ranked as named. `gainers` and `losers` are accepted but this endpoint cannot rank by price change: they run the recency-ordered `all` SQL, the response says `board: "all"` and carries `rankingError` (an existing optional field the client surfaces as a warning). An unknown board also means `all`, without `rankingError`.
- `POST /home`: **read-only federation query**. Vercel supplies bounded native ranking records; they are used as SQL parameters for this request and are never persisted. This POST avoids putting native row data into URLs and access logs. Oracle returns native IDs for Vercel to hydrate from its authoritative native source.
- `GET /search?q=...`, `/markets`, `/markets/4663/:venue/:pool`, `.../swaps`, `.../candles`, `/assets/:address`, `/status`.

All data routes require the token. Browser Origin headers are rejected; no cross-origin browser access is granted. There are no write/admin routes, arbitrary SQL endpoints, directory listings or detailed public errors. Pool addresses and IDs are validated. Unknown read paths return 404. Hidden Graph/Passport page and API routes are gated in the isolated frontend branch.

## Bounded queries and truthful data

Existing indexes select bounded candidate IDs before the shared SQL ranking. The top K of partitioned sources is contained in the union of each partition's top K; final ranking still occurs in PostgreSQL. Text prefixes use case variants of the first two characters as index ranges, followed by the original case-insensitive predicate. Only the requested page and bounded related records are hydrated. No catalog-sized Node arrays or caches are used.

One look-ahead row determines `nextOffset`; per-request exact totals are intentionally unavailable. Do not substitute estimates or zero. The UI displays “Live market catalog.” The status endpoint reports checkpoints and shard coverage without expensive table-wide counts. Metrics remain unavailable unless the existing continuous 24-hour coverage predicate is satisfied. Complete-metric rankings use the shared full SQL path; their performance must be rechecked as coverage changes.

`/home`'s separate row-level `poolCount` is exact: all indexed pools with the
same chain, oriented base/quote pair, and requested protocol (both protocols for
All). It includes older peers even on New. It is not a catalog total or ranking
denominator. Count and canonical-pool selection now share one peer scan, using
`DiscoveredMarket_pair_lookup_idx` on `(chainId, baseAssetId, quoteAssetId, venueId)`.
The 3.5-second statement timeout is unchanged. Missing peer/count results fail
the read explicitly; they never become one or zero.

The focused `20261013140000_discovery_home_pair_lookup` migration is a prerequisite
for a later authorized Discovery release. It has been tested only on disposable
local PostgreSQL; integration does not apply it to Oracle. Its concurrent index
creation must run outside a transaction, and a later operator must verify
`pg_index.indisvalid` before accepting it. No existing indexes are removed.

Local verification scripts: `scripts/validate-discovery-home-performance.ts`
uses rollback-only temporary fixtures in `pairfi_discovery_fixture`;
`scripts/measure-discovery-home-performance.ts` records 20 requests to a loopback
candidate against a restored snapshot. Set `PAIRFI_API_DB_CONFIG` to a local JSON
configuration (user and database), and use a local test token for HTTP probes.
Snapshot runs are HISTORICAL REPLAY, not deployed performance acceptance.
Run the local server and database probes with `TZ=UTC`, matching Oracle's Node
runtime; the database's timezone option alone does not control node-postgres's
parsing of timestamp-without-time-zone values.

See `docs/market-terminal/DISCOVERY_HOME_PERFORMANCE_FIX_REPORT.md` for evidence and
the remaining deployment/validation gates.

Preview guards currently allow up to 200 native ranking records, 50 returned rows and offsets through 5,000. Oversized federation/pagination requests fail explicitly; they are not silently truncated. Offset ordering is deterministic for a fixed snapshot, but active catalog/metric changes between requests can move rows, as on the source branch.

## Vercel isolation and native source

Only `codex/latest-hosted-preview` may receive these settings:

- `PAIRFI_DISCOVERY_API_URL`: current Quick Tunnel HTTPS origin.
- `PAIRFI_DISCOVERY_API_TOKEN`: sensitive server-only token, never `NEXT_PUBLIC_*`.
- Existing authoritative native `DATABASE_URL` and public 46630 configuration.

Do not copy Oracle database credentials. Native Pair/Token/Asset reads, the current-factory guard, wallet configuration and Buy/Sell remain on the existing native path. If Oracle is unavailable, the homepage preserves native rows and shows an external-feed error. If native reads fail, the native-feed error is visible.

`vercel.json` bypasses the hosted migration/seed script. Automatic Git deployment is enabled for the isolated `codex/latest-hosted-preview` branch to create Preview deployments. Never change Production or another branch's variables. Never accept an older Ready deployment as this result.

Quick Tunnel hostnames change when the tunnel restarts. API restarts are deliberately not coupled to tunnel restarts. After an actual tunnel restart, update only this branch's URL and create a fresh Preview. No paid Cloudflare account or domain is required.

## Evidence and operational checks

The 128 MiB preflight passed with approximately 58.4 MiB idle / 63.0 MiB peak RSS. Oracle-local reads in that run: homepage boards 14–217 ms, search 122–1000 ms, sampled V4/V2 details 8–103 ms. Separate HTTPS acceptance is recorded in the ignored audit directory. These are measurements, not latency guarantees.

Inspect `journalctl -u pairfi-discovery-api` and `journalctl -u pairfi-discovery-tunnel`. During validation check live PID/restart count, checkpoint lag against the public head, memory availability, swap, CPU and database connections. Stop only these new Preview services if live lag persists above 2,000, memory becomes unsafe, swap grows materially or database health degrades. Do not alter historical workers.

## Contract notes (repair of the 30 Nov 2026 audit, M1-M8)

Tests: `node --import tsx --test scripts/validate-discovery-api-contract.ts` (offline: fake request/response, fake pool, fake node-postgres handle).

- **`metricsAsOf`** is the venue's certified metrics watermark (`DiscoveryMetricCursor.through`) capped at the last closed 5-minute boundary, the same definition as `freshness.metricsAsOf`. It is never the request time. A venue with no cursor returns `null`. On a restored snapshot it is days old, by design.
- **`/markets?chainId=`**: omitted means 4663. Anything else is a 400 before any SQL: `invalid_chain_id` (not exactly one canonical positive integer) or `unsupported_chain_id` (well formed, not 4663; body lists `supportedChainIds`). Native 46630 is never served here.
- **Swaps `minUsd`** filters by USD notional (base amount x `priceUsd`) over a bounded wider scan (4 x limit, max 200), like the local read path; the response adds `minUsd` and `largeTradeUnavailableReason`. No `minUsd` leaves the response shape unchanged. `nextCursor` continues the scan.
- **Candle `interval`**: `1m`, `5m`, `1h`, `1d`; absent means `5m`; anything else is `invalid_interval` (400). `6h` is rolled up by the client from `1h`.
- **Other parameters**: malformed `limit` (not a positive integer), `cursor`, `venue`, `base`/`quote` (not a 20-byte address) and `/home` parameters or body are 400s (`invalid_limit`, `invalid_cursor`, `invalid_venue`, `invalid_address`, `invalid_request`). A `limit` above the endpoint maximum is still clamped. `venue=all` and empty `venue`/`base`/`quote`/`cursor` mean no filter.
- **`/status`**: `history.targetEnd` and `v4CoveragePercent` are `null` (with `v4CoverageStatus`/`v2CoverageStatus` = `unavailable|partial|complete`) when the checkpoints needed to compute them are absent. `v4Complete`/`v2Complete` stay `false` unless proven.
- **`priceProvenance`** (additive, per market): `basis`, `usdBasis`, `observedAt`, `lastSwapNotionalUsd`, `reliability` (`unavailable` | `unverified` | `unreliable`) and `reasons`. `unreliable` means the price comes from a dust-sized (< $1) last swap that jumped >= 10x from the previous swap. Raw `priceQuote`/`priceUsd`/`liquidityUsd` are never altered; the API never grades a price better than `unverified`.

