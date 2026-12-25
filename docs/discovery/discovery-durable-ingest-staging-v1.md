# Discovery durable ingest staging v1

Local engineering only. This note records disposable PostgreSQL staging, the authenticated receiver contract, and local fenced-writer consumption. It does not apply a production migration, start a writer, activate a receiver, or authorize live provider calls.

## Boundary

```text
Provider adapter or authenticated receiver
        -> durable staging tables
        -> offline or local fenced writer consumer
        -> CanonicalBlock through the existing writer fence
```

Staging cursors never become `DiscoveryIndexerState`. Adapters and the receiver cannot write `CanonicalBlock`, catalog, swaps, liquidity, or history tables.

Production flags stay false:

- `INGEST_STAGING_MIGRATION_APPLIED`
- `INGEST_RECEIVER_ACTIVATION_APPROVED`
- `WRITER_FENCING_MIGRATION_APPLIED`
- `LIVE_PRODUCTION_ACTIVATION_APPROVED`

## Disposable schema

`docs/discovery/discovery-ingest-staging-v1.sql` creates:

- `DiscoveryIngestStagingBlock` with provider-independent normalized records
- `DiscoveryIngestStagingCheckpoint` for historical, near-head, and staging cursors
- `DiscoveryIngestCoverageGap` for explicit missing ranges
- `DiscoveryIngestDelivery` so every accepted delivery id stays bound to one block identity
- `DiscoveryIngestProvenance` for source, delivery id, and observation time

The SQL refuses port 5432, Unix-socket sessions, PostgreSQL versions other than 16, production catalogs, and every database except `dexomo_ingest_staging_test`.

## Contracts

- Writes are idempotent on `(chainId, number, hash, source)`.
- A reused `deliveryId` for a different block identity fails closed.
- Concurrent identical writes keep one insert and one duplicate.
- Crash restart recovers durable blocks, checkpoints, and recorded gaps from PostgreSQL.
- Staging checkpoints are monotonic, locked across concurrent first saves, and must match a durable staged hash.
- The receiver authenticates HMAC-SHA256 over a body that contains the staged records, persists before ACK, and refuses canonical writes.
- Local writer consumption requires the current writer fence, verifies headers, refuses a canonical reorg, writes `CanonicalBlock` through `persistCanonicalBlocks`, and advances `DiscoveryIndexerState` only through that fenced writer path.
- Staging cursors remain separate from `DiscoveryIndexerState`.
- A stale fence refuses the commit and leaves staging checkpoints and `DiscoveryIndexerState` unchanged.
- A second writer session is refused while the first holds the advisory lock.
- Competing fenced consumes of the same staged window keep one canonical advance.
- Terminating the writer lock session during an open consume transaction aborts the commit and leaves `CanonicalBlock` and `DiscoveryIndexerState` unchanged. A replacement writer can resume from the preserved cursor.

## Status

Offline-tested on disposable PostgreSQL 16. Not live-verified. Not production-ready. Production staging migration and receiver activation remain later approvals.
