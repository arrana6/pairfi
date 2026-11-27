# PairFi trading system

Standalone trading engine for PairFi's Robinhood Chain crypto terminal. Application code, migrations, fixtures, and the npm lockfile live in this directory. Manual trading, Trade Copilot, and Autonomous trading share one order lifecycle, quote path, policy check, execution venue, and audit log.

The root `tsconfig.json` excludes `trading-system`, and the root ESLint config ignores it. This tree imports `.ts` extensions so Node can run it directly, which the Next.js typecheck does not allow. Leaving it inside the app typecheck fails the Vercel build.

Milestone 1 settles on a **paper test book** shaped like Robinhood Chain testnet (chain id **46630**). Live autonomous execution is hard-gated and does not broadcast transactions.

Milestone 2 adds a standalone paper-trading terminal on the same process. Open `http://127.0.0.1:4780` after `npm start`. Manual, Copilot, and Autonomous modes run with the main DApp offline. Market, evidence, and event data shown in the terminal are labeled fixtures.

## Setup

Requires Node.js 22.13 or newer. No Postgres, Redis, or chain daemon.

```bash
cd trading-system
npm install
npm run setup
```

`npm run setup` applies `migrations/001_init.sql` to `data/trading.sqlite` and seeds the labeled test book from `fixtures/discovery-markets.json`.

Copy `.env.example` to `.env` only if you want to override the defaults. The defaults are paper execution with every live gate closed.

## Commands

| Command | What it does |
| --- | --- |
| `npm run setup` | Migrate SQLite and seed the test book |
| `npm test` | Automated proofs for all three modes, limits, revocation, restart idempotency, and the live gate |
| `npm run demo` | HTTP manual + copilot flow, then a standalone worker with the API stopped |
| `npm start` | HTTP API and paper terminal on `127.0.0.1:4780` |
| `npm run worker` | Background worker. Evaluates active agents after the API/browser is closed. Paused and revoked agents are blocked before submission |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test:e2e` | Playwright browser proofs for manual, copilot, autonomous, safety, the chat beta, and the swap page. Installs Chromium on first run via `npx playwright install chromium` |
| `npm run build:swap` | Builds `testnet/dist` so `GET /swap/` can serve the wallet page | |

Postgres DDL is in `migrations/postgres/001_init.sql` for a later driver. The runtime refuses `PAIRFI_TS_DATABASE=postgres` instead of pretending a daemon is available.

## Architecture

```
Discovery (read-only)     Evidence Engine (read-only)
        \                        /
         \                      /
          +---- Trading engine ----+
          |  quote / route         |
          |  policy and risk       |
          |  signature check       |
          |  idempotent execution  |
          |  audit log             |
          +-----------+------------+
                      |
            paper test venue (Milestone 1)
            live Robinhood venue (gated, unwired)
                      |
                 SQLite (own migrations)
                      ^
                      |
              standalone worker
```

### Shared engine

`src/engine/trading-engine.ts` is the only place orders are created.

- **Manual.** `POST /v1/quotes` returns price, expected output, fee, slippage, route, and expiry. The wallet signs the canonical EIP-191 intent. `POST /v1/orders` recovers the signer and then settles.
- **Copilot.** `POST /v1/copilot/proposals` reads Discovery and the Evidence adapter, stores a proposal, and does **not** call the venue. The same signed-order path executes it.
- **Autonomous.** A user creates an agent, signs a scoped delegation (markets, sides, per-order notional, total and daily spend, max slippage, expiry), and can revoke it. The worker evaluates the strategy and may settle only inside that delegation.

Order statuses: `SUBMITTING`, `SETTLED`, `SKIPPED`, `BLOCKED`. Skips and blocks are written before `venue.submit`. Fills are unique on the idempotency key, so a restart resumes the same fill instead of swapping again.

### Strategy builder

`fixtures/strategy.listing-cycle.json` is the schema the worker evaluates. One group can mix:

- chart: price threshold, 24h percent change, volume or liquidity threshold, moving-average breakout, stop-loss, take-profit
- events: `verified_listing`, `kol_post`, `confirmed_wallet_sale`

Entry in the sample strategy requires all chart and listing/KOL conditions. Exit fires on take-profit, stop-loss, or a confirmed wallet sale. `run: "once"` completes the agent after the round trip.

### Worker

`npm run worker` is a separate process. It only reads the trading-system database. The demo stops the HTTP server before starting the worker, injects fixture events into the database, and checks that entry and exit settle with no client connected. Killing and restarting the process does not add another fill.

## Execution flags

| Variable | Default | Effect |
| --- | --- | --- |
| `PAIRFI_TS_EXECUTION_MODE` | `paper` | `live` is required before a live autonomous attempt can pass the gate |
| `PAIRFI_TS_LIVE_AUTONOMOUS` | `false` | Master switch for unattended live execution |
| `PAIRFI_TS_PRODUCTION_ROUTE_VERIFIED` | `false` | Operator asserts the production router/route is verified |
| `PAIRFI_TS_SCOPED_WALLET_DELEGATION_VERIFIED` | `false` | Operator asserts scoped wallet delegation is verified |

`POST /v1/autonomous/live-attempt` returns **403** `LIVE_AUTONOMOUS_GATE_CLOSED` until every flag is explicitly true. If all four are forced on and `PAIRFI_TS_DELEGATION_REGISTRY` is unset, the call returns **409** `DELEGATION_NOT_ONCHAIN` and does not paper-fill or broadcast. A registry that answers `isDelegated(address,bytes32)` still stops at **409** `LIVE_BROADCAST_UNAVAILABLE` because this process has no live signer. Mainnet is disabled.

Other switches: `PAIRFI_TS_DISCOVERY_SOURCE` (`fixture` or `http`), `PAIRFI_TS_EVIDENCE_SOURCE` (`fixture` or `http`), `PAIRFI_TS_DATABASE_PATH`, `PAIRFI_TS_HTTP_PORT`, `PAIRFI_TS_WORKER_POLL_MS`.

## Test market

The book is fixture label `discovery.robinhood-testnet.v1`.

| Market | Pair id | Notes |
| --- | --- | --- |
| WETH/USDG | `0x46630a11e0000000000000000000000000000001` | WETH and USDG addresses match `lib/data/config.ts`. Pool id is a fixture id, not a live pair. |
| WBTC/USDG | `0x46630a11e0000000000000000000000000000002` | Second book used for allowlist failures. WBTC address is a fixture id. |

Paper signatures use the well-known Anvil dev key (`0xf39f…2266`). It never leaves this process and is not a production key.

## HTTP surface

`GET /` paper terminal · `GET /beta` chat workspace · `GET /swap/` wallet swap (after `npm run build:swap`) · `GET /health` · `GET /v1/flags` · `GET /v1/session` · `GET /v1/markets` · `GET /v1/markets/:pairId` · `GET /v1/markets/:pairId/chart` · `POST /v1/markets/:pairId/evidence` · `POST /v1/quotes` · `GET /v1/quotes/:id` · `POST /v1/quotes/:id/refresh` · `GET /v1/quotes/:id/intent` · `POST /v1/paper/sign` · `POST /v1/orders` · `GET /v1/orders` · `POST /v1/copilot/proposals` · `GET /v1/copilot/proposals/:id` · `POST /v1/copilot/proposals/:id/refresh` · `POST /v1/agents` · `GET /v1/agents` · `GET /v1/agents/:id` · `POST /v1/agents/:id/permissions` · `POST /v1/agents/:id/pause` · `POST /v1/agents/:id/resume` · `POST /v1/agents/:id/revoke` · `POST /v1/events` · `POST /v1/demo/replay` · `POST /v1/demo/quotes/:id/expire` · `POST /v1/autonomous/live-attempt` · `POST /v1/worker/tick` · `GET /v1/orders/:id` · `GET /v1/audit`

`POST /v1/paper/sign` returns a paper signature and does not submit an order. It refuses when `PAIRFI_TS_EXECUTION_MODE=live`. `POST /v1/demo/replay` writes a labeled fixture event or discovery tick. `POST /v1/demo/quotes/:id/expire` only marks a quote expired so the terminal can ask for a fresh signature. Pause and revoke are enforced in the worker before `venue.submit`.

See `INTEGRATION_POINTS.md` for what is real, what is fixture-backed, and what the main DApp still has to wire.
