# Low-memory live startup validation

Branch: `codex/low-memory-live-startup`, based on `d99143bf62ee52316ffc63452445484e7d90a7f9`. No deployment, handoff or merge.

## Measured OOM cause

The Mac reproduced the old paged hydration against the real Oracle catalog using one read-only connection, 500-row pages and GC between stages. Pagination bounded query responses but accumulated the entire catalog in Maps. Measurements include ORM warm-up and report retained heap by stage, not exclusive object sizes.

| Stage | Retained heap | Increment |
|---|---:|---:|
| Modules and database | 28.02 MiB | — |
| 104,851 assets | 119.00 MiB | 90.98 MiB |
| 128,675 markets | 302.12 MiB | 183.12 MiB |
| Clear dirty sets | 297.12 MiB | −5.00 MiB |
| V4 full-catalog clone | 351.29 MiB | 54.17 MiB |
| V2 full-catalog clone | 405.45 MiB | 54.16 MiB |
| Two metadata maps | 426.86 MiB | 21.40 MiB |
| V2 pair-address Set | 428.11 MiB | 1.25 MiB |

Hydration alone exceeded the 256 MiB heap. The source store was retained through the final profile measurement. Both venue clones contained all venues. Rolling metrics, swaps, candles and timestamp caches loaded zero rows at startup. See `legacy-profile.jsonl` for exact bytes and stage timing.

## Implementation

- Live startup seeds constant venue definitions and reads two checkpoints. No catalog hydration, metadata priming or historical refresh scan runs in live mode. Historical entry points remain separate.
- Per venue: 2,048 market identities, 4,096 assets, and 1,024 metadata results. Shared exact timestamp cache: 4,096. The operational overlay also caps its optional enrichment queue at 256 and its metadata cache at 1,024. An empty queue refills from 100 persisted deferred identities so overflow does not discard enrichment work. The existing RPC header cache stays at 2,048; DNS remains restricted to two allowed RPC hosts.
- Lookups use existing indexed IDs in batches of at most 250. Initialize/PairCreated identities and their assets are loaded before ingest. Touched clean assets refresh periodically to pick up historical enrichment. No persistent negative cache conceals new identities.
- V2 global topic results are filtered through batched database identity reads, so evicted markets are still indexed. Prefetch cannot mutate the current ingest cache. A bounded ETH/USD reference lookup preserves quote conversion.
- Current-batch and dirty identities are pinned until persistence completes. Live windows cap logs at 5,000, shrink on capacity errors without advancing checkpoints, and grow again after sparse successes. An irreducible oversized range fails closed.
- Resume/confirmation overlap, persistence transactions, rolling metrics, retention policy, storage schema and RPC provider/budget rules remain unchanged. See `protected-runtime-hashes.json`.

## Large disk-backed fixture

SQLite holds actual fixture rows outside the worker heap. Separate Node child processes use a 256 MiB heap. Tests churn 32 batches and cover startup without catalog reads, bounded caches, dirty pinning, eviction/reload, metadata/timestamp eviction, missing-cache V2 identities, unrelated-pair filtering, duplicate prevention, capacity failure and unchanged checkpoint semantics.

| Markets / assets | Startup heap | Final retained heap | Sampled peak RSS |
|---|---:|---:|---:|
| 1,600 / 1,280 | 16.45 MiB | 18.29 MiB | 129.58 MiB |
| 160,000 / 128,000 | 16.33 MiB | 21.85 MiB | 134.50 MiB |

The catalog grew 100× without corresponding worker-memory growth. Exact results are in `fixture-test.json`.

## Oracle proof

The staged operational runtime passed under `--max-old-space-size=256`:

- Startup: **27.46 MiB heap, 145.52 MiB RSS, 2.003 seconds**. Both market/asset caches were empty; each venue held one checkpoint.
- Host at startup: **552.72/954.01 MiB RAM**, **401.29 MiB available**, **78.61 MiB swap used**.
- Lazy reads exercised a real catalog of **130,644 markets / 106,871 assets**. Four database sessions were observed in total, including one preflight session.
- Two recent 100-block windows per venue decoded/ingested **856 logs in memory**. Sampled maximum RSS was **192.54 MiB**, heap **33.55 MiB**; host available RAM remained above **359 MiB**.
- Full validation took **14.60 seconds**; the transient service lasted **16.37 seconds**. No persistence, checkpoint-write or retention method ran. PostgreSQL enforced read-only sessions, including reconnects. The dry RPC client was public-only: **zero Alchemy requests**, no quota or ledger changes.

This is a short read-only proof, not a sustained writer/handoff proof. Detailed samples are in `oracle-readonly-preflight.json`. The systemd summary's reported memory peak was inconsistent with process RSS, so the report uses direct process measurements.

Test bundles were copied only to temporary `/var/tmp/pairfi-memory-*` directories. `/opt/pairfi-live/current` and its systemd service were untouched. **The installed old release still has the OOM path; a future authorized handoff must build the new code, not simply unmask that release.**

## Checks and worker state

- `pnpm typecheck --incremental false`: PASS. Staged worker typecheck: PASS.
- `pnpm lint`: PASS, with two pre-existing unused-variable warnings in `scripts/testnet-trading-proof.ts`.
- Migration-free `pnpm exec next build --webpack`: PASS, with demo mode and an unreachable dummy localhost database URL. No hosted migration wrapper ran. Existing wallet/dependency warnings remain.
- Memory, market-discovery, historical-coverage and PostgreSQL storage regressions: PASS. Stale historical-suite source assertions were updated for bounded startup and the existing metric transaction/home ranking paths; application behavior outside discovery startup was unchanged.
- Storage tests covered failed required writes, checkpoint rollback, overlap replay, retention independence, and a 600-market / 1,800-candle window. They ran in a new disposable local database on port 55498, which was shut down and removed. Oracle schema was untouched.
- Mac live PID **37454** and V4 history PID **14064** remained running unchanged. V2 has contiguous completed shards: **8,928–17,627,411**, **17,627,412–35,245,894**, **35,245,895–52,864,377**, **52,864,378–70,482,860**. No V2 worker restarted.
- Final Oracle read: V4 history checkpoint **10,561,608**, still advancing; live service **MASKED / INACTIVE**. Host: **449/954 MiB RAM**, **504 MiB available**, **78 MiB swap**, approximately **40 GiB disk free**.
- No checkpoint reset, coverage change, schema change, quota increase, deployment, merge, or Neon/Railway/Vercel modification.

## Reuse

`pnpm validate:live-memory` runs the local fixture suite. `pnpm discovery:preflight` runs the guarded Oracle-only read-only preflight with its Oracle database URL. `--dry-live` adds the short public-only ingestion simulation. Legacy allocation profiling is restricted to the Mac tunnel and needs a larger local heap.

`operational-memory-only.patch` records changes relative to the running Mac source. Apply it only to a separate candidate copy. Protected RPC, persistence and history sources remain byte-identical. The tested preflight bundle SHA-256 was `aeb3277a1c16a9236cbd01a3f0b4ed2fbf9f88cbf0a8998f9288d0ca29d6b694`. Subsequent minor changes clear seeded dirty-venue markers, allow reduced ranges to grow after sparse successes, and refill the bounded optional metadata queue from the database. Final fixture/type/build checks and the isolated operational cache test cover those changes. Rebuild the candidate for a later authorized handoff.
