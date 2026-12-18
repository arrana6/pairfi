# Discovery release-candidate manifest

Not a deployment approval. Nothing here was applied to production.
Reviewed against base `28107fa` on `feat/discovery-consolidation`. This commit is local only and is not a deployment approval.
`WRITER_FENCING_MIGRATION_APPLIED`, `WRITER_COMMIT_FENCE_MIGRATION_APPLIED`, `LIVE_PRODUCTION_ACTIVATION_APPROVED`, and `CONTRACT_SEARCH_READER_CONFIGURED` stay false.

## Migration order

Do not run `docs/discovery/discovery-canonical-block-v1.sql` on `pairfi_discovery`. It refuses that database. Saved evidence says `CanonicalBlock` already exists.

1. `docs/discovery/discovery-writer-fence-v1.sql` is already recorded as applied on December 16, 2026. Reapply only if `discovery_writer_fence_v1` is absent. `DiscoveryCoverageSpan` must already match that file.
2. `docs/discovery/discovery-canonical-timestamp-v1.sql` adds nullable `blockTimestamp TIMESTAMP(3)` to the existing table. It does not create `CanonicalBlock` and does not change existing hashes.
3. `docs/discovery/discovery-v2-history-v1-production.sql` creates `HistoricalV2Event`.
4. `docs/discovery/discovery-v2-metrics-v1-production.sql` creates `HistoricalV2MetricBucket`.
5. `docs/discovery/discovery-writer-commit-fence-v1-production.sql` attaches the deferred trigger to the active writer tables.

The writer process does not execute these files. `bootDiscoveryWriter` throws before it opens a database or an RPC client.

## Commit-fence tables

Required, and the migration aborts if one is missing:

`discovery_writer_fence`, `DiscoveryIndexerState`, `DiscoveryMetricCursor`, `CanonicalBlock`, `HistoricalV2Event`, `HistoricalV2MetricBucket`, `DiscoveredMarket`, `DiscoveredAsset`, `DiscoveredSwap`, `DiscoveredCandle`, `DiscoveryMetricBucket`, `LiquiditySnapshot`, `MarketVenue`.

Fenced only when already present. Absence does not fail this rollout. `CONTRACT_DISCOVERY_INDEXER_ENABLED` stays false:

`DiscoveredContract`, `ContractDiscoveryHeader`, `ContractDiscoveryCursor`.

`DiscoveryCoverageSpan` is not written by any writer statement. The commit-fence migration does not add a trigger. It revokes `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `TRIGGER`, and `REFERENCES` from `discovery_writer` and from `PUBLIC`, and requires `SELECT` to remain. The fence verify file still describes the privileges from immediately after `discovery-writer-fence-v1.sql`. Run that verify before this revoke.

A new writer table is not fenced until this file is edited and applied again.

## SHA-256

| File | SHA-256 |
| --- | --- |
| `docs/discovery/discovery-writer-fence-v1.sql` | `d484c400ad46962e0bf6094d08b60236c6b4b635ed68c21e544686b13ae39c88` |
| `docs/discovery/discovery-canonical-block-v1.sql` | `92a50d57a3a1928c36df834bc505aa66a6376bbba24246b262df9791b33b851c` |
| `docs/discovery/discovery-canonical-timestamp-v1.sql` | `7915fdaf0c95feeea8a83da4aec8554bd162adc68f4fcab6719e595606154271` |
| `docs/discovery/discovery-v2-history-v1-production.sql` | `9771257af3a16c3c5ecb5937799b6348362f07db7f01bd9958a60b06f3c51316` |
| `docs/discovery/discovery-v2-metrics-v1-production.sql` | `61be0de614e81230241ba7e5e4ab7f62cf921e61fc4426832abe0e6c266dd443` |
| `docs/discovery/discovery-writer-commit-fence-v1-production.sql` | `735b4734fc31b4da7648eb2f472319c2e28bf5e99f53534ee175561b3d80d0fe` |

The fence and disposable canonical checksums match the earlier preflight pins. Those files were not edited.

## Verified on disposable PostgreSQL 16

`scripts/validate-discovery-release-sequence.ts` used `127.0.0.1:55465`, database name `pairfi_discovery`, and removed the cluster. The fixture `CanonicalBlock` had only the recorded identity columns, the primary key `(projector, chainId, number)`, and the `(projector, chainId, hash)` index. It had no `blockTimestamp` and no invented check constraints.

Verified:

- `discovery-canonical-block-v1.sql` refuses `pairfi_discovery`.
- The timestamp migration adds `timestamp(3)` null, with no default, and leaves the existing hash and parent hash unchanged. The stored timestamp stays null.
- History and metrics production SQL then commit.
- Commit-fence SQL commits while `DiscoveredContract` is absent. A later apply fences that table when it exists.
- `discovery_writer` keeps `SELECT` on `DiscoveryCoverageSpan` and loses `INSERT`, `UPDATE`, and `DELETE`. An insert is rejected. The writer cannot `SET ROLE discovery_migrator` and cannot disable the commit trigger.
- Writer startup still creates no `dexomo-discovery-writer-lock` session.
- With the trigger installed, epochs advance 1, 2, and 3. A stale epoch is rejected. Killing the lock backend before `COMMIT` leaves the new swap uncommitted.
- The writer insert into `CanonicalBlock` includes `blockTimestamp` and commits only while that backend holds advisory lock `(4663, 910001)`.

`scripts/validate-discovery-commit-fence-migration.ts` also passed: a missing required table aborts, an unrelated table is not fenced, and a present `DiscoveredContract` is fenced on a second apply. Offline writer reliability passed. `tsc --noEmit` passed.

## Assumptions, not live measurements

The December 16, 2026 note says the fence apply left coverage hash `7d774a80104afa8f5816424411a136c8`, 1,945 coverage rows, 219,026 canonical rows, V2 checkpoint `122046236`, and V4 checkpoint `121787235`. This audit did not read production, so those counts were not confirmed again.

`DiscoveryMetricCursor` is a stated V2 prerequisite. `DiscoveryMetricBucket` is created by the same Prisma migration, `prisma/migrations/20260922170000_discovery_storage/migration.sql`. A live row count for the bucket was not in the saved notes. `MarketVenue`, `DiscoveredMarket`, `DiscoveredAsset`, `DiscoveredSwap`, `DiscoveredCandle`, and `LiquiditySnapshot` are in the September 22, 2026 storage measurements or the same discovery migration.

No saved note lists check constraints on `CanonicalBlock`. The fixture did not add any.

## Remaining read-only production checks

Run these on `pairfi_discovery` before any apply. Do not take a lock and do not call `pg_try_advisory_lock`.

```sql
SELECT current_database(), inet_server_port(), current_setting('server_version_num');
SELECT rolname, rolsuper, rolreplication, rolbypassrls
  FROM pg_roles
  WHERE rolname IN ('discovery_migrator', 'discovery_writer', 'discovery_reader');
SELECT pg_has_role('discovery_writer', 'discovery_migrator', 'member') AS writer_is_migrator;
SELECT has_schema_privilege('discovery_writer', 'public', 'CREATE') AS writer_can_create;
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
SELECT to_regclass('public."DiscoveryMetricBucket"') AS metric_bucket,
       to_regclass('public."DiscoveredContract"') AS contract_table,
       to_regclass('public."HistoricalV2Event"') AS historical_event,
       to_regclass('public."HistoricalV2MetricBucket"') AS historical_bucket;
SELECT pid, granted FROM pg_locks
  WHERE locktype = 'advisory' AND classid = 4663 AND objid = 910001 AND objsubid = 2;
```

Stop if the canonical columns are not the five identity columns plus optional `blockTimestamp timestamp(3)` null, if the owner is not `discovery_migrator`, if the fence version comment is not `discovery_writer_fence_v1`, if `HistoricalV2Event` or `HistoricalV2MetricBucket` already exists, if a writer session holds the advisory lock, or if `DiscoveryMetricBucket` is absent.

## Rollback

Each file is one transaction. A raised error leaves that step uncommitted.

After the timestamp column commits, do not `DROP COLUMN`. Restore the backup taken before that file. WAL archiving was recorded as off.

After history or metrics commits, restore that same backup. Do not drop the new tables in place. Do not start metrics after a failed history file.

After the commit fence commits, restore the backup. Disabling triggers is not the rollback.

## Activation blockers

The migration path is validated against the saved `CanonicalBlock` definition and the ordered SQL. It is not validated against the live database. Do not deploy until the read-only checks above match this fixture, a backup restore has been rehearsed, and a separate approval turns the two writer flags on. The migrator can still disable a trigger. A superuser can set `session_replication_role` to `replica` and skip triggers.
