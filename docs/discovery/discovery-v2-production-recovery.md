# V2 history and metrics production recovery

2026-12-30 note: the line below is historical. `docs/discovery/discovery-v2-history-v1-production.sql` and `docs/discovery/discovery-v2-metrics-v1-production.sql` were applied to `pairfi_discovery` on December 22, 2026. Verified 2026-12-30: `HistoricalV2Event` and `HistoricalV2MetricBucket` are present. The V2/V4 liquidity migration was applied between December 22 and December 30, 2026. Activation flags stay false. This note does not authorize a live apply.

These files are not applied. `WRITER_FENCING_MIGRATION_APPLIED` and `LIVE_PRODUCTION_ACTIVATION_APPROVED` stay false. Do not run the scripts against a live database from this review.

## Order, after a separate approval

1. Stop the discovery writer. Leave both activation constants false.
2. Take a full backup of the target database and confirm it restores on a disposable copy.
3. Confirm `CanonicalBlock`, `DiscoveryIndexerState`, and `DiscoveryMetricCursor` already exist. Do not create them with the probe SQL files.
4. On one session as `discovery_migrator` (non-superuser, `CREATE` on `public`, and not a role that `discovery_writer` belongs to), set `application_name` to `dexomo-v2-history-migration`, `dexomo.v2_history_target` to the exact database name, and `dexomo.v2_history_confirm` to `apply-v2-history`. Run `docs/discovery/discovery-v2-history-v1-production.sql`. It creates `HistoricalV2Event` owned by `discovery_migrator` and grants `discovery_writer` `SELECT`, `INSERT`, `UPDATE`, and `DELETE`, and `discovery_reader` `SELECT`, on that new table only.
5. As the same role, set `application_name` to `dexomo-v2-metrics-migration`, `dexomo.v2_metrics_target` to the same database, and `dexomo.v2_metrics_confirm` to `apply-v2-metrics`. Run `docs/discovery/discovery-v2-metrics-v1-production.sql`. It grants the same privileges on `HistoricalV2MetricBucket` only.
6. As `discovery_migrator`, run the two `*-production-verify.sql` files with their verify application names and the matching target setting. They are read-only and roll back. They check the table shape, the owner, and the new grants.
7. Generate the Prisma client from `prisma/schema.prisma` only after the tables match that schema. Do not point `prisma migrate deploy` at these files until they are copied into a reviewed migration.

The probe files `discovery-v2-history-v1.sql`, `discovery-v2-metrics-v1.sql`, and `discovery-v2-metrics-v1-rollback.sql` refuse every database except `dexomo_probe_v2_history`. They are not the production path.

## If an apply fails or the shape is wrong

Restore the backup taken in step 2. Do not drop `HistoricalV2Event` or `HistoricalV2MetricBucket` on the production database with the probe rollback. That file also deletes only the disposable watermark and cannot run on a `pairfi` database.

A failed statement inside either production file aborts that transaction. A later file is not started. `HistoricalV2Event` is left untouched when the metrics file rolls back.

Neither file inserts `4663:uniswap-v2-events-metrics`. A verify failure that reports that watermark means something other than these files wrote it. Restore the backup rather than deleting the row by hand.

Do not flip the activation constants as part of recovery.
