# Canonical blockTimestamp migration

2026-12-30 note: the "Not applied" line below is historical. Read-only production evidence recorded `CanonicalBlock.blockTimestamp` as `timestamp(3)`, nullable, with no default, on December 21, 2026. This file still does not authorize a production session.

Not applied. This file does not authorize a production session.

`docs/discovery/discovery-canonical-timestamp-v1.sql` adds nullable `blockTimestamp TIMESTAMP(3)` to the existing `CanonicalBlock` table. It does not create that table and it does not run `discovery-canonical-block-v1.sql`.

## Preconditions

- PostgreSQL 16, database `pairfi_discovery`.
- `discovery_writer_fence_v1` is already committed. The December 16, 2026 apply reported coverage hash `7d774a80104afa8f5816424411a136c8` and 1,945 coverage rows.
- Session role `discovery_migrator`, not a superuser, owner of `CanonicalBlock`, with `CREATE` on `public`.
- `discovery_writer` is not a member of `discovery_migrator` and has no `CREATE` on `public`.
- Identity columns remain `projector text`, `chainId integer`, `number bigint`, `hash text`, `parentHash text`, all not null.
- Primary key `(projector, chainId, number)`.
- A non-primary index on `(projector, chainId, hash)`.
- Fresh backup already recorded. WAL archiving is off.

Set both values in the same session before the file:

```sql
SELECT set_config('application_name', 'dexomo-canonical-timestamp-migration', false);
SELECT set_config('dexomo.canonical_timestamp_target', 'pairfi_discovery', false);
```

## Expected effect

One nullable column. Existing 219,026 canonical rows stay null. Coverage stays 1,945. V2 checkpoint stays 122046236. V4 checkpoint stays 121787235. Fence seed stays epoch 0 and `owner_pid` 0 unless a writer has claimed it, in which case those values must still be unchanged by this file.

Then run `docs/discovery/discovery-canonical-timestamp-v1-verify.sql`. Expect `timestamp`, nullable `YES`, precision 3, no default, one hash index, and `stamped_rows` 0 on the first apply.

## Failure handling

A guard exception aborts the transaction. No column is added.

If the statement commits and verification disagrees, restore the pre-migration backup. Do not `DROP COLUMN` in place. Reapply is safe only when the column is already `TIMESTAMP(3)` NULL without a default. Reapply does not erase a timestamp the writer stored later.
