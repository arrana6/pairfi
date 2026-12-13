# Discovery activation checklist

Review only. This file does not authorize a connection, a migration, a flag change, or a writer start.

Synthetic tests in this branch ran on disposable PostgreSQL 16 database `dexomo_canonical_test`. They did not touch AWS, production PostgreSQL, live Robinhood RPC, Vercel, or Cloudflare.

`WRITER_FENCING_MIGRATION_APPLIED`, `DISCOVERY_HEAD_PUBLICATION_ENABLED`, `CONTRACT_DISCOVERY_INDEXER_ENABLED`, and `DISCOVERY_CA_CHAIN_LOOKUP` stay false.

| Item | State | Evidence |
| --- | --- | --- |
| Writer-fence migration | Requiring explicit authorization | `docs/discovery/discovery-writer-fence-v1.sql` is unchanged. Verify and rollback SQL exist beside it. `docs/discovery/discovery-migration-sequence-v1.md` keeps this step first. The flag is false. Production apply was not run. |
| Canonical table migration | Requiring explicit authorization | `docs/discovery/discovery-canonical-block-v1.sql` is a disposable proof and still refuses port 5432 and every database except `dexomo_canonical_test`. Production needs a new file, per `docs/discovery/discovery-production-migration-proposal-v1.md`. |
| Contract table migration | Requiring explicit authorization | `docs/discovery/discovery-contract-v1.sql` has the same disposable guards. Contract rows are not venue checkpoints. Production apply was not run. |
| Existing checkpoint reconstruction | Missing live evidence | `inspectLegacyCheckpoint` and `planLegacyCheckpointRecovery` exist and have offline tests. They were not run against production checkpoints. Do not invent a hash from `lastBlock`. |
| Verified writer freeze | Missing live evidence | The startup path refuses to open RPC or the database while the fence flag is false. No live process was frozen, and advisory lock `(4663, 910001)` was not checked on production. |
| Approved chain-4663 RPC provider | Missing evidence | No provider was approved in this work. Live Robinhood RPC was not contacted. |
| Provider capabilities and rate limits | Missing live evidence | Injected fixtures cover receipts, missing traces, timeouts, retries, and an 8-block budget. Live rate limits and trace support are unknown. |
| Authenticated Discovery API connectivity | Missing live evidence | Bearer auth, `no-store`, chain 4663, and route limits were tested in process. The API server was not started and was not pointed at a production database. |
| Read-only Vercel connection | Requiring explicit authorization | Vercel was not changed. No production read replica was attached. |
| Monitoring and alerting | Missing evidence | No alert sink, lag alarm, or lock-loss page was configured. |
| Backups and tested recovery | Missing live evidence | The migration sequence requires a restorable backup before the fence step. No production backup was taken or restored here. Disposable clusters were deleted after each test. |
| Writer startup, shutdown, and rollback | Requiring explicit authorization | Offline startup fails closed. Fence rollback is the SQL file, not an in-place drop. Shutdown of a live writer was not exercised. |
| Contract scanner rollout | Requiring explicit authorization | Separate optional gate. The flag stays false. Synthetic tests cover contract-only commits and receipt catch-up from the contract cursor. Enabling it still needs a receipt provider and gap-header reads. Missing traces stay non-exhaustive. |
| Chain-head publication | Requiring explicit authorization | Separate gate. The flag stays false. Status stays `unverified` with a null observed head. |

Completing one row does not authorize the next. Indexing cannot start until the fence flag, the canonical table, and a verified legacy checkpoint plan are separately approved. Contract scanning and head publication can stay off after indexing starts.
