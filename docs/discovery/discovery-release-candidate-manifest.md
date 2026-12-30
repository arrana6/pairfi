# Discovery release-candidate manifest

## 2026-12-30 addendum

Confirmed by read-only SSH check on 2026-12-30 for `pairfi_discovery`. This addendum records the current catalog. It does not rewrite the dated sections below, which remain the recorded state at those times. This documentation update did not query production. Activation flags stay false. This is not a deployment approval.

- The public schema has 19 tables. After the December 22, 2026 applies this manifest recorded 17 tables.
- 15 deferred commit-fence triggers are installed. The December 22, 2026 commit-fence apply recorded 13.
- `HistoricalV2LiquidityEvent` is present.
- `HistoricalV4LiquidityEvent` is present.
- `HistoricalV2Event` is present (already recorded after the December 22, 2026 history apply).
- `HistoricalV2MetricBucket` is present (already recorded after the December 22, 2026 metrics apply).
- The V2/V4 liquidity migration was applied between December 22 and December 30, 2026.

Not a deployment approval. The V2 history, V2 metrics, and commit-fence migrations were applied to `pairfi_discovery` on December 22, 2026.
Local commits on `feat/discovery-consolidation` include `10fd7684cba1b09516c35e530c309d8b507aff76` (seven reviewed files), `7532034b559d5c1859a3ed8722a41b026cae0b55` (`.gitignore` exclusion of the protected filename), `5df62c5a51acccabd2755218b1dd3052a103a317` (release-manifest reconciliation), and `39c944fd12a2427da8636c9e66e3ba78809e5208` (inert release artifact identity). Working tree porcelain was clean at `39c944f` before this documentation update. This work is local only and is not a deployment approval.
`WRITER_FENCING_MIGRATION_APPLIED`, `WRITER_COMMIT_FENCE_MIGRATION_APPLIED`, `LIVE_PRODUCTION_ACTIVATION_APPROVED`, `CONTRACT_SEARCH_READER_CONFIGURED`, `CONTRACT_DISCOVERY_INDEXER_ENABLED`, and `DISCOVERY_HEAD_PUBLICATION_ENABLED` stay false. `DISCOVERY_CA_CHAIN_LOOKUP` stays disabled. Trading stays disabled.

A compatible transition is **not** established. The earlier Discovery indexer cannot run under the applied revoke and commit-fence triggers. The two writers cannot coexist. A read-only production inspection on December 21, 2026 identified the installed writer artifacts and catalog; those December 21 catalog, grant, and table-absence findings were superseded by the December 22, 2026 applies. Operator Console evidence on December 22, 2026 confirmed the recorded backup object. The December 22, 2026 history apply created `HistoricalV2Event`. The December 22, 2026 metrics apply created `HistoricalV2MetricBucket`. The December 22, 2026 commit-fence apply attached 13 deferred triggers and retained-table revokes. After those applies the production catalog has 17 tables, including `HistoricalV2Event` and `HistoricalV2MetricBucket`, and retained tables are `SELECT`-only for `discovery_writer`. A December 22, 2026 read-only reconciliation confirmed those grants and found the installed writer artifacts still inert, unstarted, and not consolidation `330ce5b`. Offline packaging on December 22, 2026 first refused a release build from the then-dirty tree and produced only a local development artifact. That development artifact is not a release artifact. After the working tree was clean at `5df62c5a51acccabd2755218b1dd3052a103a317`, a clean-tree release build produced an inert local release artifact bound to that commit. Commit `39c944fd12a2427da8636c9e66e3ba78809e5208` then recorded that `5df62c5` artifact identity. Because artifact identity is bound to git HEAD, that docs-only commit required a clean-tree rebuild. The rebuild passed at `39c944f` and produced the inert local release artifact recorded below. That artifact was not copied to production. None of that work started a writer or turned an activation flag on.

## Writer lineages

Inspected offline. The earlier tree is `/Users/arcrypto/Documents/Projects/pairfi-dexomo-terminal-markets` at `b23537ba547a8bd7f0966d447267c3b80ac4fe5e` on `feat/dexomo-terminal-markets`. This tree is `feat/discovery-consolidation`. Local commit `10fd7684cba1b09516c35e530c309d8b507aff76` recorded the seven reviewed fence and audit files. Local commit `7532034b559d5c1859a3ed8722a41b026cae0b55` excluded the protected filename from git status. Local commit `5df62c5a51acccabd2755218b1dd3052a103a317` reconciled this manifest after those commits. Local commit `39c944fd12a2427da8636c9e66e3ba78809e5208` recorded the `5df62c5` release artifact identity. The working tree was clean at `39c944f` when the current release artifact was built.

### Earlier `feat/dexomo-terminal-markets` indexer

Entry points, all `tsx` sources. None call `bootDiscoveryWriter`. None read `WRITER_FENCING_MIGRATION_APPLIED` or `LIVE_PRODUCTION_ACTIVATION_APPROVED`.

| Command | File | Startup |
| --- | --- | --- |
| `pnpm discovery:indexer` | `indexer/discovery/index.ts` | Checks chain 4663 and `DISCOVERY_DATABASE_URL`, then opens RPC and stores. |
| `pnpm discovery:backfill` | `indexer/discovery/backfill.ts` | Same ungated start. Writes `*-history` checkpoints. |
| `pnpm discovery:backfill-shard` | `indexer/discovery/shard.ts` | Same ungated start. Writes shard history checkpoints. |

No writer bundle, systemd unit, or inert package exists in that tree. Docs name a Railway `pnpm discovery:indexer` worker. That installed command, restart policy, and process owner were not observed.

The earlier live loop takes `pg_advisory_xact_lock(hashtext(cursor id))` inside `commitLiveWindow`. It does not take advisory lock `(4663, 910001)` and does not claim `discovery_writer_fence`.

Database clients in that tree are split:

- `lib/discovery/db.ts` opens `DISCOVERY_DATABASE_URL` / `pairfi_discovery`.
- `lib/db.ts` opens the native URL and refuses `pairfi_discovery`.
- Live catalog, checkpoint, `CanonicalBlock`, and live-window receipt writes use the discovery client.
- `lib/discovery/receipts.ts` default client, `lib/discovery/canonical-reorg.ts`, `lib/discovery/coverage.ts`, `lib/discovery/indexer-freshness.ts`, and `lib/indexer/recovery-store.ts` import the native client.

### Consolidated V2 Discovery writer

Entry points all call `bootDiscoveryWriter`. Startup refuses before RPC or PostgreSQL while the two activation constants stay false.

| Command | File |
| --- | --- |
| `pnpm discovery:indexer` | `indexer/discovery/index.ts` |
| `pnpm discovery:backfill` | `indexer/discovery/backfill.ts` |
| `pnpm discovery:backfill-shard` | `indexer/discovery/shard.ts` |
| `pnpm discovery:replay` | `indexer/discovery/replay.ts` |
| `pnpm discovery:historical-metrics` | `indexer/discovery/historical-metrics.ts` |

Packaged artifact: `.local/discovery-writer/discovery-writer-4663-39c944fd12a2427da8636c9e66e3ba78809e5208/writer.mjs` plus `manifest.json`. A release build refuses a dirty tree. The working tree was clean at `39c944fd12a2427da8636c9e66e3ba78809e5208` when this release artifact was built. `writer.mjs` is 6,434,749 bytes with SHA-256 `f50f17058afa97b7a92f72e0f858415d86a9264ea1ae9f39042e94001788e6db`. The package stays inert and undeployable while the flags are false. The earlier development artifact is not a release artifact. The earlier `5df62c5` release artifact is historical packaging evidence.

The consolidated writer holds a session advisory lock on `(4663, 910001)`, claims `discovery_writer_fence`, and writes through the discovery client only. `scripts/validate-discovery-writer-lineage.ts` checks that this tree has none of the earlier receipt, coverage, rewind, or recovery-store modules.

## Mutation comparison

| Table | Earlier writer | Consolidated writer | Fence policy |
| --- | --- | --- | --- |
| `CanonicalRecovery` | `openCanonicalRecovery` / `reconcileProjectorRecovery` on the native Prisma client. Live indexer calls both. | No write. Planning is read-only. | Required. Writer mutation revoked. `SELECT` remains. |
| `DiscoverySwapReceipt` | Live window `applyDiscoveryReceipts(tx, …)` writes on `pairfi_discovery`. `persistSwaps` uses the native client. Rewind deletes receipts on the native client. | No write. Swap identity is `DiscoveredSwap`. | Required. Writer mutation revoked. `SELECT` remains. |
| `DiscoveryHistoryGap` | Live window reads gaps on the discovery transaction. Rewind upserts and deletes gaps on the native client. | No write. | Required. Writer mutation revoked. `SELECT` remains. |
| `DiscoveryCoverageSpan` | Startup `CREATE TABLE IF NOT EXISTS`, then `INSERT`/`UPDATE` after each window and on rewind. Those statements use the native client. Record failures are logged and ignored. | No write. Fence SQL revokes mutation. | Required. Writer mutation revoked. `SELECT` remains. |
| `CanonicalBlock` | Live window inserts identity columns without `blockTimestamp`. Rewind deletes on the native client. | Fenced insert includes `blockTimestamp`. Rewind deletes inside the fence transaction. | Required. Deferred commit trigger. |
| `HistoricalV2Event` / `HistoricalV2MetricBucket` | Absent from that tree. December 22, 2026 production applies created both tables. | Replay and metrics writers insert and delete after those tables exist. | Required after the V2 files. Deferred commit trigger. |
| Catalog, swaps, candles, metrics, liquidity, checkpoints, `discovery_writer_fence` | Writes catalog and checkpoints on the discovery client with no writer lock and no fence row. Also upserts `chain-head` through the native client. | Same catalog tables, plus fence claim, all inside the writer lock. | Fenced, except retained coverage. |

## Compatibility

The earlier writer cannot run with the applied permission revocations and commit-fence triggers.

- A live window that stores raw swaps calls `applyDiscoveryReceipts` on the discovery transaction. After the revoke, that insert is `permission denied`.
- Catalog, swap, candle, metric, liquidity, checkpoint, and `CanonicalBlock` commits do not hold `(4663, 910001)`. After the deferred trigger is installed, those commits fail.
- The earlier process never claims `discovery_writer_fence`, so it cannot satisfy the consolidated fence row either.
- `ensureCoverageTable` needs `CREATE` on `public`. The recorded fence already requires `discovery_writer` to lack that privilege. If the live process uses `discovery_writer`, coverage DDL already fails. If it uses a different role, that role is unresolved production evidence.
- Native-client writes do not make the earlier writer compatible. The live discovery path still writes receipts and unfenced catalog rows on `pairfi_discovery`.

The consolidated writer matches the proposed grants: it mutates the fenced tables and does not mutate the retained tables.

## Coexistence

The two writers cannot coexist safely.

Advisory lock `(4663, 910001)` excludes a second consolidated writer. The earlier writer never takes that lock, so the lock does not exclude it. The per-cursor `hashtext` lock does not serialize the two processes across catalog writes, coverage, recovery, or checkpoints.

The December 22, 2026 commit-fence apply installed the deferred triggers and retained-table revokes. An earlier writer that still starts can fail at `COMMIT`, or fail earlier on a retained-table revoke. That is a crash loop, not shared ownership.

`publishDiscoveryHead` and recovery-store on the earlier tree use the native client. That split does not create a safe second owner of `pairfi_discovery`.

## Required fail-closed sequence

Do not apply any file in this list until its own approval. Do not turn the activation flags on in this sequence.

1. Identify the installed writer before touching the database. Record the host, process manager, restart policy, command line, working directory, git commit or `writer.mjs` checksum, and database role in `DISCOVERY_DATABASE_URL`. Stop if the artifact cannot be named.
2. Disable restart for every Discovery writer unit, including `pnpm discovery:indexer`, backfill, shard, replay, historical-metrics, and any `writer.mjs` service. A stopped process with restart still enabled is not stopped.
3. Stop the running writer. Confirm no Discovery writer process remains. Confirm `pg_stat_activity` has no session whose `application_name` is `dexomo-discovery-writer-lock`, and that no session holds advisory lock `(4663, 910001)`.
4. Take a restorable backup of `pairfi_discovery` and rehearse restore on a disposable copy. Record the backup identity.
5. Run the read-only catalog checks below. Stop on any mismatch.
6. Apply the ordered SQL only while no writer is running: timestamp, V2 history, V2 metrics, then commit fence. Each file is its own approval.
7. Verify the fence: required tables have the deferred trigger; retained tables are `SELECT` only for `discovery_writer`; no unreviewed public table exists; `discovery_writer` still cannot disable triggers.
8. Verify the only artifact that could later run is the consolidated writer, and that its mutation paths match the grants. The earlier `tsx indexer/discovery/index.ts` tree must remain unstartable.
9. Leave `WRITER_FENCING_MIGRATION_APPLIED`, `WRITER_COMMIT_FENCE_MIGRATION_APPLIED`, and `LIVE_PRODUCTION_ACTIVATION_APPROVED` false. Starting either writer is a separate approval after this sequence.

If any step fails, keep every writer stopped. Do not re-enable the earlier restart policy.

## Migration order

Do not run `docs/discovery/discovery-canonical-block-v1.sql` on `pairfi_discovery`. It refuses that database. Saved evidence says `CanonicalBlock` already exists.

1. `docs/discovery/discovery-writer-fence-v1.sql` is already recorded as applied on December 16, 2026. Reapply only if `discovery_writer_fence` is absent. `DiscoveryCoverageSpan` must already match that file.
2. `docs/discovery/discovery-canonical-timestamp-v1.sql` adds nullable `blockTimestamp TIMESTAMP(3)` to the existing table. It does not create `CanonicalBlock` and does not change existing hashes. Saved production evidence already records that column as present and nullable. A later read-only inspection must confirm `timestamp(3)`, nullable, and no default before any apply. If that definition already matches, do not treat a blind reapply as the first action. The SQL itself skips `ADD COLUMN` only after that matching definition is confirmed.
3. `docs/discovery/discovery-v2-history-v1-production.sql` creates `HistoricalV2Event`.
4. `docs/discovery/discovery-v2-metrics-v1-production.sql` creates `HistoricalV2MetricBucket`.
5. `docs/discovery/discovery-writer-commit-fence-v1-production.sql` attaches the deferred trigger to the active writer tables and applies the reviewed retained-table privilege policy.

The writer process does not execute these files. `bootDiscoveryWriter` throws before it opens a database or an RPC client.

## Production catalog used by this review

Current production catalog after the December 22, 2026 applies: database `pairfi_discovery`, PostgreSQL 16.16. The public catalog has 17 tables, including `HistoricalV2Event` and `HistoricalV2MetricBucket`. Every existing public table is owned by `discovery_migrator`. Thirteen deferred commit-fence triggers are installed on the required writer tables. `discovery_writer` is not a member of `discovery_migrator` and has no `TRIGGER` privilege. Retained tables are `SELECT`-only for `discovery_writer`.

The 17 public tables after those applies are:

`discovery_writer_fence`, `DiscoveryIndexerState`, `DiscoveryMetricCursor`, `CanonicalBlock`, `DiscoveredMarket`, `DiscoveredAsset`, `DiscoveredSwap`, `DiscoveredCandle`, `DiscoveryMetricBucket`, `LiquiditySnapshot`, `MarketVenue`, `DiscoveryCoverageSpan`, `CanonicalRecovery`, `DiscoveryHistoryGap`, `DiscoverySwapReceipt`, `HistoricalV2Event`, `HistoricalV2MetricBucket`.

`discovery_writer` has `SELECT` only on `DiscoveryCoverageSpan`, `CanonicalRecovery`, `DiscoveryHistoryGap`, and `DiscoverySwapReceipt`.

The December 21, 2026 inspection recorded a 15-table catalog in which `HistoricalV2Event` and `HistoricalV2MetricBucket` were absent, no noninternal triggers were installed, and `discovery_writer` still had `SELECT`, `INSERT`, `UPDATE`, and `DELETE` on the retained tables. Those December 21 findings are historical and were superseded by the December 22, 2026 applies.

## Table classifications

This release-candidate writer has no Prisma model and no SQL or Prisma write path for the three additional tables. `prisma/schema.prisma` does not declare them. `lib/discovery/persist.ts`, `lib/discovery/live-storage.ts`, `lib/discovery/canonical-rewind.ts`, `lib/discovery/storage.ts`, and `lib/discovery/canonical-recovery.ts` do not insert, update, or delete them. Legacy recovery planning in this tree is read-only.

| Table | Classification | Runtime writer on this branch | Commit-fence policy |
| --- | --- | --- | --- |
| `CanonicalRecovery` | Recovery state. Earlier lineage stores an operator halt when a reorg exceeds the automatic ancestor window. | No write path | Required present. Writer mutation revoked. `SELECT` remains. No trigger. |
| `DiscoverySwapReceipt` | Authoritative Discovery state in the earlier lineage. It records swap identity after the trade counter is applied and survives raw-swap retention. | No write path. This writer counts `DiscoveredSwap` rows. | Required present. Writer mutation revoked. `SELECT` remains. No trigger. |
| `DiscoveryHistoryGap` | Serving and coverage state in the earlier lineage, also read as diagnostic history. It marks candle or market-state ranges that must not be served as canonical. | No write path | Required present. Writer mutation revoked. `SELECT` remains. No trigger. |

## Commit-fence tables

Required, and the migration aborts if one is missing:

`discovery_writer_fence`, `DiscoveryIndexerState`, `DiscoveryMetricCursor`, `CanonicalBlock`, `HistoricalV2Event`, `HistoricalV2MetricBucket`, `DiscoveredMarket`, `DiscoveredAsset`, `DiscoveredSwap`, `DiscoveredCandle`, `DiscoveryMetricBucket`, `LiquiditySnapshot`, `MarketVenue`.

Fenced only when already present. Absence does not fail this rollout. `CONTRACT_DISCOVERY_INDEXER_ENABLED` stays false:

`DiscoveredContract`, `ContractDiscoveryHeader`, `ContractDiscoveryCursor`.

Required retained tables. The runtime writer does not change them. The commit-fence migration does not add a trigger. It revokes `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `TRIGGER`, and `REFERENCES` from `discovery_writer` and from `PUBLIC`, and requires `SELECT` to remain:

`DiscoveryCoverageSpan`, `CanonicalRecovery`, `DiscoveryHistoryGap`, `DiscoverySwapReceipt`.

The fence verify file still describes the privileges from immediately after `discovery-writer-fence-v1.sql`. Run that verify before this revoke.

Any other public ordinary or partitioned table is unreviewed. The migration aborts. A new writer table is not accepted until this file is edited and applied again.

## SHA-256

| File | SHA-256 |
| --- | --- |
| `docs/discovery/discovery-writer-fence-v1.sql` | `d484c400ad46962e0bf6094d08b60236c6b4b635ed68c21e544686b13ae39c88` |
| `docs/discovery/discovery-canonical-block-v1.sql` | `92a50d57a3a1928c36df834bc505aa66a6376bbba24246b262df9791b33b851c` |
| `docs/discovery/discovery-canonical-timestamp-v1.sql` | `7915fdaf0c95feeea8a83da4aec8554bd162adc68f4fcab6719e595606154271` |
| `docs/discovery/discovery-v2-history-v1-production.sql` | `9771257af3a16c3c5ecb5937799b6348362f07db7f01bd9958a60b06f3c51316` |
| `docs/discovery/discovery-v2-metrics-v1-production.sql` | `61be0de614e81230241ba7e5e4ab7f62cf921e61fc4426832abe0e6c266dd443` |
| `docs/discovery/discovery-writer-commit-fence-v1-production.sql` | `5eadd751fbdf80409d22a4d9ba60d8e9e0e9c7b17ba9cd215bcbedc3e5ea7a0d` |

The fence and disposable canonical checksums match the earlier preflight pins. Those files were not edited.

## Verified on disposable PostgreSQL 16

Local PostgreSQL was 16.15. Production evidence names 16.16. Both are PostgreSQL 16. The migration accepts `server_version_num` from 160000 inclusive to 170000 exclusive.

`scripts/validate-discovery-release-sequence.ts` used `127.0.0.1:55465`, database name `pairfi_discovery`, and removed the cluster. The fixture reproduced the 15-table production catalog, including `CanonicalRecovery`, `DiscoveryHistoryGap`, and `DiscoverySwapReceipt`, with writer `SELECT`, `INSERT`, `UPDATE`, and `DELETE` on those three tables. The fixture `CanonicalBlock` had only the recorded identity columns, the primary key `(projector, chainId, number)`, and the `(projector, chainId, hash)` index. It had no `blockTimestamp` and no invented check constraints. `HistoricalV2Event` and `HistoricalV2MetricBucket` were absent until the V2 files ran.

Verified:

- The fixture catalog contained 15 public tables before the V2 files.
- `discovery-canonical-block-v1.sql` refuses `pairfi_discovery`.
- The timestamp migration adds `timestamp(3)` null, with no default, and leaves the existing hash and parent hash unchanged. The stored timestamp stays null.
- History and metrics production SQL then commit, in that order.
- Commit-fence SQL commits while `DiscoveredContract` is absent. A later apply fences that table when it exists.
- `discovery_writer` keeps `SELECT` on `DiscoveryCoverageSpan`, `CanonicalRecovery`, `DiscoveryHistoryGap`, and `DiscoverySwapReceipt`, and loses `INSERT`, `UPDATE`, and `DELETE`. An insert into each retained table is rejected. Those tables have no noninternal trigger.
- The writer cannot `SET ROLE discovery_migrator` and cannot disable the commit trigger.
- Writer startup still creates no `dexomo-discovery-writer-lock` session.
- With the trigger installed, epochs advance 1, 2, and 3. A stale epoch is rejected. Killing the lock backend before `COMMIT` leaves the new swap uncommitted.
- The writer insert into `CanonicalBlock` includes `blockTimestamp` and commits only while that backend holds advisory lock `(4663, 910001)`.
- A `discovery_writer` session that inserts `DiscoveredSwap` without that lock cannot commit.

`scripts/validate-discovery-commit-fence-migration.ts` also passed: a missing required table aborts, a missing `CanonicalRecovery` aborts, an unreviewed public table aborts, and a present `DiscoveredContract` is fenced on a second apply. Offline writer reliability passed. `tsc --noEmit` passed. `validate-discovery-preflight`, `validate-discovery-v2-schema`, `validate-discovery-write-fence`, `validate-discovery-writer-startup`, `validate-discovery-canonical`, and `validate-discovery-writer-lineage` passed.

This offline reconciliation re-ran those disposable proofs on local PostgreSQL 16.15. The commit-fence cluster used port 55464. The release-sequence cluster used port 55465. `validate-discovery-v2-schema` used port 55451. `validate-discovery-canonical-pg` used port 55433. Each cluster was removed. Port 5432 was not used. `validate-historical-coverage` had three stale source assertions against the current live-store injection, checkpoint helper, and public V1 home route. Those assertions were updated to the current sources. The coverage validator then passed. At that time the packaging validator refused a release build of the then-dirty tree and built an inert development bundle only. That development artifact is not a release artifact.

## Read-only production inspection, December 21, 2026

These notes are the December 21, 2026 inspection record. They are historical. The December 22, 2026 history, metrics, and commit-fence applies superseded the catalog inventory, V2 table absence, retained-table grants, and trigger findings recorded here.

Inspected on host `ip-172-31-31-200`, instance `i-0bdcb6a09bc045af1`, public IPv4 `13.235.216.0`. PostgreSQL sessions used `BEGIN READ ONLY`. No writer was started, stopped, enabled, or disabled. No migration was applied. No backup was created, downloaded, or restored.

### Installed writer

No Discovery writer process is running. systemd is the process manager. There is no writer unit, no writer timer, and no writer crontab. `pm2` and Docker are absent. The running PairFi units are the Discovery API and two tunnels. Those units are not writers.

Installed writer artifacts are inert packaged bundles under `/opt/pairfi-discovery-writer/releases/`. There is no `current` symlink. Files are root-owned and mode `0444`.

| Commit | `writer.mjs` SHA-256 | Manifest |
| --- | --- | --- |
| `06a2d01c2f9e54c4d4bd6e7a494bd988dc7a2f68` | `4e965d9bdbf20229fa9f9d00bba52d7d9ab85967609e511a45caf55781e49fa6` | Absent |
| `c31abe1ae2b1061b49b01cd0cb6c7ebbc35a741b` | `f10a6d6ae8ae5f6f25d6ec740bec6bd6f0d303455ae28f7ad37e124aab0a2ae2` | inert activation-candidate, `restartPolicy=None`, `systemdUnit=None`, flags false |
| `b3f07932f82cce9da7e47e0162d82cab7c587746` | `539595447661d00027ad9d7a47e24d8ce36573678f474134276d6bf0be0b4818` | same inert flags; newest by mtime |

All three commits are ancestors of consolidation `330ce5b` and are not ancestors of terminal-markets `b23537b`. The installed bundles contain `bootDiscoveryWriter`, advisory lock `910001`, and fence role `discovery-4663`. They do not contain `HistoricalV2Event`, `applyDiscoveryReceipts`, or `ensureCoverageTable`. They are the fenced pre-V2 lineage, not the earlier `tsx` writer and not the current consolidation V2 writer.

The live Discovery API uses OS user `pairfi-discovery-api` and database role `discovery_reader` on `pairfi_discovery`. No writer database role is currently in use.

Point-in-time absence of a writer process is not proof that an operator cannot start one of the installed bundles later.

### Catalog

Database `pairfi_discovery`, PostgreSQL `16.16`, `server_version_num` 160016, `archive_mode=off`. The inspection used the local socket, so `inet_server_port()` was empty; `SHOW port` returned 5432 and `listen_addresses` is `localhost`.

Roles `discovery_migrator`, `discovery_writer`, and `discovery_reader` can log in and are not superuser, replication, or bypassrls. There are no role memberships. `discovery_writer` is not a member of `discovery_migrator` and has no `CREATE` on `public`.

The public ordinary table inventory on December 21, 2026 was the 15-table catalog. Every one of those tables is owned by `discovery_migrator`. `HistoricalV2Event`, `HistoricalV2MetricBucket`, `DiscoveredContract`, `ContractDiscoveryHeader`, and `ContractDiscoveryCursor` were absent on that date. `DiscoveryMetricBucket` and `DiscoveryMetricCursor` were present. Those V2 table-absence findings were superseded by the December 22, 2026 applies.

`CanonicalBlock` columns are `projector text`, `chainId integer`, `number bigint`, `hash text`, `parentHash text`, all not null, plus `blockTimestamp timestamp(3)` nullable with no default. The only constraint is primary key `(projector, chainId, number)`. The hash index is `CanonicalBlock_projector_chainId_hash_idx`. There are 219,026 canonical rows and 0 stamped timestamps.

`discovery_writer_fence` comment is `discovery_writer_fence_v1`. Seed row: chain 4663, role `discovery-4663`, epoch 0, `owner_pid` 0, `claimed_at` `2026-12-16 04:32:31.49366+00`.

Counts: coverage 1,945, coverage hash `7d774a80104afa8f5816424411a136c8`, `CanonicalRecovery` 0, `DiscoveryHistoryGap` 0, `DiscoverySwapReceipt` 34,776, `DiscoveryMetricBucket` 241, `DiscoveredSwap` 32,373. Checkpoints remain `4663:chain-head` 122049283, `4663:uniswap-v2` 122046236, and `4663:uniswap-v4` 121787235, last updated November 24, 2026.

On December 21, 2026, `discovery_writer` still had `SELECT`, `INSERT`, `UPDATE`, and `DELETE` on `DiscoveryCoverageSpan`, `CanonicalRecovery`, `DiscoveryHistoryGap`, and `DiscoverySwapReceipt`. It had `SELECT`, `INSERT`, and `UPDATE` on `discovery_writer_fence`, and no `TRIGGER` on `CanonicalBlock`. `discovery_reader` had `SELECT` on the 14 catalog tables other than the fence. No noninternal trigger was installed. Those grant and trigger findings were superseded by the December 22, 2026 commit-fence apply.

The only `pairfi_discovery` session at inspection time was the read-only `postgres`/`psql` inspection. No advisory lock holder existed for `(4663, 910001)`. That is a point-in-time observation.

### Migration classification from this catalog

- `discovery-writer-fence-v1.sql`: already applied. Do not reapply.
- `discovery-canonical-timestamp-v1.sql`: the matching column is already present. Do not treat a blind reapply as the first action. The SQL skips `ADD COLUMN` only after that matching definition is confirmed.
- `discovery-v2-history-v1-production.sql`: required on December 21, 2026 because `HistoricalV2Event` was absent. The December 22, 2026 history apply later created that table.
- `discovery-v2-metrics-v1-production.sql`: required after history. `HistoricalV2MetricBucket` was absent on December 21, 2026. The December 22, 2026 metrics apply later created that table.
- `discovery-writer-commit-fence-v1-production.sql`: required after the V2 tables exist. On December 21, 2026 it was blocked by the absent V2 tables, and the retained-table revoke had not been applied. The December 22, 2026 commit-fence apply later attached the deferred triggers and retained-table revokes.

The installed fenced bundles do not contain the earlier retained-table write paths. On December 21, 2026 the grants would still have let a started `discovery_writer` session mutate those tables until the commit-fence file ran. The earlier terminal-markets writer is not installed on this host.

### Backup evidence from this inspection

Local file `/var/backups/dexomo-discovery/pairfi_discovery_pre_v2_history_20261218T045807Z.dump` is 17,372,435 bytes and SHA-256 `47382855a0de8801b47e3ba34e0aca862aabf77a4a86e2acb0147fcb13979126`.

Leftover database `dexomo_restore_v2_20261218` still existed on December 21, 2026. Its 15-table inventory, checkpoints, and compared row counts matched `pairfi_discovery` on that date. That leftover restore catalog was later superseded by the December 22, 2026 applies. That was a read of the leftover restore database, not a new restore.

The instance metadata IAM endpoint returned HTTP 404. Host `aws sts get-caller-identity` returned `NoCredentials`. S3 version, size, and encryption were not re-read in this inspection. The December 18 handover note that the original inline IAM policy still needs restore is historical documentation. The currently verified infrastructure state is: no instance profile, and no host AWS credentials.

`DiscoveryMetricCursor` is a stated V2 prerequisite. `DiscoveryMetricBucket` is created by `prisma/migrations/20260922170000_discovery_storage/migration.sql`.

## Read-only backup and IAM confirmation, December 22, 2026

This pass reconfirmed host identity `i-0bdcb6a09bc045af1` / `13.235.216.0` and hashed the existing local dump only. The local file is still 17,372,435 bytes and SHA-256 `47382855a0de8801b47e3ba34e0aca862aabf77a4a86e2acb0147fcb13979126`. No dump was created, downloaded, or restored.

Current instance-profile state: IMDS `/latest/meta-data/iam/info` and `/latest/meta-data/iam/security-credentials/` both returned HTTP 404. The instance currently has no IAM instance profile.

Current AWS API access: the local workstation has no AWS CLI, no `~/.aws`, and no AWS environment credentials. The host AWS CLI is present. `aws configure list` shows profile, access key, and secret key unset; region `ap-south-1` comes from IMDS. `/home/ubuntu/.aws` contains only a CLI cache directory and no `config` or `credentials` file. `aws sts get-caller-identity` and `aws s3api head-object` both returned `NoCredentials`. No AWS MCP or other authorized metadata client was available in this session.

S3 object key, version, size, encryption, and object checksum were not re-read. The recorded values remain historical operator records: version `duEtrwaq_vNQhO1aQ3zQrhwdmF9rTKhA`, size 17,372,435 bytes, SHA-256 `47382855a0de8801b47e3ba34e0aca862aabf77a4a86e2acb0147fcb13979126`.

The original inline IAM policy could not be listed. Confirming that policy requires IAM or EC2 describe access, which this session does not have. The December 18 handover note that the temporary role was detached and the original inline policy still needs restore remains historical documentation. The currently verified infrastructure state is: no instance profile, no host or local AWS credentials, and no current S3 or IAM API read.

This confirmation is blocked until existing authorized read-only AWS metadata access is available. Do not attach a role, restore a policy, or invent credentials to unblock it.

## Operator Console backup and IAM reconciliation, December 22, 2026

Programmatic AWS access remained unavailable. The operator inspected the AWS Console and supplied the evidence below. No AWS setting was changed. This reconciliation did not download the object, restore it, or attach a role.

### S3

The Console confirmed bucket `dexomo-discovery-backup-2026` in `ap-south-1`, object `ec2/i-0bdcb6a09bc045af1/pairfi_discovery_pre_v2_history_20261218T045807Z.dump`.

| Item | Operator Console | Existing record |
| --- | --- | --- |
| Object exists | Yes | Recorded S3 key |
| Last modified | December 18, 2026, 11:56:28 UTC+05:00 | Local dump mtime December 18, 2026, 04:58 UTC |
| Displayed size | 16.6 MB | 17,372,435 bytes = 16.57 MiB, which the Console rounds to 16.6 MB |
| Exact byte count | Not displayed | 17,372,435 bytes on the local dump |
| Storage class | Standard | Not previously recorded |
| Encryption | SSE-S3 | Previously recorded SSE-S3 |
| Checksum | SHA256, full object, Base64 `RzgoVaDeiAG0fjujTgrKhiqr93pKhuKssBR/yxOXkSY=` | Hex `47382855a0de8801b47e3ba34e0aca862aabf77a4a86e2acb0147fcb13979126` |
| Versions | One current version; visible prefix matches `duEtrwaq_vNQhO1aQ3zQrhwdmF9rTKhA` | Recorded version `duEtrwaq_vNQhO1aQ3zQrhwdmF9rTKhA` |
| Full version ID | Truncated in the Console | Full recorded version remains the earlier operator record |

The Base64 checksum decodes to the recorded hexadecimal SHA-256. The local dump hashed on December 21 and December 22 still matches that digest. The leftover restore database `dexomo_restore_v2_20261218` still existed on December 21 and matched current production counts. Production checkpoints were last updated November 24, 2026.

The matching full-object SHA-256, the local dump identity, and the existing restore evidence satisfy the backup identity prerequisite. The truncated version ID and undisplayed exact byte count are Console display limits. They do not require a fresh backup or another restore rehearsal while production row counts and checkpoints remain unchanged.

A fresh backup or additional restore rehearsal is required only if the immediate pre-apply read-only catalog check finds drift from the December 21 catalog, or if a later write lands on `pairfi_discovery`.

### IAM

The Console confirmed role `DexomoDiscoveryBackupUpload` with exactly one customer inline policy, `DexomoDiscoveryBackupUploadPolicy`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ExistingWriterArtifactRead",
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::dexomo-discovery-backup-2026/06a2d01c2f9e54c4d4bd6e7a494bd988dc7a2f68/writer.mjs"
    }
  ]
}
```

Existing records named the role and said the temporary upload role was detached and the original inline policy still needed restore. Those records did not preserve the original policy JSON. The Console policy is the current restricted record: one `s3:GetObject` on the existing `06a2d01` writer artifact, with no upload, delete, or wildcard permission. That matches the restricted posture those records required.

The instance still has no attached instance profile. The role is not attached to `i-0bdcb6a09bc045af1`. IAM restoration is not a SQL migration step. Do not attach this role or change the policy as part of the migration sequence.

## Prepared migration sequence for operator approval

Nothing in this section authorizes an apply. Each SQL file remains its own approval. Repeat the read-only catalog, session, and lock checks immediately before the first apply.

Installed writer handling:

- No Discovery writer process or writer unit was present on December 21.
- There is no writer restart policy to disable.
- Leave the inert bundles under `/opt/pairfi-discovery-writer/releases/` unstarted.
- Do not install a unit, start `writer.mjs`, or retire those files in the migration session.
- The installed bundles are fenced pre-V2 artifacts, not consolidation `330ce5b`. They must remain unstartable through the whole apply.
- The earlier terminal-markets `tsx` writer is not installed on this host and must remain unstartable.

Apply order, only while no writer is running:

1. Do not reapply `docs/discovery/discovery-writer-fence-v1.sql`. The fence is already present.
2. Do not blindly reapply `docs/discovery/discovery-canonical-timestamp-v1.sql`. Run `docs/discovery/discovery-canonical-timestamp-v1-verify.sql` and confirm `timestamp(3)`, nullable, no default. The production column already matched that definition on December 21.
3. `docs/discovery/discovery-v2-history-v1-production.sql` and `docs/discovery/discovery-v2-history-v1-production-verify.sql` completed on December 22, 2026. Do not reapply the history file.
4. `docs/discovery/discovery-v2-metrics-v1-production.sql` and `docs/discovery/discovery-v2-metrics-v1-production-verify.sql` completed on December 22, 2026. Do not reapply the metrics file.
5. `docs/discovery/discovery-writer-commit-fence-v1-production.sql` completed on December 22, 2026. Do not reapply the commit-fence file.
6. Leave `WRITER_FENCING_MIGRATION_APPLIED`, `WRITER_COMMIT_FENCE_MIGRATION_APPLIED`, and `LIVE_PRODUCTION_ACTIVATION_APPROVED` false. Writer startup is a later approval.

Checksums reconfirmed on December 22, 2026 still match the recorded pins.

## V2 history apply attempt, December 22, 2026

The approved history apply did not start. Local checksums still matched: history SQL `9771257af3a16c3c5ecb5937799b6348362f07db7f01bd9958a60b06f3c51316`, history verify `16ab7d858734d1c7c412fbcfda88a8785b1f99815a5af134efa9b365463c38a8`, timestamp SQL `7915fdaf0c95feeea8a83da4aec8554bd162adc68f4fcab6719e595606154271`.

The previously established SSH path to `ubuntu@13.235.216.0` timed out on port 22 at `2026-12-22T05:47Z` and on two later retries. No catalog recheck, timestamp verify, history apply, or history verify ran. `HistoricalV2Event` was not created by this attempt. No writer was started. No activation flag was changed.

Retry this same history apply only after the existing authorized SSH path succeeds again. Do not change security groups, IAM, or host networking from this release sequence.

## V2 history apply, December 22, 2026

The retry succeeded after SSH to `ubuntu@13.235.216.0` was reachable again. Host checksums matched the recorded pins: history SQL `9771257af3a16c3c5ecb5937799b6348362f07db7f01bd9958a60b06f3c51316`, history verify `16ab7d858734d1c7c412fbcfda88a8785b1f99815a5af134efa9b365463c38a8`, timestamp verify `619498aac8158b4dd9e4dbe4ea9bb07304014a09a495142ea20b3f3dd4f00677`.

Pre-apply checks passed. No Discovery writer process or writer unit was present. The three inert bundles under `/opt/pairfi-discovery-writer/releases/` remained unstarted. The public catalog was the 15-table catalog, every table owned by `discovery_migrator`. `CanonicalBlock.blockTimestamp` was `timestamp(3)`, nullable, no default. `HistoricalV2Event` and `HistoricalV2MetricBucket` were absent. The only `pairfi_discovery` session was the inspection `psql`. No session held advisory lock `(4663, 910001)`. Fence epoch was 0 and `owner_pid` was 0. `docs/discovery/discovery-canonical-timestamp-v1-verify.sql` reported 219,026 canonical rows, 0 stamped rows, 1,945 coverage rows, V2 checkpoint 122046236, V4 checkpoint 121787235.

No OS user named `discovery_migrator` exists, local `pg_hba` is peer, and no migrator password file was present. The apply and verify therefore used `sudo -u postgres psql` and `SET ROLE discovery_migrator`. After `SET ROLE`, `current_user` was `discovery_migrator` and that role was not a superuser. No password was retrieved or printed.

`docs/discovery/discovery-v2-history-v1-production.sql` committed as `discovery_migrator` with `application_name=dexomo-v2-history-migration`, `dexomo.v2_history_target=pairfi_discovery`, and `dexomo.v2_history_confirm=apply-v2-history`. `docs/discovery/discovery-v2-history-v1-production-verify.sql` then completed as `discovery_migrator` with `application_name=dexomo-v2-history-verify` and rolled back.

After verify, the public catalog was 16 tables. `HistoricalV2Event` existed and was owned by `discovery_migrator`. `HistoricalV2MetricBucket` remained absent. The metrics file and the commit-fence file were not run. No writer was started. `WRITER_FENCING_MIGRATION_APPLIED`, `WRITER_COMMIT_FENCE_MIGRATION_APPLIED`, and `LIVE_PRODUCTION_ACTIVATION_APPROVED` stayed false.

The next approved step is the metrics apply, then its verify. Do not apply the commit fence in that step.

## V2 metrics apply, December 22, 2026

SSH to `ubuntu@13.235.216.0` succeeded at `2026-12-22T06:09:28Z`. Host checksums matched the recorded pins: metrics SQL `61be0de614e81230241ba7e5e4ab7f62cf921e61fc4426832abe0e6c266dd443`, metrics verify `4857d1fe381f0303742ba2982d089b525123519245d9f1d12c1eb7ffb57dc591`, timestamp verify `619498aac8158b4dd9e4dbe4ea9bb07304014a09a495142ea20b3f3dd4f00677`.

Pre-apply checks passed. No Discovery writer process or writer unit was present. The three inert bundles under `/opt/pairfi-discovery-writer/releases/` remained unstarted. The public catalog was the 16-table catalog, every table owned by `discovery_migrator`. `CanonicalBlock.blockTimestamp` was `timestamp(3)`, nullable, no default. `HistoricalV2Event` existed and was owned by `discovery_migrator`. `HistoricalV2MetricBucket` was absent. The only `pairfi_discovery` session was the inspection `psql`. No session held advisory lock `(4663, 910001)`. Fence epoch was 0 and `owner_pid` was 0. `docs/discovery/discovery-canonical-timestamp-v1-verify.sql` reported 219,026 canonical rows, 0 stamped rows, 1,945 coverage rows, V2 checkpoint 122046236, V4 checkpoint 121787235.

The apply and verify used `sudo -u postgres psql` and `SET ROLE discovery_migrator`. After `SET ROLE`, `current_user` was `discovery_migrator` and that role was not a superuser. No password was retrieved or printed.

`docs/discovery/discovery-v2-metrics-v1-production.sql` committed as `discovery_migrator` with `application_name=dexomo-v2-metrics-migration`, `dexomo.v2_metrics_target=pairfi_discovery`, and `dexomo.v2_metrics_confirm=apply-v2-metrics`. `docs/discovery/discovery-v2-metrics-v1-production-verify.sql` then completed as `discovery_migrator` with `application_name=dexomo-v2-metrics-verify` and rolled back.

After verify, the public catalog was 17 tables. `HistoricalV2Event` and `HistoricalV2MetricBucket` both existed and were owned by `discovery_migrator`. Cursor `4663:uniswap-v2-events-metrics` was absent. No noninternal trigger was installed. The commit-fence file was not run. No writer was started. `WRITER_FENCING_MIGRATION_APPLIED`, `WRITER_COMMIT_FENCE_MIGRATION_APPLIED`, and `LIVE_PRODUCTION_ACTIVATION_APPROVED` stayed false.

The next approved step is the commit-fence apply. Do not start a writer in that step.

## Commit-fence apply, December 22, 2026

SSH to `ubuntu@13.235.216.0` succeeded at `2026-12-22T06:10:49Z`. Host checksums matched the recorded pins: commit-fence SQL `5eadd751fbdf80409d22a4d9ba60d8e9e0e9c7b17ba9cd215bcbedc3e5ea7a0d`, timestamp verify `619498aac8158b4dd9e4dbe4ea9bb07304014a09a495142ea20b3f3dd4f00677`.

Pre-apply checks passed. No Discovery writer process or writer unit was present. The three inert bundles under `/opt/pairfi-discovery-writer/releases/` remained unstarted. The public catalog was the 17-table catalog, every table owned by `discovery_migrator`. No unreviewed public table was present. `CanonicalBlock.blockTimestamp` was `timestamp(3)`, nullable, no default. `HistoricalV2Event` and `HistoricalV2MetricBucket` both existed. No noninternal trigger was installed. The only `pairfi_discovery` session was the inspection `psql`. No session held advisory lock `(4663, 910001)`. Fence epoch was 0 and `owner_pid` was 0. `docs/discovery/discovery-canonical-timestamp-v1-verify.sql` reported 219,026 canonical rows, 0 stamped rows, 1,945 coverage rows, V2 checkpoint 122046236, V4 checkpoint 121787235.

The apply and verify used `sudo -u postgres psql` and `SET ROLE discovery_migrator`. After `SET ROLE`, `current_user` was `discovery_migrator` and that role was not a superuser. No password was retrieved or printed.

`docs/discovery/discovery-writer-commit-fence-v1-production.sql` committed as `discovery_migrator` with `application_name=dexomo-commit-fence-migration`, `dexomo.commit_fence_target=pairfi_discovery`, and `dexomo.commit_fence_confirm=apply-commit-fence-production`. `DROP TRIGGER IF EXISTS` notices were expected because the trigger was absent before this apply.

Read-only verification as `discovery_migrator` then confirmed 13 deferred `dexomo_discovery_commit_fence` triggers on the required writer tables, retained tables `SELECT`-only for `discovery_writer` with no noninternal trigger, no unreviewed public table, `discovery_writer` not a superuser, not a member of `discovery_migrator`, and without `TRIGGER` on `DiscoveredSwap`. `HistoricalV2Event` and `HistoricalV2MetricBucket` still existed. The catalog remained 17 tables. No writer was started. `WRITER_FENCING_MIGRATION_APPLIED`, `WRITER_COMMIT_FENCE_MIGRATION_APPLIED`, and `LIVE_PRODUCTION_ACTIVATION_APPROVED` stayed false.

The next approved step is a read-only post-fence reconciliation of the installed writer artifacts against the new grants. Do not start a writer in that step.

## Post-commit-fence writer reconciliation, December 22, 2026

SSH to `ubuntu@13.235.216.0` succeeded at `2026-12-22T06:14:05Z`. This inspection was read-only. No SQL was applied. No writer was started, stopped, enabled, or disabled.

No Discovery writer process, writer unit, writer timer, or writer crontab was present. `pm2` and Docker were absent. The running PairFi processes remained the Discovery API and two tunnels. The API unit runs as `pairfi-discovery-api` with `Restart=on-failure` and database role `discovery_reader` on `pairfi_discovery`. That unit is not a writer.

Installed writer artifacts remained the three inert bundles under `/opt/pairfi-discovery-writer/releases/`. There is still no `current` symlink. Files remained root-owned and mode `0444`. Checksums matched the December 21, 2026 record:

| Commit | `writer.mjs` SHA-256 | Manifest |
| --- | --- | --- |
| `06a2d01c2f9e54c4d4bd6e7a494bd988dc7a2f68` | `4e965d9bdbf20229fa9f9d00bba52d7d9ab85967609e511a45caf55781e49fa6` | Absent |
| `c31abe1ae2b1061b49b01cd0cb6c7ebbc35a741b` | `f10a6d6ae8ae5f6f25d6ec740bec6bd6f0d303455ae28f7ad37e124aab0a2ae2` | inert, `restartPolicy=None`, `systemdUnit=None`, flags false |
| `b3f07932f82cce9da7e47e0162d82cab7c587746` | `539595447661d00027ad9d7a47e24d8ce36573678f474134276d6bf0be0b4818` | same inert flags; newest by mtime |

None of those bundles contains consolidation commit `330ce5b` or `HistoricalV2Event`. Each contains `bootDiscoveryWriter`, advisory lock `910001`, fence role `discovery-4663`, and the refuse-start string for a false fencing flag. They contain no `INSERT`, `UPDATE`, or `DELETE` against the retained tables. The only `DiscoveryCoverageSpan` string is the fixture `CREATE TABLE IF NOT EXISTS` constant. The earlier terminal-markets `tsx` writer is still not installed. No writer credential file was present. No writer database session was present.

`docs/discovery/discovery-canonical-timestamp-v1-verify.sql` still reported `timestamp(3)`, nullable, no default, 219,026 canonical rows, 0 stamped rows, 1,945 coverage rows, V2 checkpoint 122046236, and V4 checkpoint 121787235. The catalog remained 17 tables owned by `discovery_migrator`. The 13 required writer tables still had deferred trigger `dexomo_discovery_commit_fence`. Retained tables remained `SELECT`-only for `discovery_writer`. No unreviewed public table was present. `discovery_writer` remained unable to disable triggers. Fence epoch remained 0. No session held advisory lock `(4663, 910001)`.

The installed artifacts remain unstarted. With the packaged flags false they refuse before RPC or database open. They are not the consolidation V2 writer and cannot write `HistoricalV2Event` or `HistoricalV2MetricBucket`. They must remain unstarted. `WRITER_FENCING_MIGRATION_APPLIED`, `WRITER_COMMIT_FENCE_MIGRATION_APPLIED`, and `LIVE_PRODUCTION_ACTIVATION_APPROVED` stayed false.

The next approved step is offline inert packaging of the consolidation writer. Do not install that artifact on production and do not start a writer in that step.

## Offline inert packaging, December 22, 2026

Accepted search HEAD remained `c215881f93b30f25c8984fcbf6cd8278c6b1d85e`. Consolidation HEAD remained `330ce5b3feea340522d607f3a8ed3609c045aafe`. The consolidation tree stayed dirty. Uncommitted changes were preserved. No commit, stash, or discard was used to force a clean tree.

`node scripts/discovery-writer/build.mjs` refused: `Refusing to package a Discovery writer release from a dirty working tree.`

`pnpm exec tsx scripts/validate-discovery-writer-packaging.ts` then built a local development artifact only:

- Directory: `.local/discovery-writer/discovery-writer-4663-330ce5b3feea340522d607f3a8ed3609c045aafe+development`
- `writer.mjs` SHA-256: `f50f17058afa97b7a92f72e0f858415d86a9264ea1ae9f39042e94001788e6db`
- Bytes: 6,434,749
- Manifest: `development=true`, `release=false`, `inert=true`, `indexingEnabled=false`, `deployable=false`, flags false, `systemdUnit=null`, `restartPolicy=null`
- Bundle contains `bootDiscoveryWriter`, advisory lock `910001`, fence role `discovery-4663`, `HistoricalV2Event`, `HistoricalV2MetricBucket`, and the false-flag refusals
- Local start under the packaging deny-network preload exited 1 before any socket

This development artifact is gitignored, is not a release artifact, and was not copied to production.

Later local commits `10fd768` and `7532034` recorded the reviewed files and excluded the protected filename from git status. Commit `5df62c5` then reconciled this manifest. Working tree porcelain was clean at `5df62c5`. The dirty-tree refusal was no longer the current blocker. The clean-tree release artifact recorded in the next section was then built. Commit `39c944f` later recorded that `5df62c5` identity and moved HEAD. The protected filename must not be opened, printed, staged, copied, or deleted.

## Clean-tree inert release packaging, December 22, 2026

These notes are the `5df62c5` packaging record. They are historical. Commit `39c944fd12a2427da8636c9e66e3ba78809e5208` later recorded this identity and moved HEAD, so this artifact is no longer the current HEAD identity.

Accepted search HEAD remained `c215881f93b30f25c8984fcbf6cd8278c6b1d85e`. Consolidation HEAD was `5df62c5a51acccabd2755218b1dd3052a103a317`. Working tree porcelain was empty. `node scripts/discovery-writer/build.mjs` ran with no `--development`, `--dirty`, or `--activation-candidate` flag.

Verified local release artifact, gitignored under `.local/discovery-writer/`:

- Directory: `.local/discovery-writer/discovery-writer-4663-5df62c5a51acccabd2755218b1dd3052a103a317`
- `gitCommit`: `5df62c5a51acccabd2755218b1dd3052a103a317`
- `writer.mjs` SHA-256: `f50f17058afa97b7a92f72e0f858415d86a9264ea1ae9f39042e94001788e6db`
- Bytes: 6,434,749
- `manifest.json` SHA-256: `a26509b935ad88655a1468417be2371050f6d6d5e173c29254e121998ed2f5f2`
- Manifest: `kind=inert-release`, `release=true`, `development=false`, `dirty=false`, `inert=true`, `activationCandidate=false`, `deployable=false`, `indexingEnabled=false`, `writerFencingMigrationApplied=false`, `liveProductionActivationApproved=false`, `systemdUnit=null`, `restartPolicy=null`
- Packaging validator: `PASS discovery writer package is inert (6434749 bytes, f50f17058afa97b7a92f72e0f858415d86a9264ea1ae9f39042e94001788e6db)`
- Bundle contains `bootDiscoveryWriter`, advisory lock `910001`, fence role `discovery-4663`, `HistoricalV2Event`, `HistoricalV2MetricBucket`, and the false-flag refusals
- Bundle does not contain `applyDiscoveryReceipts` or `ensureCoverageTable`

The 12 offline/disposable validation checks passed at this commit: writer lineage, writer startup, writer controls, `tsc --noEmit`, historical coverage, write fence, writer reliability, commit-fence migration, release sequence, V2 schema, canonical PostgreSQL, and activation readiness. Those proofs used disposable local PostgreSQL and did not use port 5432 or production. Flags remained false. The commit-fence SQL checksum remained `5eadd751fbdf80409d22a4d9ba60d8e9e0e9c7b17ba9cd215bcbedc3e5ea7a0d`.

This `5df62c5` release artifact is gitignored, inert, and undeployable. It was not copied to production. No writer was started. `WRITER_FENCING_MIGRATION_APPLIED`, `WRITER_COMMIT_FENCE_MIGRATION_APPLIED`, `LIVE_PRODUCTION_ACTIVATION_APPROVED`, `CONTRACT_SEARCH_READER_CONFIGURED`, `CONTRACT_DISCOVERY_INDEXER_ENABLED`, and `DISCOVERY_HEAD_PUBLICATION_ENABLED` stayed false. `DISCOVERY_CA_CHAIN_LOOKUP` stayed disabled. Trading stayed disabled. This is not a deployment approval. Installing this artifact, retiring the existing production bundles, starting a writer, or turning any activation flag on each requires a separate operator approval.

## Clean-tree inert release packaging at `39c944f`, December 22, 2026

Accepted search HEAD remained `c215881f93b30f25c8984fcbf6cd8278c6b1d85e`. Consolidation HEAD was `39c944fd12a2427da8636c9e66e3ba78809e5208`. That commit recorded the previous `5df62c5` artifact identity and changed only `docs/discovery/discovery-release-candidate-manifest.md`. Working tree porcelain was empty. Because `scripts/discovery-writer/build.mjs` binds `gitCommit` and the artifact directory to `git rev-parse HEAD`, the `5df62c5` artifact was no longer the current HEAD identity. `node scripts/discovery-writer/build.mjs` ran with no `--development`, `--dirty`, or `--activation-candidate` flag.

Verified local release artifact, gitignored under `.local/discovery-writer/`:

- Directory: `.local/discovery-writer/discovery-writer-4663-39c944fd12a2427da8636c9e66e3ba78809e5208`
- `gitCommit`: `39c944fd12a2427da8636c9e66e3ba78809e5208`
- `writer.mjs` SHA-256: `f50f17058afa97b7a92f72e0f858415d86a9264ea1ae9f39042e94001788e6db`
- Bytes: 6,434,749
- `manifest.json` SHA-256: `120989d666539df1223e6676fca89c931f5d53f717e4665899d474073df36020`
- Manifest: `kind=inert-release`, `release=true`, `development=false`, `dirty=false`, `inert=true`, `activationCandidate=false`, `deployable=false`, `indexingEnabled=false`, `writerFencingMigrationApplied=false`, `liveProductionActivationApproved=false`, `systemdUnit=null`, `restartPolicy=null`
- Packaging validator: `PASS discovery writer package is inert (6434749 bytes, f50f17058afa97b7a92f72e0f858415d86a9264ea1ae9f39042e94001788e6db)`
- Bundle contains `bootDiscoveryWriter`, advisory lock `910001`, fence role `discovery-4663`, `HistoricalV2Event`, `HistoricalV2MetricBucket`, and the false-flag refusals
- Bundle does not contain `applyDiscoveryReceipts` or `ensureCoverageTable`

`writer.mjs` bytes match the `5df62c5` package. `manifest.json` differs because it records the `39c944f` git commit. Flags remained false. The commit-fence SQL checksum remained `5eadd751fbdf80409d22a4d9ba60d8e9e0e9c7b17ba9cd215bcbedc3e5ea7a0d`.

This release artifact is gitignored, inert, and undeployable. It was not copied to production. No writer was started. `WRITER_FENCING_MIGRATION_APPLIED`, `WRITER_COMMIT_FENCE_MIGRATION_APPLIED`, `LIVE_PRODUCTION_ACTIVATION_APPROVED`, `CONTRACT_SEARCH_READER_CONFIGURED`, `CONTRACT_DISCOVERY_INDEXER_ENABLED`, and `DISCOVERY_HEAD_PUBLICATION_ENABLED` stayed false. `DISCOVERY_CA_CHAIN_LOOKUP` stayed disabled. Trading stayed disabled. This is not a deployment approval. Installing this artifact, retiring the existing production bundles, starting a writer, or turning any activation flag on each requires a separate operator approval.

This documentation update records that `39c944f` artifact and is uncommitted. Artifact identity remains bound to git HEAD. Committing this documentation update would move HEAD and require another clean-tree rebuild. `docs/discovery/discovery-writer-packaging-v1.md` and `scripts/discovery-writer/build.mjs` do not define a stop condition that would keep a previous commit's artifact as the current release identity after HEAD changes.

## Local commits

Local commits exist on this branch. Commit `10fd7684cba1b09516c35e530c309d8b507aff76` recorded the seven reviewed files. Commit `7532034b559d5c1859a3ed8722a41b026cae0b55` excluded the protected filename from git status. Commit `5df62c5a51acccabd2755218b1dd3052a103a317` reconciled this manifest after those commits. Commit `39c944fd12a2427da8636c9e66e3ba78809e5208` recorded the verified `5df62c5` inert release artifact identity. Working tree porcelain was clean at `39c944f` before this documentation update. The protected filename was not included.

Included in `10fd768`:

- `docs/discovery/discovery-writer-commit-fence-v1-production.sql` — checksum `5eadd751fbdf80409d22a4d9ba60d8e9e0e9c7b17ba9cd215bcbedc3e5ea7a0d`, matching the file applied to production on December 22, 2026. HEAD no longer has checksum `735b4734fc31b4da7648eb2f472319c2e28bf5e99f53534ee175561b3d80d0fe`.
- `scripts/validate-discovery-commit-fence-migration.ts`
- `scripts/validate-discovery-release-sequence.ts`
- `scripts/validate-discovery-writer-reliability.ts`
- `scripts/validate-historical-coverage.ts`
- `scripts/validate-discovery-writer-lineage.ts`
- `docs/discovery/discovery-release-candidate-manifest.md`

Included in `7532034`:

- `.gitignore` exclusion of the protected filename

Leave `WRITER_FENCING_MIGRATION_APPLIED`, `WRITER_COMMIT_FENCE_MIGRATION_APPLIED`, and `LIVE_PRODUCTION_ACTIVATION_APPROVED` false. A commit does not authorize a production writer install or start. The clean-tree release artifact at `39c944f` exists locally and remains inert and undeployable. The earlier `5df62c5` release artifact remains historical packaging evidence.

## Remaining read-only production checks

The December 21, 2026 inspection ran these checks. Repeat them immediately before any later apply. Do not take a lock and do not call `pg_try_advisory_lock`.

```sql
SELECT current_database(), inet_server_port(), current_setting('server_version_num');
SELECT rolname, rolsuper, rolreplication, rolbypassrls
  FROM pg_roles
  WHERE rolname IN ('discovery_migrator', 'discovery_writer', 'discovery_reader');
SELECT pg_has_role('discovery_writer', 'discovery_migrator', 'member') AS writer_is_migrator;
SELECT has_schema_privilege('discovery_writer', 'public', 'CREATE') AS writer_can_create;
SELECT usename, application_name, state, query_start
  FROM pg_stat_activity
  WHERE datname = 'pairfi_discovery'
  ORDER BY query_start;
SELECT c.relname, pg_get_userbyid(c.relowner) AS owner
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  ORDER BY c.relname;
SELECT pg_get_userbyid(relowner) AS owner
  FROM pg_class WHERE oid = 'public."CanonicalBlock"'::regclass;
SELECT column_name, udt_name, is_nullable, datetime_precision, column_default
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'CanonicalBlock'
  ORDER BY ordinal_position;
SELECT pg_get_constraintdef(oid) FROM pg_constraint
  WHERE conrelid = 'public."CanonicalBlock"'::regclass AND contype = 'p';
SELECT obj_description('public.discovery_writer_fence'::regclass, 'pg_class') AS fence_version;
SELECT count(*) FROM public."DiscoveryCoverageSpan";
SELECT count(*) FROM public."CanonicalRecovery";
SELECT count(*) FROM public."DiscoveryHistoryGap";
SELECT count(*) FROM public."DiscoverySwapReceipt";
SELECT to_regclass('public."DiscoveryMetricBucket"') AS metric_bucket,
       to_regclass('public."DiscoveredContract"') AS contract_table,
       to_regclass('public."HistoricalV2Event"') AS historical_event,
       to_regclass('public."HistoricalV2MetricBucket"') AS historical_bucket,
       to_regclass('public."CanonicalRecovery"') AS canonical_recovery,
       to_regclass('public."DiscoveryHistoryGap"') AS history_gap,
       to_regclass('public."DiscoverySwapReceipt"') AS swap_receipt;
SELECT table_name, privilege_type
  FROM information_schema.role_table_grants
  WHERE grantee = 'discovery_writer'
    AND table_schema = 'public'
    AND table_name IN ('CanonicalRecovery', 'DiscoveryHistoryGap', 'DiscoverySwapReceipt', 'DiscoveryCoverageSpan')
  ORDER BY table_name, privilege_type;
SELECT c.relname, t.tgname
  FROM pg_trigger AS t
  JOIN pg_class AS c ON c.oid = t.tgrelid
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND NOT t.tgisinternal
  ORDER BY c.relname, t.tgname;
SELECT pid, granted FROM pg_locks
  WHERE locktype = 'advisory' AND classid = 4663 AND objid = 910001 AND objsubid = 2;
```

Stop if the installed writer cannot be named, if restart is still enabled, if any Discovery writer session is present, if any existing table is not owned by `discovery_migrator`, if the canonical columns are not the five identity columns plus optional `blockTimestamp timestamp(3)` null, if the fence version comment is not `discovery_writer_fence_v1`, if a writer session holds the advisory lock, if `DiscoveryMetricBucket` is absent, or if `discovery_writer` lacks `SELECT` on a retained table. Before the history apply, stop if the public table list is not the 15-table catalog or if `HistoricalV2Event` or `HistoricalV2MetricBucket` already exists. After the December 22, 2026 history apply, the catalog is those 15 tables plus `HistoricalV2Event`. Before the metrics apply, stop if `HistoricalV2Event` is absent or `HistoricalV2MetricBucket` already exists. After the December 22, 2026 metrics apply, the catalog is those 16 tables plus `HistoricalV2MetricBucket`. Before the commit-fence apply, stop if either V2 table is absent or any noninternal trigger is already installed. After the December 22, 2026 commit-fence apply, the required writer tables carry deferred trigger `dexomo_discovery_commit_fence`, and a later read must confirm those 13 triggers rather than treat them as a stop condition.

The December 21, 2026 live catalog matched the prepared retained-table policy. Those December 21 grant findings were superseded by the December 22, 2026 commit-fence apply. The installed fenced bundles do not write those retained tables. The earlier terminal-markets writer is not installed on this host. A later writer start still requires its own approval. The commit fence is already applied.

## Rollback

Each file is one transaction. A raised error leaves that step uncommitted.

Keep every Discovery writer stopped for the whole rollback. Do not re-enable the earlier indexer restart policy. Do not restore retained-table mutation grants as a shortcut. Do not disable commit-fence triggers in place.

After the timestamp column commits, do not `DROP COLUMN`. Restore the backup taken before that file. WAL archiving was recorded as off.

After history or metrics commits, restore that same backup. Do not drop the new tables in place. Do not start metrics after a failed history file.

After the commit fence commits, restore the backup. Disabling triggers is not the rollback. Restoring writer mutation on the retained tables is not the rollback.

A restored backup returns the pre-migration grants. That restored catalog is compatible with the earlier writer only while every writer remains stopped and a separate review decides which artifact may start.

## Recorded backup identity

Recorded off-instance backup, not re-downloaded in this reconciliation:

| Item | Value |
| --- | --- |
| S3 | `s3://dexomo-discovery-backup-2026/ec2/i-0bdcb6a09bc045af1/pairfi_discovery_pre_v2_history_20261218T045807Z.dump` |
| SHA-256 | `47382855a0de8801b47e3ba34e0aca862aabf77a4a86e2acb0147fcb13979126` |
| S3 version | `duEtrwaq_vNQhO1aQ3zQrhwdmF9rTKhA` |
| Recorded size | 17,372,435 bytes |

The size is from the operator record supplied with the earlier reconciliation. The December 21, 2026 inspection reconfirmed the local dump size and hash, and re-read leftover restore database `dexomo_restore_v2_20261218`. The December 22, 2026 operator Console inspection confirmed the object exists, SSE-S3, Standard storage, one current version whose visible prefix matches the recorded version, and a full-object SHA-256 that decodes to the recorded hexadecimal digest. The Console truncated the full version ID and did not display the exact byte count. Those display limits do not undo the matching checksum.

## Activation blockers

The earlier writer is incompatible with this fence. Coexistence is unsafe. The December 21, 2026 inspection identified inert fenced bundles and found no writer unit. Those December 21 catalog, grant, and table-absence findings were superseded by the December 22, 2026 applies. The December 22, 2026 operator Console evidence confirmed the recorded backup checksum and the restricted inline IAM policy. The December 22, 2026 history apply created `HistoricalV2Event`. The December 22, 2026 metrics apply created `HistoricalV2MetricBucket`. The December 22, 2026 commit-fence apply attached 13 deferred triggers and retained-table revokes. After those applies the production catalog has 17 tables, and retained tables are `SELECT`-only for `discovery_writer`. The December 22, 2026 reconciliation confirmed those grants and found the installed artifacts still inert, unstarted, and not consolidation `330ce5b`. Offline packaging first refused a release build from the then-dirty tree and produced only a local development artifact. That development artifact is not a release artifact. Local commits `10fd768`, `7532034`, and `5df62c5` then recorded the reviewed files and left the working tree clean. A clean-tree release build at `5df62c5a51acccabd2755218b1dd3052a103a317` produced `.local/discovery-writer/discovery-writer-4663-5df62c5a51acccabd2755218b1dd3052a103a317` with `writer.mjs` SHA-256 `f50f17058afa97b7a92f72e0f858415d86a9264ea1ae9f39042e94001788e6db` and 6,434,749 bytes. The packaging validator passed. The 12 offline/disposable validation checks passed at that commit. Commit `39c944fd12a2427da8636c9e66e3ba78809e5208` then recorded that identity and moved HEAD. A clean-tree rebuild at `39c944f` produced `.local/discovery-writer/discovery-writer-4663-39c944fd12a2427da8636c9e66e3ba78809e5208` with the same `writer.mjs` SHA-256 and 6,434,749 bytes, and `manifest.json` SHA-256 `120989d666539df1223e6676fca89c931f5d53f717e4665899d474073df36020`. The packaging validator passed. That artifact remains inert, undeployable, and uncopied to production. Flags remain false. The writer remains unstarted. This documentation update is uncommitted. Committing it would move HEAD and require another clean-tree rebuild. This is not a deployment approval. Do not deploy until that artifact is installed under a separate approval, the installed writer artifacts remain unstarted, and a separate approval turns the writer flags on. The migrator can still disable a trigger. A superuser can set `session_replication_role` to `replica` and skip triggers.
