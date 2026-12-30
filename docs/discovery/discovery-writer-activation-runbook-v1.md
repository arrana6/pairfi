# Discovery writer activation runbook (Rung 5.4)

Review only. This file does not authorize a connection, a migration, a flag change, a process start, or a deploy.

Tree: `feat/writer-activation-runbook-2026-12-30`, based on `ff4a668` (`feat/discovery-final-2026-12-30`).

This runbook was written from source and from the recorded 2026-12-30 catalog notes. It did not query production, start a writer, flip a flag, or apply SQL.

Related records:

- `docs/discovery/discovery-release-candidate-manifest.md`
- `docs/discovery/discovery-production-preflight-v1.md`
- `docs/discovery/discovery-activation-checklist-v1.md`

## Current inert state

All five activation constants are source booleans. None is an environment variable.

| Constant | File | Line | Current value |
| --- | --- | --- | --- |
| `WRITER_FENCING_MIGRATION_APPLIED` | `lib/discovery/writer-fence.ts` | 25 | `false` |
| `LIVE_PRODUCTION_ACTIVATION_APPROVED` | `lib/discovery/writer-controls.ts` | 25 | `false` |
| `WRITER_COMMIT_FENCE_MIGRATION_APPLIED` | `lib/discovery/writer-commit-fence.ts` | 13 | `false` |
| `INGEST_STAGING_MIGRATION_APPLIED` | `lib/discovery/ingest/controls.ts` | 9 | `false` |
| `INGEST_RECEIVER_ACTIVATION_APPROVED` | `lib/discovery/ingest/controls.ts` | 10 | `false` |

V3 stays off in `lib/discovery/venue-registry.ts` lines 24–33: `startBlock: null`, `startBlockEvidence: null`, `livePoller: false`.

`bootDiscoveryWriter` in `lib/discovery/writer-startup.ts` refuses before RPC or PostgreSQL while the fencing flag or the live-activation flag is false. `indexer/discovery/index.ts` calls `assertLiveProductionActivation()` and then `bootDiscoveryWriter`.

The writer process does not execute fence SQL. `executeWriterFenceMigration` still refuses `pairfi_discovery`.

## 1. Pre-flight checks (read-only)

Run these only under a separate read-only production inspection approval. Do not call `pg_try_advisory_lock`. Do not start a writer. Do not print connection strings.

Stop if any check fails. A point-in-time pass is not a start approval.

### 1.1 Source flags still false

On the tree that would later be packaged:

```bash
rg -n 'export const (LIVE_PRODUCTION_ACTIVATION_APPROVED|WRITER_FENCING_MIGRATION_APPLIED|WRITER_COMMIT_FENCE_MIGRATION_APPLIED) =' \
  lib/discovery/writer-controls.ts lib/discovery/writer-fence.ts lib/discovery/writer-commit-fence.ts
rg -n 'export const (INGEST_STAGING_MIGRATION_APPLIED|INGEST_RECEIVER_ACTIVATION_APPROVED) =' \
  lib/discovery/ingest/controls.ts
rg -n 'startBlock: null|startBlockEvidence: null|livePoller: false' lib/discovery/venue-registry.ts
```

Expect every activation constant `false`, and V3 `startBlock` / `startBlockEvidence` `null` with `livePoller: false`.

Offline confirmation, no production connection:

```bash
corepack pnpm exec tsx scripts/validate-discovery-writer-startup.ts
corepack pnpm exec tsx scripts/validate-discovery-writer-controls.ts
corepack pnpm exec tsx scripts/validate-discovery-v3.ts
```

### 1.2 Production catalog: 19 tables, 15 fence triggers

Recorded 2026-12-30 in the release-candidate manifest addendum. This runbook did not remeasure production.

Expected public ordinary tables after the V2/V4 liquidity apply (19):

`discovery_writer_fence`, `DiscoveryIndexerState`, `DiscoveryMetricCursor`, `CanonicalBlock`, `DiscoveredMarket`, `DiscoveredAsset`, `DiscoveredSwap`, `DiscoveredCandle`, `DiscoveryMetricBucket`, `LiquiditySnapshot`, `MarketVenue`, `DiscoveryCoverageSpan`, `CanonicalRecovery`, `DiscoveryHistoryGap`, `DiscoverySwapReceipt`, `HistoricalV2Event`, `HistoricalV2MetricBucket`, `HistoricalV2LiquidityEvent`, `HistoricalV4LiquidityEvent`.

Expected deferred trigger name: `dexomo_discovery_commit_fence` on the 15 required writer tables listed in `docs/discovery/discovery-writer-commit-fence-v1-production.sql` lines 71–86.

Read-only session, after identity is confirmed as `pairfi_discovery` on PostgreSQL 16:

```sql
BEGIN READ ONLY;
SELECT current_database(), current_setting('server_version_num'), current_user;
SELECT c.relname
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  ORDER BY c.relname;
SELECT c.relname, t.tgname, t.tgdeferrable, t.tginitdeferred
  FROM pg_trigger AS t
  JOIN pg_class AS c ON c.oid = t.tgrelid
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND NOT t.tgisinternal
  ORDER BY c.relname, t.tgname;
SELECT to_regclass('public."HistoricalV2LiquidityEvent"') AS v2_liquidity,
       to_regclass('public."HistoricalV4LiquidityEvent"') AS v4_liquidity;
ROLLBACK;
```

Stop if the table count is not 19, if either liquidity table is absent, if the noninternal trigger count is not 15, or if any required writer table lacks `dexomo_discovery_commit_fence`.

Also confirm `discovery_writer` remains `SELECT`-only on the retained tables `DiscoveryCoverageSpan`, `CanonicalRecovery`, `DiscoveryHistoryGap`, and `DiscoverySwapReceipt`.

### 1.3 No writer process currently running

On the writer host, name every Discovery writer before touching flags:

```bash
ps -eo pid,user,lstart,cmd | rg -n 'discovery:indexer|indexer/discovery/index|writer\.mjs|discovery:backfill|discovery:replay|discovery:historical-metrics' || true
systemctl list-units --type=service --all | rg -n 'discovery|writer' || true
```

Stop if a writer process, unit, timer, or restart policy is present. The December 21, 2026 inspection found no writer unit; that observation is historical and must be repeated.

Installed bundles under `/opt/pairfi-discovery-writer/releases/` must stay unstarted. Those recorded artifacts are fenced pre-V2 packages, not this tree.

### 1.4 Advisory lock `(4663, 910001)` not held

```sql
BEGIN READ ONLY;
SELECT pid, granted
  FROM pg_locks
  WHERE locktype = 'advisory' AND classid = 4663 AND objid = 910001 AND objsubid = 2;
SELECT pid, usename, application_name, state, query_start
  FROM pg_stat_activity
  WHERE datname = 'pairfi_discovery'
    AND application_name = 'dexomo-discovery-writer-lock';
SELECT chain_id, role, epoch, owner_pid, claimed_at
  FROM public.discovery_writer_fence
  WHERE chain_id = 4663 AND role = 'discovery-4663';
ROLLBACK;
```

Stop if any advisory-lock row is returned, or if any `dexomo-discovery-writer-lock` session exists. The December 21, 2026 inspection recorded fence epoch `0` and `owner_pid` `0`. Repeat the read; do not assume that value is still current.

### 1.5 Checkpoints current

`lib/discovery/queries-local.ts` `discoveryStatus()` reads `DiscoveryIndexerState` and returns `checkpoints[].lastBlock`, `safeBlock`, `startBlock`, and `updatedAt`. The live indexer resumes from `loadCheckpoint` / `resolveStartBlock` in `indexer/discovery/index.ts`.

Read-only:

```sql
BEGIN READ ONLY;
SELECT id, "chainId", "venueId", "lastBlock", "safeBlock", "startBlock", "updatedAt"
  FROM public."DiscoveryIndexerState"
  WHERE "chainId" = 4663
  ORDER BY "venueId";
SELECT id, "lastBlock", since, through
  FROM public."DiscoveryMetricCursor"
  ORDER BY id;
ROLLBACK;
```

Record `4663:uniswap-v2`, `4663:uniswap-v4`, `4663:chain-head`, and any `*-history` rows. The December 21, 2026 inspection recorded V2 `122046236` and V4 `121787235`, last updated November 24, 2026. Those numbers are historical. Do not invent a `CanonicalBlock` hash from `lastBlock`. If the stored checkpoint has no matching canonical hash, `CanonicalAdvanceRefused` is the live behavior.

Also confirm `DiscoveryMetricCursor` is readable. `confirmDiscoveryMetricCursor` issues a read-only probe of that table before the writer claims the fence.

## 2. Flags, order, and effect

Do not flip any flag from this runbook. Each change is a source edit plus a later rebuild. Environment variables cannot turn these constants on.

Writer start currently requires **both** of these to be true:

1. `WRITER_FENCING_MIGRATION_APPLIED`
2. `LIVE_PRODUCTION_ACTIVATION_APPROVED`

`assertDiscoveryWriterMayStart` checks the fencing flag first (`lib/discovery/writer-startup.ts` lines 32–37). `assertLiveProductionActivation` checks the live flag (`lib/discovery/writer-controls.ts` lines 35–40). `bootDiscoveryWriter` then runs the metric-cursor preflight, takes advisory lock `(4663, 910001)`, and claims `discovery_writer_fence`.

Recommended later order, after a separate approval for each step:

### 2.1 `WRITER_FENCING_MIGRATION_APPLIED`

- File: `lib/discovery/writer-fence.ts` line 25
- Current: `false`
- Becomes true: writer startup may proceed past the first refuse-before-connect gate, still only if the live-activation flag is also true
- Does not apply `docs/discovery/discovery-writer-fence-v1.sql`. That file was recorded applied on December 16, 2026. Do not reapply it from this rung.

### 2.2 `WRITER_COMMIT_FENCE_MIGRATION_APPLIED`

- File: `lib/discovery/writer-commit-fence.ts` line 13
- Current: `false`
- Runtime: `bootDiscoveryWriter` does not read this constant. Validators assert it stays `false`.
- Production fact recorded 2026-12-30: 15 deferred commit-fence triggers are installed, including `HistoricalV2LiquidityEvent` and `HistoricalV4LiquidityEvent`.
- Owner decision required: whether this constant is flipped as an acknowledgment that the production SQL is already applied, or left false because the writer does not gate on it. Flipping it without updating the validators will fail those validators. This runbook does not flip it.

The writer still needs the triggers present. The constant is not the trigger.

### 2.3 `LIVE_PRODUCTION_ACTIVATION_APPROVED`

- File: `lib/discovery/writer-controls.ts` line 25
- Current: `false`
- Becomes true: bounded, recovery, and uncapped writer startup may pass the second source gate
- Flip this only after 2.1, after the pre-flight catalog/lock/process checks, and after a dedicated `DISCOVERY_RPC_URL` is approved
- Packaging currently refuses a release artifact unless both writer flags remain the false strings in `scripts/discovery-writer/build.mjs` lines 162–163. A later activation package is a separate approval.

### 2.4 `INGEST_STAGING_MIGRATION_APPLIED` (separate)

- File: `lib/discovery/ingest/controls.ts` line 9
- Current: `false`
- Enable only if staged consume is separately approved
- Current code treats `true` as a hard error: `assertIngestStagingNotProductionApplied` throws `"INGEST_STAGING_MIGRATION_APPLIED must stay false until a separate production approval."`
- Owner decision required: a later ingest approval must change that fail-closed helper. Flipping the constant alone does not enable staging.

### 2.5 `INGEST_RECEIVER_ACTIVATION_APPROVED` (separate)

- File: `lib/discovery/ingest/controls.ts` line 10
- Current: `false`
- Enable only if the receiver is separately approved
- `authenticateIngestDelivery` in `lib/discovery/ingest/receiver.ts` lines 83–84 throws if this constant is true: `"Production ingest receiver activation is not approved."`
- `assertIngestReceiverNotActivated` also throws if the constant is true
- Owner decision required: receiver activation needs a code change, not only a flag flip. Leave this false for writer activation.

Ingest flags are not part of the live V2/V4 writer start path.

## 3. What the writer does after the flags flip

This section describes the code path. It is not a start instruction.

Entry: `pnpm discovery:indexer` → `indexer/discovery/index.ts` `startDiscoveryIndexer`.

1. `resolveLiveWriterControls` requires chain 4663. Default venues are `uniswap-v4` and `uniswap-v2`. V3 is not in `LIVE_VENUE_IDS`.
2. `assertLiveProductionActivation` and `assertDiscoveryWriterMayStart` must both pass.
3. `createDiscoveryClient` reads `DISCOVERY_RPC_URL` only (`lib/discovery/writer-rpc.ts` `requireDiscoveryWriterRpcUrl`). Trading RPC names and the public Robinhood URL are refused. The URL must be https and must not be the public Robinhood endpoint.
4. `bootDiscoveryWriter` opens `DISCOVERY_DATABASE_URL` only (`lib/discovery/db.ts`). That URL must name a database separate from `DATABASE_URL`. Production catalog storage expects `pairfi_discovery`.
5. The dedicated lock session sets `application_name` to `dexomo-discovery-writer-lock` and takes `pg_try_advisory_lock(4663, 910001)`. A second writer fails closed.
6. `claimFence` increments `discovery_writer_fence.epoch` for role `discovery-4663` and records `owner_pid`.
7. Each venue loop loads `DiscoveryIndexerState` and resumes at the stored checkpoint through `resolveStartBlock`.
8. Confirmed head is chain head minus `discoveryConfirmations()` (eight blocks). The loop fetches logs, writes through the fence, and advances the checkpoint only after persist succeeds.
9. Live persist is `persistEngineThenCheckpoint` → `applyLiveWindow` in `lib/discovery/live-storage.ts`. Inside one fenced transaction the writer can insert or update:
   - `CanonicalBlock` (including `blockTimestamp`)
   - `DiscoveredMarket`, `DiscoveredAsset`, `DiscoveredSwap`
   - `DiscoveredCandle`, `DiscoveryMetricBucket`, `DiscoveryMetricCursor`
   - `LiquiditySnapshot`
   - `MarketVenue`
   - `DiscoveryIndexerState`
   - `HistoricalV2LiquidityEvent` from V2 Mint/Burn drafts buffered on `MemoryDiscoveryStore.v2LiquidityEvents`
   - `HistoricalV4LiquidityEvent` from V4 ModifyLiquidity drafts buffered on `MemoryDiscoveryStore.v4LiquidityEvents`
10. `persistHistoricalV2LiquidityEvents` / `persistHistoricalV4LiquidityEvents` in `lib/discovery/historical-liquidity-store.ts` refuse if those tables are absent. The 2026-12-30 catalog note says both tables are present.
11. Historical replay (`commitVerifiedReplayWindow` in `lib/discovery/persist.ts`) can also persist those liquidity rows with `HistoricalV2Event` and canonical headers. Replay is a separate entry and uses the same two writer flags.

Catch-up windows skip raw swap, candle, and snapshot writes (`skipSwaps` / `skipCandles` / `skipSnapshots` when `isLiveCatchUp`). Liquidity-event persist still runs for the window when drafts exist.

The writer does not write retained tables `DiscoveryCoverageSpan`, `CanonicalRecovery`, `DiscoveryHistoryGap`, or `DiscoverySwapReceipt`.

## 4. Rollback

Writer rollback is flag-and-process, not a table restore.

1. Set `LIVE_PRODUCTION_ACTIVATION_APPROVED` back to `false`.
2. Set `WRITER_FENCING_MIGRATION_APPLIED` back to `false`.
3. If they were changed, set `WRITER_COMMIT_FENCE_MIGRATION_APPLIED`, `INGEST_STAGING_MIGRATION_APPLIED`, and `INGEST_RECEIVER_ACTIVATION_APPROVED` back to `false`.
4. Stop the writer process. Confirm no `dexomo-discovery-writer-lock` session remains and that advisory lock `(4663, 910001)` is free.
5. Leave production tables in place. Catalog, swap, candle, canonical, and liquidity-event tables are append/upsert history. Do not `DROP` them as rollback. Do not disable commit-fence triggers. Do not restore retained-table mutation grants.
6. Rebuild or discard any activation artifact so a restart cannot pick up a true flag from an old bundle.

A crashed process releases the session advisory lock only when PostgreSQL observes the backend is gone. Confirm lock absence; do not assume SIGKILL ran an unlock handler.

Schema rollback of an applied migration remains the backup restore described in the release-candidate manifest. That is not this rung.

## 5. Verification after activation

Healthy means the writer holds the lock and checkpoints move. Process presence alone is not health. The live loop already logs `stalled` when the checkpoint is old.

Read-only, after a separately approved start:

```sql
BEGIN READ ONLY;
SELECT pid, granted
  FROM pg_locks
  WHERE locktype = 'advisory' AND classid = 4663 AND objid = 910001 AND objsubid = 2;
SELECT application_name, pid, state
  FROM pg_stat_activity
  WHERE datname = 'pairfi_discovery'
    AND application_name = 'dexomo-discovery-writer-lock';
SELECT chain_id, role, epoch, owner_pid, claimed_at
  FROM public.discovery_writer_fence
  WHERE chain_id = 4663 AND role = 'discovery-4663';
SELECT "venueId", "lastBlock", "safeBlock", "updatedAt"
  FROM public."DiscoveryIndexerState"
  WHERE "chainId" = 4663
  ORDER BY "venueId";
SELECT count(*) AS canonical_rows FROM public."CanonicalBlock";
SELECT count(*) AS swap_rows FROM public."DiscoveredSwap";
SELECT count(*) AS v2_liquidity_rows FROM public."HistoricalV2LiquidityEvent";
SELECT count(*) AS v4_liquidity_rows FROM public."HistoricalV4LiquidityEvent";
ROLLBACK;
```

Expect:

- Exactly one granted advisory lock on `(4663, 910001)`, held by the writer lock session
- Fence `epoch` greater than the pre-start value, and `owner_pid` equal to that session
- `DiscoveryIndexerState.lastBlock` for `uniswap-v2` and `uniswap-v4` increasing toward the confirmed head
- New `CanonicalBlock` rows for those projectors, with hashes
- New `DiscoveredSwap` rows when the window is not in catch-up skip mode
- `HistoricalV2LiquidityEvent` / `HistoricalV4LiquidityEvent` rows appearing when Mint/Burn or ModifyLiquidity logs are present
- Logs showing chain 4663, venues `uniswap-v4,uniswap-v2`, and persist duration, with no `WriterLockLost`, `WriterFenceStale`, or `CanonicalAdvanceRefused`

`GET /api/discovery/status` can show checkpoint freshness after the API is intentionally reading the catalog. That read is not a writer start.

## 6. Risk register

| Risk | Signal | Abort / rollback |
| --- | --- | --- |
| Flags flipped while a writer or lock holder already exists | Pre-flight process, `pg_stat_activity`, or `pg_locks` row | Do not start. Stop the unexpected process under its own approval. |
| Public or inherited RPC | Startup error naming `DISCOVERY_RPC_URL`, or chain id other than 4663 | Stop. Do not fall back to `ROBINHOOD_MAINNET_RPC_URL` or the public URL. |
| Missing `DiscoveryMetricCursor` or unreadable catalog | Metric-cursor preflight throws before fence claim | Stop. Do not create tables from the writer. |
| Second writer or stale epoch | `WriterLockDenied`, `WriterFenceStale`, `WriterSessionLost` | Stop the extra process. Confirm one lock holder. |
| Checkpoint without canonical hash | `CanonicalAdvanceRefused` | Stop. Do not invent a hash. Reconstruction is a separate approval. |
| Reorg beyond the automatic window | Canonical rewind refusal | Stop. Do not widen the bound in place. |
| Liquidity tables absent or unfenced | Persist throws `HistoricalV2LiquidityEvent is absent` or commit-fence failure | Stop. Recheck the 19-table / 15-trigger catalog. Do not apply SQL from the writer. |
| Catch-up skip hides missing swaps | `lastBlock` moves while `DiscoveredSwap` does not | Not automatically fatal during catch-up. Abort if catch-up ends and swaps still do not appear. |
| RPC rate limit or storage full | Repeated retry logs, rising `failures=` | Pause. Do not raise window caps without a separate review. |
| Ingest flags flipped with writer flags | Receiver/staging helpers throw, or an unapproved ingest path starts | Leave ingest flags false. Writer activation does not enable ingest. |
| Installed pre-V2 bundle started by mistake | Process cmdline is an old `writer.mjs` without V2 liquidity persist | Stop it. Those artifacts cannot write the current fenced V2/V4 tables safely. |
| V3 poller enabled | `livePoller` true or `startBlock` non-null | Stop. V3 start evidence is still unapproved. |

Abort immediately on lock loss, fence stale, canonical refusal, public RPC, unexpected writer identity, catalog mismatch, or any write to a retained table.

## Owner decisions still open

1. Whether `WRITER_COMMIT_FENCE_MIGRATION_APPLIED` should be flipped even though writer startup does not read it and validators currently require `false`.
2. Whether ingest staging or the receiver will be in scope. Current helpers throw if those flags are true.
3. Which dedicated `DISCOVERY_RPC_URL` is approved. This runbook does not name a provider.
4. Which artifact may run: this tree’s packaged writer, or none. The recorded production bundles are older inert packages.
5. Whether current checkpoints still match the November 24, 2026 values, and whether canonical hashes exist for those blocks. This runbook did not query production.
6. Whether a fresh backup is required before the first live write. The manifest requires a new backup if catalog drift or a later write is found.
7. Host, process manager, and restart policy for the first approved start. None is defined in this tree as an installed unit.

Until those decisions are recorded, leave every activation flag false and leave the writer unstarted.
