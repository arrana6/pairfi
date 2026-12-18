# V2 historical migration checklist

This is not approval to connect, apply SQL, package a writer, or start indexing. `WRITER_FENCING_MIGRATION_APPLIED` and `LIVE_PRODUCTION_ACTIVATION_APPROVED` stay false. These files are not Prisma migrations. Do not pass them to `prisma migrate deploy`.

The writer bundle in `docs/discovery/discovery-writer-packaging-v1.md` is a separate inert artifact. Do not build or copy it as part of this migration.

## Files, in order

1. `docs/discovery/discovery-v2-history-v1-production.sql`
2. `docs/discovery/discovery-v2-history-v1-production-verify.sql`
3. `docs/discovery/discovery-v2-metrics-v1-production.sql`
4. `docs/discovery/discovery-v2-metrics-v1-production-verify.sql`

Recovery detail stays in `docs/discovery/discovery-v2-production-recovery.md`. Probe files `discovery-v2-history-v1.sql`, `discovery-v2-metrics-v1.sql`, and `discovery-v2-metrics-v1-rollback.sql` are not this release.

## Prerequisites

- PostgreSQL 16, target database already holding `CanonicalBlock`, `DiscoveryIndexerState`, and `DiscoveryMetricCursor`.
- `HistoricalV2Event` and `HistoricalV2MetricBucket` are absent.
- Session role `discovery_migrator`: not a superuser, `CREATE` on `public`.
- `discovery_writer` and `discovery_reader` exist, are not superusers, and `discovery_writer` is not a member of `discovery_migrator`.
- Discovery writer is stopped. No session holds the chain 4663 writer fence.
- A restorable backup exists, and a restore has been rehearsed on a disposable copy. Record the backup identity.
- History session settings: `application_name=dexomo-v2-history-migration`, `dexomo.v2_history_target` equal to `current_database()`, `dexomo.v2_history_confirm=apply-v2-history`.
- Metrics session settings: `application_name=dexomo-v2-metrics-migration`, `dexomo.v2_metrics_target` equal to the same database, `dexomo.v2_metrics_confirm=apply-v2-metrics`.
- Verify sessions use `dexomo-v2-history-verify` and `dexomo-v2-metrics-verify` with the matching target setting, still as `discovery_migrator`.

## Expected result

- `HistoricalV2Event` and `HistoricalV2MetricBucket` are owned by `discovery_migrator`.
- `discovery_writer` receives `SELECT`, `INSERT`, `UPDATE`, and `DELETE` on those two new tables only. `discovery_reader` receives `SELECT` only.
- No metric cursor `4663:uniswap-v2-events-metrics` is inserted.
- Existing table grants are unchanged. Both activation constants stay false.

## Rollback

Stop if either apply raises, either verify raises, the owner or grants differ, or a metric watermark appears. Restore the backup from the prerequisite step. Do not use the probe rollback, and do not drop the new tables in place. A failed statement aborts only its own transaction. Do not start the metrics file after a failed history file. Do not change activation constants during rollback.
