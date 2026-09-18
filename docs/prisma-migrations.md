# Prisma migrations (V4 sidecar)

This repository historically synced schema with `prisma db push`. The first committed migrations are:

| Directory | Role |
| --- | --- |
| `20260913124400_baseline` | Pre-V4 schema snapshot (all existing PairFi tables). **CREATE only.** |
| `20260913124500_pair_v4_graduation` | Additive `PairV4Graduation` sidecar. Independently validated as safe. |
| `20260913183000_v4_swap_trades` | Additive `TradeVenue.V4` plus optional `Trade.poolId` / `Trade.poolFeePips`. Does not rewrite CURVE/AMM rows. |
| `20260914220000_multi_pair_public_ready` | Additive pair identity / token-1-to-N columns. Does not drop tables. |
| `20260915120000_indexer_factory_isolation` | Additive `IndexerState.factory` so a 46630 redeploy cannot mix legacy PFTL rows. |
| `20260918140000_robinhood_market_discovery` | Additive discovery tables (`DiscoveredAsset`, `MarketVenue`, `DiscoveredMarket`, `DiscoveredSwap`, `LiquiditySnapshot`, `DiscoveredCandle`, `DiscoveryIndexerState`). Does not alter Token/Pair/Trade. |
| `20260918153000_discovery_created_block_index` | Additive `DiscoveredMarket(chainId, createdBlock)` index for new-market ordering. |

Neither migration drops tables, drops columns, or rewrites `Pair`, `Trade`, `Holder`, or PFTL rows.

Do **not** run `prisma db push --force-reset`, `prisma migrate reset`, or any command that drops an existing PairFi database.

Prisma official baselining: [Baselining a database](https://www.prisma.io/docs/orm/prisma-migrate/workflows/baselining) and [`prisma migrate resolve`](https://www.prisma.io/docs/cli/migrate/resolve). `migrate resolve --applied <name>` records history in `_prisma_migrations`. It does **not** execute that migration’s SQL and does **not** change application data.

---

## Fresh database

Empty Postgres, no PairFi tables.

```bash
pnpm exec prisma migrate deploy
pnpm exec prisma generate
```

`migrate deploy` applies `20260913124400_baseline` (full pre-V4 schema), `20260913124500_pair_v4_graduation` (sidecar), then `20260913183000_v4_swap_trades` (V4 trade venue). No resolve step.

Hosted Vercel Preview/Production builds run the same additive `prisma migrate deploy` via `scripts/hosted-migrate.mjs` before `next build`. That script is a no-op off Vercel and never calls `migrate reset`.

Local prototyping may still use `pnpm db:push` against a disposable database. Do not use `--force-reset` against a database that holds indexer history.

---

## Existing PairFi database created with `db:push`

The database already has PairFi tables and **no** (or incomplete) `_prisma_migrations` history. Running `prisma migrate deploy` first will fail with **P3005** (or “database schema is not empty”) because Prisma will try to create tables that already exist.

### 1. Confirm you are on the intended database

Read-only check. Do not point `DATABASE_URL` at a surprise host.

```bash
# tables exist; Pair / Trade / Holder rows must remain
```

### 2. Record the pre-V4 baseline as already applied

This writes a row to `_prisma_migrations` only. It does **not** re-run `20260913124400_baseline` and does **not** drop or rewrite data.

```bash
pnpm exec prisma migrate resolve --applied 20260913124400_baseline
```

### 3. Apply or record the V4 sidecar

**If `PairV4Graduation` does not exist yet** (schema is still pre-V4):

```bash
pnpm exec prisma migrate deploy
```

That applies only `20260913124500_pair_v4_graduation` (CREATE TABLE + indexes + FK). Existing `Pair.ammPool` values are unchanged.

**If `PairV4Graduation` already exists** (the V4 schema was previously `db:push`’d):

```bash
pnpm exec prisma migrate resolve --applied 20260913124500_pair_v4_graduation
```

Do **not** run the sidecar SQL again. `migrate deploy` afterwards applies only later additive migrations such as `20260913183000_v4_swap_trades`.

**If `Trade.venue` already includes `V4` and the optional columns exist** (schema was previously `db.push`’d):

```bash
pnpm exec prisma migrate resolve --applied 20260913183000_v4_swap_trades
```

### 4. Generate the client

```bash
pnpm exec prisma generate
```

---

## What not to do

| Command | Why |
| --- | --- |
| `prisma migrate deploy` on a `db:push` DB **before** `resolve --applied 20260913124400_baseline` | Fails (P3005 / tables exist). Does not drop data, but does not succeed. |
| Execute `20260913124400_baseline/migration.sql` on a populated DB | Would attempt `CREATE TABLE` for tables that already exist and error. |
| `prisma db push --force-reset` / `prisma migrate reset` | Drops the database. Never use on 46630/indexer data. |
| `prisma migrate resolve --rolled-back …` for these two names | Not part of this baseline path. |

---

## Operator checklist

1. Identify: fresh vs existing `db:push`.
2. Existing: `migrate resolve --applied 20260913124400_baseline`.
3. Existing without sidecar table: `migrate deploy`. Existing with sidecar table: `migrate resolve --applied 20260913124500_pair_v4_graduation`.
4. Existing without V4 trade columns: `migrate deploy` applies `20260913183000_v4_swap_trades`. Existing with those columns already: `migrate resolve --applied 20260913183000_v4_swap_trades`.
5. Fresh: `migrate deploy` only.
6. Confirm `Pair` / `Trade` / `Holder` row counts unchanged after the history/sidecar step. The V4 trade migration only adds an enum value and nullable columns.
