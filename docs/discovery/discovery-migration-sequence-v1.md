# Discovery migration sequence

2026-12-30 note: the "stay unapplied" line below is historical for `docs/discovery/discovery-writer-fence-v1.sql`, which was applied to `pairfi_discovery` on December 16, 2026. `docs/discovery/discovery-canonical-block-v1.sql` remains a disposable-database proof and still refuses `pairfi_discovery`. Later production applies on December 22, 2026 created `HistoricalV2Event` and `HistoricalV2MetricBucket` and attached the commit fence. Verified 2026-12-30: the public schema has 19 tables and 15 deferred commit-fence triggers after the V2/V4 liquidity migration. Activation flags stay false. This note does not authorize a live apply.

Review only. Nothing in this document is authorization to connect, apply SQL, or start the writer.

Both existing artifacts stay unapplied:

- `docs/discovery/discovery-writer-fence-v1.sql` is unchanged. Its checksums stay as approved. `WRITER_FENCING_MIGRATION_APPLIED` stays false.
- `docs/discovery/discovery-canonical-block-v1.sql` stays a disposable-database proof. It still refuses port 5432 and every catalog except `dexomo_canonical_test`. Do not weaken those guards to reach `pairfi_discovery`.

A production canonical migration, when separately approved, must be a new file. It must not edit either artifact above.

## Order

1. Freeze the Discovery writer. Confirm it is not running and that no session holds the chain 4663 advisory lock.
2. Take a restorable backup of `pairfi_discovery` and record the backup identity. Do not continue without it.
3. Apply the writer-fence file first, still as `discovery_migrator`, a non-superuser with `CREATE` on `public`, with `application_name=dexomo-fence-migration`. `discovery_writer` must not be a member of `discovery_migrator`. `DiscoveryCoverageSpan` must already exist and be owned by `discovery_migrator`.
4. Verify the fence table, its privileges, and the file checksum before any later step. The writer role may `SELECT`, `INSERT`, and `UPDATE` the fence. It may not `DELETE` or `TRUNCATE` it.
5. Apply the separately approved canonical-table migration second. It adds `CanonicalBlock` only. It does not alter the fence table, `DiscoveryCoverageSpan`, or checkpoint columns.
6. Verify `CanonicalBlock` exists, is limited to chain 4663, and has the primary key `(projector, chainId, number)`.
7. Leave the writer flag false until a separate authorization. Head publication stays false.

The canonical table does not depend on fence rows to be created. The writer process depends on both. Reversing the order would let a later writer start against a fence without canonical hashes, which this sequence rejects.

## Checkpoints

Existing `DiscoveryIndexerState` rows have no hash. Do not invent one from `lastBlock`. Do not reset a checkpoint, overwrite markets, or restart from genesis.

After both migrations are applied and separately authorized, an operator may:

1. Run `inspectLegacyCheckpoint` and `planLegacyCheckpointRecovery`. Planning is read-only.
2. Read the reported inclusive 64-block header range from an approved source.
3. Submit those headers to `commitVerifiedCanonicalResync` with authorization `dexomo-legacy-canonical-resync`, inside the current writer epoch.

That call writes missing hashes and refuses hash conflicts, short history, and any checkpoint movement. The indexer does not call it.

## Rollback

- Before the fence migration commits, the database is unchanged.
- After the fence migration commits, roll back only by restoring the backup. Do not drop the fence table in place.
- Before the canonical migration commits, the fence remains and no canonical rows exist.
- After the canonical migration commits, new canonical rows may be dropped only by restoring the backup taken before that migration. Do not delete hashes inside the 64-block recovery window as a rollback.
- Do not enable the writer between the two migrations.

## Preflight

- PostgreSQL 16.
- Database identity is the approved `pairfi_discovery`, not `pairfi` and not port 5432 of a local catalog, unless that connection was the explicitly approved target.
- One writer, one fence epoch, no second session in a fenced transaction.
- Backup restore has been rehearsed on a disposable copy.
- `WRITER_FENCING_MIGRATION_APPLIED` and `DISCOVERY_HEAD_PUBLICATION_ENABLED` are still false at the end of the migration work.

Each of steps 3, 5, and the later resync is its own authorization. Completing one does not authorize the next.
