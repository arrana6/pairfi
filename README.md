# PairFi

**Any asset. Any pair. Any market.**

PairFi is a universal-pairing token launchpad and trading protocol. A creator launches a token, picks a **verified quote asset** from an on-chain registry (BTC, ETH, USDG, Stock Tokens, gold and other RWAs), and the protocol creates a bonding-curve market denominated in that asset. When the market reaches its graduation target, reserves migrate off the curve:

- **Robinhood testnet `46630`** — existing deployment uses the legacy / test mock Uniswap V2 graduation path (`Pair.ammPool` = V2 pair). PFTL is on this deployment.
- **V4 architecture** — implemented in-repo and fork-validated: Uniswap V4 pool id + locker sidecar, `ammPool` left unset. Not a public chain deploy.
- **Robinhood mainnet `4663`** — PairFi is **not** publicly deployed. Do not treat this repo as a 4663 launch.

Markets are discovered, ranked and analyzed as **pairs**: token return vs. quote return, correlation, narrative indices and quote-asset health.

The repository contains four systems:

| System | Location | Stack |
| --- | --- | --- |
| Smart contracts | `contracts/` | Solidity 0.8.26, Foundry, OpenZeppelin 5 |
| Public dApp | `app/(public)`, `components/` | Next.js 16, React 19, TypeScript, Tailwind 4, shadcn/ui, wagmi, viem, RainbowKit, TanStack Query, Recharts |
| Admin control center | `app/admin`, `app/api/admin` | Same stack + Sign-In with Ethereum, role-based access |
| Backend / indexer | `indexer/`, `indexer/discovery/`, `app/api`, `prisma/` | Node.js, TypeScript, PostgreSQL, Prisma 7, Redis (optional) |

```
Blockchain (Robinhood Chain / Anvil)
    ↓ events
indexer/            → PostgreSQL (read-optimized mirror; chain always wins)
    ↓
app/api/*           → REST JSON at full precision (Decimal/BigInt as strings)
    ↓
app/(public), app/admin
```

## Contracts

```
contracts/src/
  core/        PairFiFactory.sol  PairRegistry.sol  AssetRegistry.sol
  tokens/      TokenFactory.sol   PairFiToken.sol
  bonding/     BondingCurve.sol   BondingCurveFactory.sol
  liquidity/   LiquidityManager.sol            (Uniswap V2 graduation + permanent LP lock)
  fees/        FeeManager.sol     TreasuryManager.sol
  oracle/      OracleAdapter.sol               (Chainlink → 1e18 USD, valuation only)
  security/    ProtocolAccessManager.sol  EmergencyManager.sol  ProtocolControlled.sol
  interfaces/  IAssetRegistry IPairRegistry IBondingCurve ILiquidityManager IFeeManager …
  mocks/       MockERC20 MockAggregatorV3 MockUniswapV2   (local / testnet only)
```

Key properties enforced on-chain:

- Only `ACTIVE` registry assets with a healthy oracle can be chosen as a quote; the factory rejects arbitrary addresses.
- Bonding curve: constant product with virtual reserves, `quoteBuy` / `quoteSell` views, fee, `minOut`, `deadline`, reentrancy guards, SafeERC20, checks-effects-interactions.
- Graduation happens once: state moves to `GRADUATED` before any external call; LP tokens are held by `LiquidityManager`, which has no withdrawal path.
- Fees are capped in the contract (`MAX_TRADING_FEE_BPS = 300`, `MAX_LAUNCH_FEE = 0.5 ether`).
- Roles live in one `ProtocolAccessManager`. Pausing is fast (`EMERGENCY_ROLE`), un-pausing requires the super admin (intended: Safe → TimelockController).
- There is no `setMarketPrice`, `forceUserSell` or `withdrawUserLiquidity`.

The current default Foundry suite is 136 tests covering token creation, asset lifecycle, buy/sell math, fees, slippage, deadlines, pause/unpause, access control, oracle failure, graduation (legacy V2 and V4), double-graduation, post-graduation swap paths, reentrancy (malicious quote token), and fuzzing of curve math and invariants (solvency, supply cap, single graduation, no value creation).

```bash
cd contracts
forge build
forge test -vv
```

## Quick start (local)

The supported local setup is Docker Compose (Postgres, Redis, Anvil, contract deploy, indexer, and the Next.js app). The only host dependency is Docker (Desktop, or Colima: `brew install colima docker docker-compose docker-buildx && colima start`).

```bash
docker compose up --build
```

Then open [http://127.0.0.1:4173](http://127.0.0.1:4173). Anvil RPC is on [http://127.0.0.1:8545](http://127.0.0.1:8545). The compose file enables the Anvil **Dev wallet** button for chain 31337.

Stop with `docker compose down`. Reset chain + database volumes with `docker compose down -v`.

### Without Docker

Prerequisites: Node 22+, pnpm 10, Foundry, PostgreSQL 16 (Redis optional).

```bash
pnpm install
cp .env.example .env          # defaults target local Anvil (chain 31337)

# 1. chain
anvil --chain-id 31337 --block-time 2

# 2. contracts + TEST-* quote assets (TBTC, TETH, TGOLD, TNVDA, TUSDG) with mock Chainlink feeds
cd contracts
PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 \
OPERATOR=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 \
DEPLOY_TEST_ASSETS=true \
forge script script/Deploy.s.sol:Deploy --rpc-url http://127.0.0.1:8545 --broadcast
cd ..
pnpm abi:sync                 # copies ABIs into lib/abis

# 3. database
createdb pairfi               # or: psql -c "CREATE DATABASE pairfi"
pnpm db:generate && pnpm db:push

# 4. indexer (separate terminal)
pnpm indexer

# 5. app
pnpm dev                      # http://127.0.0.1:4173 (preview proxy; Next is on :4174)
```

`next.config.ts` fills the `NEXT_PUBLIC_*_ADDRESS` variables from `contracts/deployments/<chainId>.json` when they are empty, so a fresh local deployment needs no manual address copying. Explicit environment variables always win.

Set `NEXT_PUBLIC_ENABLE_DEV_WALLET=true` (local chain only) to get a "Dev wallet" button that connects Anvil account #0 without a browser extension. The deploy script grants that account every operational role and `ADMIN_BOOTSTRAP_WALLETS` seeds it as portal `SUPER_ADMIN`, so the full demo — launch → buy → sell → graduate → AMM swap → admin fee change → pause — runs end to end.

If `forge script` fails with `ABI decoding failed: buffer overrun`, run `forge clean` and retry (stale build cache).

## Environment

See `.env.example`. Network configuration is entirely environment-driven:

```
NEXT_PUBLIC_CHAIN_ID=31337         # local Anvil. Testnet is 46630. PairFi is not publicly deployed on 4663.
NEXT_PUBLIC_RPC_URL=
NEXT_PUBLIC_EXPLORER_URL=
NEXT_PUBLIC_*_ADDRESS=             # optional overrides for contracts/deployments/<chainId>.json
DATABASE_URL=                      # PostgreSQL
REDIS_URL=                         # optional (PairFi data layer cache; in-memory TTL if unset)
INDEXER_RPC_URL=                   # server-side RPC for the indexer (read-only, no keys)
ADMIN_SESSION_SECRET=              # JWT secret for admin sessions
ADMIN_BOOTSTRAP_WALLETS=           # comma-separated SUPER_ADMIN wallets for the portal
PAIRFI_DATA_MODE=demo|live         # demo = indexer; live = Robinhood providers. Never mixed.
PAIRFI_PREVIEW_LOCK_TRADING=false  # lock Launch/Buy/Sell for public previews (default off)
CMC_API_KEY=                       # optional, server-side CoinMarketCap DEX
COINGECKO_API_KEY=                 # optional, server-side CoinGecko Pro/Demo
BLOCKSCOUT_API_KEY=                # optional, Blockscout PRO (holders)
ROBINHOOD_CHAIN_ID=4663            # live data chain; do not confuse with the wallet chain
```

Deploying to Robinhood Chain testnet: set `UNISWAP_V2_ROUTER` to the Uniswap V2 router on that chain when running the deploy script (the mock AMM is only deployed when it is unset), and set `SUPER_ADMIN` to the Safe/timelock address. The web server never holds treasury, admin or signer keys; the indexer is read-only.

## Application map

Public: `/` home · `/markets` table · `/pairs` discovery by quote asset · `/pairs/[pairId]` chart, trade panel (curve or Uniswap), trades, holders, liquidity, analytics, relative performance, health score · `/compare` pair comparison · `/categories` quote-asset types · `/launch` 4-step wizard · `/assets/[address]` quote asset page · `/narratives` · `/analytics` · `/leaderboard` · `/portfolio` · `/docs`.

Admin (`/admin`, not linked from public navigation): SIWE login → Overview, Markets (pause / unpause / deprecate on-chain; hide / flag off-chain), Assets (validate → add → approve → pause → oracle), Fees (validated edit → decoded transaction → execute or multisig proposal → indexed history), Liquidity, Treasury (live balances, withdrawals via multisig proposal, sweep protocol fees), Risk (alerts + market risk matrix), Oracles, Contracts, Users & permission matrix, Governance (proposal tracking), Audit Logs, Emergency (pause launches / trading / registry / global), Settings.

Every privileged action goes through one dialog that shows the decoded call, the on-chain role required and whether the connected wallet holds it, then either executes with the wallet or stores the calldata as a multisig proposal. Every action is written to the audit log with the transaction hash.

## API

`GET /api/markets` · `/api/markets/:pairId` · `/api/pairs/:id/trades` · `/api/pairs/:id/chart?bucket=1h` · `/api/pairs/:id/relative-performance?period=24h` · `/api/pairs/:id/holders` · `/api/assets` · `/api/assets/:address` · `/api/narratives` · `/api/categories` · `/api/compare?ids=` · `/api/leaderboard` · `/api/portfolio/:wallet` · `/api/search?q=` · `/api/stats` · `/api/config` · `/api/data/status` · `POST /api/launch/metadata`

Read-only Robinhood 4663 market discovery (additive, not PairFi-native): `GET /api/discovery/markets` · `/api/discovery/markets/:chainId/:venueId/:poolId` · `/api/discovery/markets/:chainId/:venueId/:poolId/passport` · `/api/discovery/assets/:address` · `/api/discovery/search` · `/api/discovery/graph/:address` · `/api/discovery/passport/:address` · `/api/discovery/status`. Internal UI: `/discovery` and market Pair Passport. See `docs/robinhood-market-discovery.md`.

When `PAIRFI_DATA_MODE=live`, market/discovery/chart/search/narrative/category routes are served by the server-side PairFi data layer (GeckoTerminal / CoinGecko, Uniswap V2 factory on chain 4663, optional CMC and Blockscout PRO). Keys never ship to the client. Missing metrics are `null` and render as "—". Demo mode keeps the indexer → Postgres path. Live failures are HTTP 503 or empty lists — they are never backfilled with Anvil mock data.

Live-mode limitations (honest gaps, not filled with demo data):

- Holder counts need Blockscout PRO (`BLOCKSCOUT_API_KEY`). Without it the holders list is unavailable and the holders column is "—".
- Lifetime volume, protocol-wide trader counts, and wallet PnL leaderboards are indexer-only. Live catalogs expose 24h DEX stats.
- GeckoTerminal OHLCV is USD price + volume. Market-cap history is omitted when the provider does not send it (the chart shows "Not available", not a $0 line).
- Relative 24h vs WETH uses CoinGecko ETH `usd_24h_change` as the quote return. Quote-asset candle series are not invented.
- Portfolio and Launch/Buy/Sell still talk to the wallet chain (`NEXT_PUBLIC_CHAIN_ID`, usually local Anvil). Live Robinhood pools are discovery-only on the pair page. Set `PAIRFI_PREVIEW_LOCK_TRADING=true` to lock trading on public previews.
- Duplicate rows for the same symbols are different pools (fee tiers / DEX). Uniswap V2 `allPairsLength` on 4663 is tens of thousands; the UI lists the GeckoTerminal catalog (top / trending / new), not every factory pair.

Admin (cookie session, role-checked): `/api/admin/auth/*` · `dashboard` · `markets` · `assets` · `fees` · `risk` · `audit` · `proposals` · `treasury` · `oracles` · `users`.

## Scripts

| Command | Purpose |
| --- | --- |
| `pnpm dev` / `pnpm build` / `pnpm start` | Next.js app on port 4173 |
| `pnpm indexer` | Event indexer + oracle refresh + snapshots + risk checks |
| `pnpm discovery:indexer` | Read-only Robinhood 4663 market discovery (does not send txs; separate from 46630 indexer) |
| `pnpm validate:market-discovery` | Deterministic discovery engine tests |
| `pnpm db:generate` / `pnpm db:push` / `pnpm db:migrate` | Prisma. See `docs/prisma-migrations.md` before `migrate deploy` on a `db:push` database. |
| `pnpm validate:v4-data` | Offline V2/V4 indexer + API data-layer checks |
| `pnpm validate:v4-swap-indexing` | Offline V4 swap ABI / attribution / venue checks |
| `pnpm validate:v4-swap-indexing-fork` | Local Anvil fork proof of PoolManager Swap indexing |
| `pnpm abi:sync` | Copy Foundry ABIs into `lib/abis` |
| `pnpm contracts:test` | `forge test` |
| `pnpm lint` / `pnpm typecheck` | ESLint / `tsc --noEmit` |

## Status and roadmap

This is the MVP slice (spec §78): wallet, home, markets, launch, pair page, buy/sell, graduation, Uniswap swap, portfolio, analytics, relative performance, admin dashboard/markets/assets/fees/emergency/audit, plus the V2 items that were cheap to include (narratives, creator revenue, leaderboards, risk alerts, oracle monitoring, treasury dashboard, LP dashboard).

Not yet done, deliberately: external security review, Slither pass, testnet deployment against real Robinhood Stock Token contracts and Chainlink feeds, Safe/TimelockController deployment (roles are designed for it; the deploy script accepts `SUPER_ADMIN`), Robinhood read-only Stock Token metadata sync, permissionless quote registration, pair factory for existing tokens. Do not deploy to mainnet with meaningful funds before those are complete.

## Disclosures

Stock Tokens are issued by third parties and provide economic exposure to underlying securities; PairFi composes with their canonical contracts and never issues or mints them. Availability and trading of certain assets may be restricted by jurisdiction. Oracle prices are used for valuation only. Nothing here is financial advice.
