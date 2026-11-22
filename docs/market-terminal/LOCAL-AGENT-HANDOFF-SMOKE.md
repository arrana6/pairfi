# Local agent handoff smoke

Offline proof of Terminal → Agents → `/discovery/markets/...`. This note does not start Postgres, AWS, Oracle, the indexer, a V3 poller, ONE-SHOT, Vercel, or trading.

## Offline (no database)

From `pairfi-watch`:

```bash
pnpm validate:local-agent-handoff
pnpm validate:pool-watcher-evidence
pnpm validate:new-launch-filter
pnpm validate:agentic-terminal-smoke
```

`validate:local-agent-handoff` uses a fake `4663:uniswap-v3` market, `MemoryStrategyStore`, and a mock observation provider. It does not open `pairfi_discovery`, `pairfi_agents`, or `pairfi_native_46630`.

## Live browser (blocked until env is present)

Do not invent rows. Run Now stays off until both URLs are set in the process environment and pass the name checks:

- `AGENTS_DATABASE_URL` host is `127.0.0.1` or `localhost`, and the database name is `pairfi_agents` (or `pairfi_agents_preview`, `pairfi_agents_runtime_test`, `pairfi_terminal_agents_preview`). `AGENTS_DATABASE_ALLOW_REMOTE` stays unset.
- `DISCOVERY_DATABASE_URL` database name is `pairfi_discovery`, and the URL is not the same as `DATABASE_URL`, `PAIRFI_NATIVE_DATABASE_URL`, or `AGENTS_DATABASE_URL`.
- `PAIRFI_DISCOVERY_API_URL` is unset, so boards read the local Discovery database instead of the oracle.
- `VERCEL` is unset.

Run Now does not open Discovery Prisma. Agent observation reads discovery markets from the Discovery HTTP API or an injected port. With `PAIRFI_DISCOVERY_API_URL` unset, that catalog stays unavailable, so a discovery-backed Run Now still has no discovery rows. Agents must not open `pairfi_discovery`.

When that gate is met:

```bash
pnpm dev:next
```

1. Open `http://127.0.0.1:4174/discovery?board=new&new=1`.
2. Open one chain `4663` market. The path is `/discovery/markets/4663/{venue}/{pool}`.
3. Create Pool Watcher and New Launch Filter. Each create URL includes `marketKey=4663:{venue}:{pool}` plus asset, quote, and pair.
4. Run Now only against the allowlisted localhost agents database.
5. Open the result and the notification. Both must land on that same `/discovery/markets/4663/{venue}/{pool}` path.

## Refused

No AWS, Oracle, live indexer, V3 poller, ONE-SHOT, Vercel deploy, or trading unlock. The three database names stay separate.

## Local disposable Postgres

Dry-run by default. This section does not start Postgres, and `pnpm local:disposable-db` does not connect. Creating the databases needs a later yes plus `PAIRFI_LOCAL_DISPOSABLE_APPLY=1`.

Target, when that apply is approved, is an already-running Postgres on `127.0.0.1` port `5432` only. The script refuses port `55440`, any host other than `127.0.0.1` or `localhost`, `pairfi_native_46630`, Oracle, AWS, SSH, and the indexer. It does not read `.env`. It does not call `scripts/native/provision.py`.

Do not run `pnpm db:migrate` or `prisma migrate deploy` against the canonical schema. That history creates native, discovery, transfer, and agents tables in one database. See `docs/prisma-migrations.md`.

Schema-only SQL comes from `prisma migrate diff --from-empty --to-schema` on two derived files under gitignored `.local/disposable/`, the same idea as `scripts/native/schema.mjs`.

- Discovery slice: `DiscoveredAsset`, `MarketVenue`, `DiscoveredMarket`, `DiscoveredSwap`, `LiquiditySnapshot`, `DiscoveredCandle`, `DiscoveryIndexerState`, `DiscoveryMetricBucket`, `DiscoveryMetricCursor`. The slice stops before `TokenTransfer`.
- Agents slice: enums from `AgentKind` through the end of `prisma/schema.prisma`, and only `AgentSuggestion`, `AgentPairProposal`, `AgentDefinition`, `AgentRun`, `AgentSignal`, `AgentActivity`, `AssetObservation`, `PoolObservation`, `AgentOwnerRuntime`, `AgentNotification`, `AgentNotificationPreference`, `AgentEmailDelivery`.

```bash
pnpm local:disposable-db
```

Apply, only after a separate approval, exports both URLs in the process environment. They must differ. Each host is `127.0.0.1` or `localhost`, the port is `5432` or empty, and the names are exactly `pairfi_discovery` and `pairfi_agents`. `AGENTS_DATABASE_ALLOW_REMOTE` stays unset. The script runs `createdb` only when that name is absent, then `psql -h 127.0.0.1 -p 5432 -v ON_ERROR_STOP=1 -f` the matching SQL. An existing database is refused. There is no `dropdb`, `migrate reset`, or `--force-reset`. The local role is reused. The script does not `CREATE ROLE`.

```bash
export DISCOVERY_DATABASE_URL='postgresql://pairfi:pairfi@127.0.0.1:5432/pairfi_discovery'
export AGENTS_DATABASE_URL='postgresql://pairfi:pairfi@127.0.0.1:5432/pairfi_agents'
PAIRFI_LOCAL_DISPOSABLE_APPLY=1 pnpm local:disposable-db
```

After a future apply, `SELECT current_database()` and the public table list must match that slice. Agent observation does not import `lib/discovery/db.ts` or `lib/discovery/queries.ts`. `createRobinhoodObservationProvider` and the agent observation entry pass `discovery: "http"`. The numbered browser steps stay blocked for discovery-backed Run Now until `PAIRFI_DISCOVERY_API_URL` points at an HTTPS Discovery API. The HTTP client still rejects a plain `http` origin except the existing native loopback.

## Follow-up

`loadIntelligenceHistory` still has a database branch for a caller that omits `discovery: "http"` and has no Discovery API. Nothing on the agent observation path uses that branch. A later plan can front `pairfi_discovery` with the existing Discovery HTTP API so local Run Now can see those rows without opening Discovery Prisma. Do not point the agent runtime at `lib/discovery/db.ts` to close that gap.

Offline checks after this doc, with no database created:

```bash
pnpm validate:local-agent-handoff
pnpm validate:pool-watcher-evidence
pnpm validate:new-launch-filter
pnpm validate:agentic-terminal-smoke
pnpm validate:agents-database
pnpm validate:discovery-database
pnpm local:disposable-db
```

Do not run `pnpm db:migrate`, `pnpm validate:agents-runtime-db` (port `55439`), candle-vs-swap checks, or the discovery indexer.

## Webpack local journey (2026-11-20, port 4174)

`node_modules` in this repo is a symlink to `/Users/arcrypto/Documents/PairFi/combined-rc2-integration/node_modules`. Turbopack does not compile that layout. Use webpack:

```bash
pnpm exec next dev --webpack -H 127.0.0.1 -p 4174
```

`node scripts/local/webpack-warm-dev.mjs` is the same bind. It will free a node listener already on 4174. Do not point it at an unrelated process.

Ready is fast (about 0.5–1s). The first route compile is not. On this machine `/discovery` first returned HTTP 200 after about 4.9 minutes (25 warm attempts, 292s). Later routes took about 16–114s each. Expect on the order of 11k modules and repeated webpack warnings for optional peers (`@react-native-async-storage/async-storage`, `@farcaster/mini-app-solana`). Those warnings did not turn the probed pages into HTTP 500s.

The dev server restarted itself three times with `Server is approaching the used memory threshold, restarting...` during this pass (around 05:36Z, 05:43Z, and 05:58Z). A restart drops in-flight compiles. Re-request the route after Ready; do not treat the reset as a product 500.

Observed on `http://127.0.0.1:4174` after the warm server was up. No ingest, no database create, no deploy.

| When (UTC) | Route | Status | What the body actually said |
|---|---|---|---|
| 05:36–05:53 reprobe, then 05:53 retry for the three that died in a restart | `/` | 200 | "Open Discovery Terminal", "Agentic market intelligence" |
| same | `/discovery` | 200 | Shell: "Loading Robinhood Chain pools". Browser at ~05:58Z showed Market discovery, read-only, trading not enabled, still on the loading row, then the memory restart. Empty-catalog copy was not on screen. |
| same | `/agents` | 200 | "Execute stays locked", "Trade Copilot" |
| same | `/launch` | 200 | "Launch a token" (form shell; no wallet write) |
| same | `/markets` | 200 | "PairFi markets", "Launch a token" |
| same | `/discovery/watchlist` | 200 | Page shell. Empty-list copy is client-side (`No saved markets` / `Nothing was invented` in source). |
| same | `/discovery/compare`, `/compare` | 200 | Compare shells. No invented markets. |
| 05:53:32Z retry | `/pairs`, `/analytics`, `/portfolio` | 200 | Pages rendered after the restart (80s, 32s, 26s). |
| same window | `/docs` | 200 | "not part of public V1", "not active V1" |
| same window | `/api/discovery/status`, `/api/discovery/markets` | 503 | `DISCOVERY_DATABASE_URL is not configured.` This is unavailable, not `markets: []`. |
| same window | `/api/agents/definitions`, `/api/agents/my` | 401 | `Sign in required.` |
| same window | `/api/home/markets` | 200 | Pre-fix observation: `markets` length 0, `pairFiCount` 0, `discoveryCount` 0, `nativeError` `Native API unavailable`. No fabricated rows. Current contract: a failed native read sets `pairFiCount` null; a real empty catalog returns 0; `discoveryCount` 0 on the public PairFi board means Discovery was not queried. |
| same window | `/api/markets` | 503 | `PairFi native database is not configured.` |

Source-only checks, no socket:

```bash
pnpm validate:preview-journey-links
pnpm validate:preview-journey-routes
```

Both passed in this pass.
