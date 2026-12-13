# Discovery production preflight

Not executed. This file does not authorize a connection, a migration, a flag change, or a writer start.

`WRITER_FENCING_MIGRATION_APPLIED`, `DISCOVERY_HEAD_PUBLICATION_ENABLED`, `CONTRACT_DISCOVERY_INDEXER_ENABLED`, and `DISCOVERY_CA_CHAIN_LOOKUP` stay false.

Sources already in the tree: `discovery-migration-sequence-v1.md`, `discovery-production-migration-proposal-v1.md`, `discovery-activation-checklist-v1.md`, and `discovery-writer-fence-v1-verify.sql`. The December 10, 2026 coverage baseline of 1945 rows is the expectation already written in that verify file. It was not remeasured here.

## 1. Ordered migration package

Apply nothing from this section until its own gate is approved. Test-only guards stay in the v1 SQL files. Production canonical and contract files are not in this package.

| Order | Artifact | SHA-256 of the file bytes | Production status |
| --- | --- | --- | --- |
| 1 | `docs/discovery/discovery-writer-fence-v1.sql` | `d484c400ad46962e0bf6094d08b60236c6b4b635ed68c21e544686b13ae39c88` | The approved bytes. Do not edit. `lib/discovery/writer-fence.ts` loads this file. |
| 1a | `docs/discovery/discovery-writer-fence-v1-verify.sql` | `4339d8cd94d150557c255c295bce727d4d5c0f66fe053d0356a2124c6e5f02e0` | Read-only. Run only after the fence migration commits. |
| 1b | `docs/discovery/discovery-writer-fence-v1-rollback.sql` | `755f5c5aacae1c1c1097ab43e174a6b9ea318c7073b219b872f2290576818f07` | Not an in-place drop procedure. Rollback of a committed fence is a backup restore. |
| 2 | Production canonical migration | Not authored | `discovery-canonical-block-v1.sql` (`92a50d57a3a1928c36df834bc505aa66a6376bbba24246b262df9791b33b851c`) refuses port 5432 and every database except `dexomo_canonical_test`. A production file must be a new review. |
| 3 | Production contract migration | Not authored | `discovery-contract-v1.sql` (`7f2e5b8f34d5096d358b5ac6d1e3f5730afa58687c3dfd8c77dca5ad4a191de4`) has the same test-only guards. Contract tables are optional and come after V2/V4 indexing is already running. |

Fence session requirements, unchanged: PostgreSQL 16, `application_name=dexomo-fence-migration`, `discovery_migrator` (non-superuser, `CREATE` on `public`), `dexomo.fence_migration_target` equal to `current_database()`, and `DiscoveryCoverageSpan` already present. `discovery_writer` is not a member of `discovery_migrator`. The writer role may `SELECT`, `INSERT`, and `UPDATE` the fence and may not `DELETE` or `TRUNCATE` it.

`executeWriterFenceMigration` still refuses `pairfi_discovery`. A production apply is a separate operator action, not that helper.

## 2. Checkpoint reconstruction prerequisites

Do not invent a hash from `lastBlock`. Do not reset `DiscoveryIndexerState`. Do not call `commitVerifiedCanonicalResync` in this preflight.

After the production canonical table exists, and only then:

1. Read `DiscoveryIndexerState` for `4663:uniswap-v2` and `4663:uniswap-v4`. Record `lastBlock`, `safeBlock`, and `startBlock`.
2. `requiredCanonicalRange` is `lastBlock - 64` through `lastBlock`, or `0` through `lastBlock` when `lastBlock` is below 64.
3. `inspectLegacyCheckpoint` reports missing `CanonicalBlock` hashes in that window. `planLegacyCheckpointRecovery` is read-only and returns `authorization: required` when any hash is missing.
4. An operator later reads those headers from the approved chain-4663 RPC. `verifyCanonicalReconstruction` refuses a conflicting hash, a gap, or a range that does not end on the stored checkpoint.
5. `commitVerifiedCanonicalResync` writes only with authorization `dexomo-legacy-canonical-resync`, inside the current fence epoch. It aborts if `lastBlock` would change.

`CanonicalAdvanceRefused` remains the indexer behavior when a checkpoint has no stored hash. The indexer does not backfill one.

## 3. Read-only verification commands

Run these only under the production read-only preflight gate. They were not run for this package.

PostgreSQL identity, roles, and privileges. Use `docs/discovery/discovery-writer-fence-v1-verify.sql` after the fence exists. Before that migration, limit the session to:

```sql
SELECT current_database(), inet_server_port(), current_setting('server_version_num'), current_user;
SELECT rolname, rolsuper, rolreplication FROM pg_roles
  WHERE rolname IN ('discovery_migrator', 'discovery_writer', 'discovery_reader');
SELECT pg_has_role('discovery_writer', 'discovery_migrator', 'member') AS writer_is_migrator;
```

Stop if the database is not the approved `pairfi_discovery`, the server is not PostgreSQL 16, or `writer_is_migrator` is true.

Writer process and advisory lock. Class `4663`, object `910001`, `objsubid` 2. Do not call `pg_try_advisory_lock`.

```sql
SELECT pid, granted FROM pg_locks
  WHERE locktype = 'advisory' AND classid = 4663 AND objid = 910001 AND objsubid = 2;
SELECT pid, application_name, state, query_start FROM pg_stat_activity
  WHERE application_name = 'dexomo-discovery-writer-lock';
```

Stop if any row is returned before a planned start.

Backup. Record the backup identity and the restore rehearsal database. Compare `DiscoveryCoverageSpan` count with the freeze-time count in the verify file (1945 on the December 10, 2026 baseline). A missing restore rehearsal is a stop. This package does not take or restore a backup.

Chain-4663 RPC, after the RPC gate:

```text
eth_chainId == 0x1237 (4663)
eth_getBlockByNumber of the stored lastBlock and of lastBlock-64
```

The response `number`, `hash`, and `parentHash` are inputs to section 4 and to `verifyCanonicalReconstruction`. A chain id other than 4663 is a stop. Do not use the 46630 wallet client.

Discovery API, after the API process is intentionally started on loopback:

```text
GET /health
```

Expect `200`, `readOnly: true`, and `Cache-Control: no-store`. Then `GET /status` without a bearer token. Expect `401`. A request with an `Origin` header must be `403`. Do not point this process at production from an unapproved host.

Monitoring and shutdown. No alert sink is configured. The preflight evidence is the lock query above plus a recorded owner for lag, lock-loss, and failed-checkpoint alerts. Shutdown of a writer, once one exists, is stopping that process so the session lock releases. Do not drop the fence as a shutdown step. API shutdown is `SIGTERM` on that process only.

## 4. Contract catch-up headers

This section is for the optional scanner gate. It does not enable `CONTRACT_DISCOVERY_INDEXER_ENABLED`.

1. Read `ContractDiscoveryCursor.lastReceiptBlock` for chain 4663. A null cursor means contract coverage has not started. Do not copy `DiscoveryIndexerState.lastBlock` into it.
2. `contractCatchUpFrom` returns `lastReceiptBlock + 1` when that block is behind the next venue block. Venue block 7 with receipt cursor 4 resumes at block 5.
3. Obtain each header from the approved chain-4663 endpoint with `eth_getBlockByNumber`. Keep `number`, `hash`, and `parentHash`. Reject a payload whose number does not match the request.
4. Load `CanonicalBlock` for `discovery:4663:uniswap-v2` and `discovery:4663:uniswap-v4` over that range.
5. `verifyContractGapHeaders` requires the proposed range to start at the resume block, to link parent to child, and to match every durable row at the same number. A hash or parent mismatch throws `ContractGapRefused`. The contract cursor stays where it was. No hash is created from the block number.

`scripts/validate-discovery-preflight.ts` covers a durable block 5 whose proposed hash differs, and a proposed parent that does not link to durable block 4. Both throw. The fixture cursor stays at 4. No RPC is opened.

## 5. Separate authorization gates

| Gate | What it allows | What it does not allow |
| --- | --- | --- |
| Production read-only preflight | The queries in section 3 | Migrations, writer start, flag changes |
| Fence migration | `discovery-writer-fence-v1.sql` on the approved database | Canonical or contract SQL, writer start |
| Canonical migration | A new production canonical file after review | Editing the test-only v1 file, writer start |
| Legacy checkpoint reconstruction | `commitVerifiedCanonicalResync` with `dexomo-legacy-canonical-resync` | Moving `lastBlock`, starting the indexer |
| Writer activation | One V2/V4 writer process | V3 live polling, contract scanner, head publication, trading |
| Chain-head publication | `DISCOVERY_HEAD_PUBLICATION_ENABLED` after a separate review | Treating historical reserves as current USD liquidity |
| Vercel configuration | Read-only Discovery API connection | Writer credentials, public browser CORS |
| Contract-scanner activation | `CONTRACT_DISCOVERY_INDEXER_ENABLED` after section 4 | A second writer, exhaustive coverage without traces |

`DISCOVERY_CA_CHAIN_LOOKUP` is not part of this rollout.

## 6. Staged V2/V4 activation

Start only after the fence, the production canonical table, the legacy checkpoint plan, the read-only preflight, and the writer-activation gate are all recorded.

1. Confirm flags: scanner false, lookup false, head publication false. `LIVE_VENUE_IDS` stays `uniswap-v4` and `uniswap-v2`. `DISCOVERY_VENUES=uniswap-v3` is already rejected.
2. Confirm zero advisory locks `(4663, 910001)` and no `dexomo-discovery-writer-lock` session.
3. Start one writer. It must refuse any chain other than 4663.
4. Watch the first windows. Stop if the process throws `WriterLockLost`, `WriterFenceStale`, or `CanonicalAdvanceRefused`. Stop if `lastBlock` does not advance while the RPC head moves. Stop if a second writer session appears.
5. Leave V3 live polling off. Leave the scanner off. Leave head publication off. Trading and Auto Pilot stay off.

Rollback. Stop the writer process. The session lock releases when that session ends. Do not drop `discovery_writer_fence`. If the fence or canonical migration must be undone, restore the backup taken before that migration. Do not delete canonical hashes inside the 64-block window as a rollback. Contract tables are absent at this stage, so scanner rollback is not required.

## 7. Release-readiness matrix

| Step | Evidence in the repo | Missing evidence | Operation | Approval gate |
| --- | --- | --- | --- | --- |
| Fence bytes | SHA-256 pinned above. File loaded by `WRITER_FENCE_MIGRATION_SQL`. | Production apply | Apply the unchanged SQL as `discovery_migrator` | Fence migration |
| Fence verify and rollback SQL | Files and checksums above. Verify file is read-only. | It has not been run on `pairfi_discovery` | Run verify SQL after the migration commits | Fence migration |
| Canonical table | Disposable proof only | Production SQL file | Author and review a new file. Do not weaken the test guards | Canonical migration |
| Contract table | Disposable proof only | Production SQL file | Defer until after V2/V4 indexing | Contract-scanner activation |
| Legacy checkpoints | `inspectLegacyCheckpoint`, `planLegacyCheckpointRecovery`, `verifyCanonicalReconstruction` | Production checkpoint rows and their headers | Plan, then an authorized resync that does not move `lastBlock` | Legacy checkpoint reconstruction |
| Writer freeze | Startup fails closed while the fence flag is false | Live lock and process check | Section 3 lock query | Production read-only preflight |
| Backup | Sequence requires one. Verify file cites 1945 coverage rows | Current backup identity and a restore rehearsal | Take and restore before the fence migration | Production read-only preflight |
| Chain-4663 RPC | Chain id is fixed at 4663 in the writer | Approved endpoint, `eth_chainId`, historical headers | Section 3 RPC checks | Writer activation |
| Discovery API | In-process auth, `no-store`, 4663 routes | A running loopback health check | Section 3 HTTP checks | Vercel configuration |
| Monitoring and shutdown | Lock-loss and stale-epoch errors exist in code | Alert owner and a live shutdown drill | Record the owner, then stop only the writer process | Writer activation |
| Contract gap headers | `verifyContractGapHeaders` refuses a mismatch offline | Live headers for the receipt gap | Section 4, only if the scanner is later approved | Contract-scanner activation |
| V2/V4 first window | Offline venue fixtures | A live writer window | Section 6 | Writer activation |
| Head publication | Status stays unverified with a null observed head | A published head | Leave disabled | Chain-head publication |
| Vercel | API is read-only and rejects browser `Origin` | Host configuration | Leave unchanged | Vercel configuration |
