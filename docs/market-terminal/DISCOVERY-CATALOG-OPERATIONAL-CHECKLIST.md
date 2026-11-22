# Discovery catalogue operational checklist

**Status:** Read from the current tree. **Ingest was not run.** This file does not replace [OPS-GATED.md](./OPS-GATED.md) and does not approve any gate in it.

The populated 4663 catalogue is blocked by the ingest gate, not by BFF routing. `indexer/discovery/index.ts` writes markets only when an operator starts it. One-shot mode is `DISCOVERY_ONCE=1` or `DISCOVERY_ONCE=true`, and it is ignored when `RAILWAY_ENVIRONMENT` or `RAILWAY_PROJECT_ID` is set. [OPS-GATED.md](./OPS-GATED.md) still requires a fresh operator sentence that contains the literal phrase `APPROVED ONE-SHOT`, plus a rotated RPC in the process environment, before `DISCOVERY_ONCE` may run on the AWS writer. That sentence is not present in this change, and the indexer was not started.

## 4663 sources the app can call

Chain id is `4663` (`ROBINHOOD_CHAIN_ID` in `lib/chain/config.ts`). Discovery reads do not open native 46630 markets.

Same-origin Next routes under `app/api/discovery/`:

| Route | Upstream |
|---|---|
| `GET /api/discovery/markets` | `listDiscoveryMarkets` |
| `GET /api/discovery/markets/{chainId}/{venueId}/{poolId}` | `getDiscoveryMarket` |
| `GET .../swaps` and `GET .../candles` | `getDiscoverySwaps` / `getDiscoveryCandles` |
| `GET /api/discovery/assets/{address}` | `getDiscoveryAsset` |
| `GET /api/discovery/search` | `searchDiscoveryApi` |
| `GET /api/discovery/status` | `discoveryStatus` |
| `GET /api/discovery/graph/{address}`, `GET /api/discovery/passport/{address}`, `GET .../passport` | `capabilityResponse()` only. Always HTTP 503 `CAPABILITY_UNAVAILABLE`. They are not catalogue reads. |

`lib/discovery/queries.ts` calls the remote API when `VERCEL=1` or `PAIRFI_DISCOVERY_API_URL` is set (`hostedDiscovery`). Otherwise it uses `lib/discovery/queries-local.ts` and the Discovery Prisma client. Hosted reads go through `oracleRead` in `lib/discovery/remote.ts`:

- Bearer `PAIRFI_DISCOVERY_API_TOKEN`.
- Base URL is `http://127.0.0.1:4188/` only when `PAIRFI_NATIVE_ORACLE=1`, `PAIRFI_NATIVE_DISCOVERY_LOOPBACK=1`, and `PAIRFI_NATIVE_API_URL` is unset. Every other configured call uses `PAIRFI_DISCOVERY_API_URL`, and that origin must be HTTPS unless the loopback exception applies.
- Paths actually requested: `markets`, `markets/{chain}/{venue}/{pool}`, `.../swaps`, `.../candles`, `assets/{address}`, `search`, `status`.

The standalone process in `scripts/discovery-api/server.ts` listens on `127.0.0.1` port `PORT` or `4188`. Unauthenticated `GET /health` returns process health. Authenticated reads are `GET/POST /home`, `GET /search`, `GET /status`, `GET /markets`, `GET /assets/0x{40}`, and `GET /markets/4663/uniswap-v2|uniswap-v4/{40-or-64-hex}[/swaps|/candles]`. Queries in `scripts/discovery-api/queries.ts` hardcode chain `4663`. A Uniswap v3 pool path does not match that route regex, so the standalone API returns 404 for it. `pairfi-native` is `enabled: false` in `venueSpecs()` and is not a 4663 source.

Live ingest venues in `indexer/discovery/index.ts` are only `uniswap-v4` and `uniswap-v2`. `V3_DISCOVERY_REGISTRATION.enabledInPoller` is `false` until a proven factory start block exists. The indexer refuses any chain other than 4663.

## Where markets are stored

Catalogue rows live in PostgreSQL database name **`pairfi_discovery`**, not in the Next process.

- Local and indexer client: `DISCOVERY_DATABASE_URL` via `discoveryDatabaseUrl()` in `lib/discovery/db.ts`. The URL path must be `/pairfi_discovery`. The client sets `application_name=pairfi_discovery`.
- `VERCEL=1` throws before Prisma or a socket: hosted Preview cannot open `DISCOVERY_DATABASE_URL`.
- The Discovery API process does not use that env var. `scripts/discovery-api/db.ts` reads `PAIRFI_API_DB_CONFIG` (default `/root/.config/pairfi/postgres.json`) and connects to `127.0.0.1:5432` with the file's `user`, `password`, and `database`, `max: 1`, read-only transactions.
- Tables written by the live window in `lib/discovery/live-storage.ts` and read by `queries-local.ts`: `DiscoveredMarket`, `DiscoveredSwap`, `DiscoveredCandle`, `DiscoveryMetricBucket`, `DiscoveryMetricCursor`, `DiscoveryIndexerState`. Asset rows are `DiscoveredAsset`.

## Count 0 versus 503

HTTP 200 with an empty list is a completed read. HTTP 503 is a failed read. Do not treat them as the same catalogue state.

**200 and count 0, or an empty `markets` array, after a successful read**

- `GET /api/discovery/markets` when `listDiscoveryMarkets` returns no rows. `count` is the page length (`queries-local.ts`).
- Invalid hex `q`: `{ markets: [], count: 0, queryStatus: "invalid_address" }` from both the dispatcher and the local query. Still 200.
- Hosted `board=volume|trending|gainers|losers`: `emptyTerminalPage` with `count: 0` and `ranking: "unavailable"` (`TERMINAL_RANKING_HOSTED_REASON`). No `oracleRead`. This is an unlabeled board, not proof the catalogue is empty.
- Hosted liquidity, volume, activity, or age filters: same shape with `TERMINAL_FILTER_HOSTED_REASON`. No `oracleRead`.
- `GET /api/discovery/search` with `q` missing or blank: `{ markets: [], assets: [] }`.
- `GET /api/discovery/search` when `searchDiscoveryApi` resolves with no hits, a query shorter than 2 characters that is not an address or PoolId, or `queryStatus: "invalid_address"`.
- Standalone `GET /markets` on an empty `DiscoveredMarket` table: `count` is the page length, which is 0, HTTP 200 (`scripts/discovery-api/server.ts` sends 200 unless the value is `null`).
- Local `discoveryStatus()` on empty tables: numeric `markets`, `assets`, and `swaps` of `0`, HTTP 200.

**Not count 0**

- Standalone `status()` sets `markets`, `assets`, and `swaps` to `null` and `countsUnavailable: true`. It does not scan the catalogue. A hosted status 200 with null counts is not an empty catalogue and not a 503.
- Unknown market or asset on the standalone API is HTTP 404 `{ error: "not_found" }`. Next detail and asset routes return 404 when the read returns null.
- Bad query params on the markets route (sort, board, bounds, offset) are HTTP 400 and do not call the reader.
- Graph and passport routes are always HTTP 503 `CAPABILITY_UNAVAILABLE`, even when the catalogue has rows.

**503 (failed transport, database, or disabled capability)**

- `GET /api/discovery/markets`, status, market detail, swaps, candles, and assets: the `catch` returns `error(..., 503)`. `oracleRead` throws `DiscoveryReadError` on a non-OK response, throws when the URL or token is missing, and throws on fetch failure. Those are 503, not `count: 0`.
- `GET /api/discovery/search`: a thrown read is HTTP 503. It used to return HTTP 200 `{ markets: [], assets: [], error }`, which made a transport failure look like an empty catalogue. A resolved empty search stays 200.
- Standalone API `catch`: HTTP 503 `{ error: "discovery_read_unavailable" }` for a failed SQL read. Zod or JSON parse errors are 400. Deadline expiry is 504. This 503 is not used for zero rows.
- Opening `DISCOVERY_DATABASE_URL` on `VERCEL=1` throws. A route that reached the local client would surface that as 503. The hosted branch is supposed to call `oracleRead` instead.

## Command that would populate the catalogue

Not run in this change.

```bash
DISCOVERY_ONCE=1 pnpm discovery:indexer
```

`package.json` maps `discovery:indexer` to `tsx indexer/discovery/index.ts`. With `DISCOVERY_ONCE` set, and with Railway env vars unset, the process runs one catch-up pass for `uniswap-v4` and `uniswap-v2`, then disconnects and exits. It does not continue into the poll loop. The process calls `discoveryDatabaseUrl()` before any ingest and writes only `pairfi_discovery`. It sends no chain transactions. There is no Discovery indexer systemd unit in this repo. `pnpm discovery:backfill` is a different entrypoint and was not run either.

## Credentials, host, and schedule still required

Still required from the operator. None of these values were read or printed.

- Fresh approval sentence containing `APPROVED ONE-SHOT`, and a rotated `ROBINHOOD_MAINNET_RPC_URL` in the process environment (`robinhoodMainnetRpcUrl()` also accepts `PAIRFI_LIVE_RPC_URL`, then falls back to the public RPC). The RPC must report chain 4663. Optional fallback and backfill URLs stay unset unless the operator sets them.
- `DISCOVERY_DATABASE_URL` whose database name is `pairfi_discovery`, on the writer host, loaded outside git. Not on Vercel.
- Discovery API host config `PAIRFI_API_DB_CONFIG` (default `/root/.config/pairfi/postgres.json`) with the database user, password, and database name. The pool host in code is `127.0.0.1:5432`.
- API bearer file `PAIRFI_API_TOKEN_FILE` (default `/etc/pairfi-discovery-api/token`), at least 32 characters. Vercel receives only `PAIRFI_DISCOVERY_API_URL` and `PAIRFI_DISCOVERY_API_TOKEN` after the Vercel URL/token gate. Quick Tunnel changes that URL.
- Writer host. [PAIRFI-DEPLOYMENT-CHECKLIST.md](./PAIRFI-DEPLOYMENT-CHECKLIST.md) says the indexer is not on Oracle. [OPS-GATED.md](./OPS-GATED.md) says the Mumbai API can already return 200 with `markets: []` until this ingest runs. Installing or restarting services is still a separate AWS disk / PG / API gate.
- Schedule. No cron is defined. Inside a long-lived process, `discoveryPollMs()` defaults to 4000 ms (`DISCOVERY_POLL_MS`, minimum 500). The deployment checklist says the long-lived indexer is a later approval. `DISCOVERY_ONCE` exits after one pass and is not that schedule.

## Three-database separation enforced in code

| Database | Client | Enforcement |
|---|---|---|
| `pairfi_discovery` | `@/lib/discovery/db` | `REQUIRED_DATABASE`. Refuses a URL equal to `DATABASE_URL`, `AGENTS_DATABASE_URL`, or `PAIRFI_NATIVE_DATABASE_URL`. Refuses any other database name. `VERCEL=1` throws before Prisma. |
| `pairfi_native_46630` | `@/lib/db` via `nativeDatabaseUrl()` in `lib/native-database.ts` | Refuses a URL equal to `DISCOVERY_DATABASE_URL` and refuses pathname `/pairfi_discovery`. When `PAIRFI_NATIVE_ORACLE=1`, requires `PAIRFI_NATIVE_DATABASE_URL` with pathname `/pairfi_native_46630`. `lib/db.ts` throws on `VERCEL=1` and when `PAIRFI_NATIVE_API_URL` is set. |
| `pairfi_agents` | `@/lib/agents/db` | Canonical name `pairfi_agents`. Also allowlists `pairfi_agents_preview`, `pairfi_agents_runtime_test`, and `pairfi_terminal_agents_preview`. Refuses database names `pairfi_native_46630` and `pairfi_discovery`. `VERCEL=1` throws before Prisma. |

Discovery 4663 rows stay in `pairfi_discovery`. Native 46630 markets stay on the native client and are not inserted by the Discovery live venues. Agents storage is a third URL. Vercel is limited to authenticated HTTPS (`PAIRFI_DISCOVERY_API_URL` and bearer). It must not receive `DISCOVERY_DATABASE_URL` or `AGENTS_DATABASE_URL`.
