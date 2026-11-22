# PairFi — infrastructure review

**Date:** 2026-11-16 (Mumbai ARM64 inventory aligned)
**Canonical product/architecture direction:** [PAIRFI-MASTER-BLUEPRINT.md](./PAIRFI-MASTER-BLUEPRINT.md)
**AWS primary:** Mumbai `ap-south-1` · `m7g.xlarge` · 16 GiB · ARM64 Ubuntu 24.04 — **EC2 launched**; `/dev/nvme1n1` empty/unmounted; PG/APIs **not** installed.  
**Database decision (locked):** AWS is the permanent primary. Three **fresh empty** DBs + Prisma init — **no** Oracle/preview bulk dump/restore. See [AWS-16GB-RUNBOOK.md](./AWS-16GB-RUNBOOK.md).
**Repo:** `/Users/arcrypto/Documents/PairFi/pairfi-watch`
**Branch:** `codex/pairfi-watch`
**HEAD:** `d3ae151700e8df206feca6ad4853a0000fd17d75`
**Dirty porcelain:** preserved. No reset, clean, stash, checkout, commit, or push without explicit ask.
**Scope of this doc:** inventory and constraints. No AWS purchase, no SSH, no Oracle or Postgres restart, no deploy, no indexer, no write to `127.0.0.1:55440` from this review alone.

Companion docs:

- `docs/market-terminal/PAIRFI-MASTER-BLUEPRINT.md`
- `docs/market-terminal/PAIRFI-DEVELOPMENT-ROADMAP.md`
- `docs/market-terminal/PAIRFI-DEPLOYMENT-CHECKLIST.md`
- `docs/market-terminal/AWS-16GB-RUNBOOK.md`
- `docs/market-terminal/NATIVE-46630-TESTNET-QA.md`

Inputs: `/tmp/pairfi-layer1/reports/OPS-HOST.md`, `OPS-RESUME.md`, `OPS-REDEPLOY.md`, `OPS-NEXT.md`, `OPS-CANDLE-VERIFY.md`, `OPS-READINESS.md`, `WAVE2-FINAL.md`, `F-FINAL.md`. Last live Oracle read in those files is **18 October 2026**. This Mac was not used to contact Oracle or AWS on 2026-11-14.

---

## 1. Existing inventory

| Piece | Where it lives in the records | What it is allowed to do now |
|---|---|---|
| Oracle VM `pairfi-postgres` | Public address `129.151.213.201`, guest hostname `pairfi-vnic`, Ubuntu 24.04. About 2 GB RAM in prior audits. | Discovery API + existing PostgreSQL only. No new indexer, history worker, or agents process. |
| Discovery API | `pairfi-discovery-api.service`, artifact `/opt/pairfi-discovery-api/server.mjs`, listen `127.0.0.1:4188`. Node under `/opt/pairfi-live/node-v22.23.2-linux-x64`. `MemoryMax=128M`, heap 64 MiB. Read-only SQL session. | Stay up. Four-file terminal-windows bundle is **not installed**. Restart is on hold. |
| PostgreSQL on Oracle | 16.15, data `/var/lib/postgresql/16/main`, listen localhost:5432, database `pairfi_discovery`. | Existing catalog only. No new heavy queries, no migrations, no ingest from this program. |
| Tunnel | `pairfi-discovery-tunnel.service` forwards to 4188. | Do not restart. |
| Native 46630 | Co-located in the same VM story (`docs/native/ORACLE-46630.md`, loopback Discovery at `127.0.0.1:4188` when `PAIRFI_NATIVE_DISCOVERY_LOOPBACK=1`). Database name `pairfi_native_46630` when `PAIRFI_NATIVE_ORACLE=1`. | No launchpad edits. No native API restart. |
| Agents AWS | Historical Lightsail `Pairfiterminalnext` `47.131.250.234`, 2 vCPU / 4 GB. Docs say the address must not be assumed current and must not be replaced by the Oracle address. Runtime DB name in the adapter is `pairfi_terminal_agents_preview`. | Do not move Discovery storage there. Do not collapse it into Oracle. |
| Historical AWS Discovery guest | `47.129.174.16` / `ip-172-26-0-21`, prepared 14 October 2026, API path `/opt/pairfi-discovery/api/current/server.mjs`, 4188 recorded inactive. Later specs refuse that identity. | Not a deploy target. |
| **Mumbai primary (new)** | `ap-south-1` · `m7g.xlarge` · ARM64 · 16 GiB · Ubuntu 24.04 · root 30 GB · data `/dev/nvme1n1` 100 GB empty | EC2 up. Mount/PG/API/install **ops-gated**. Fresh empty DBs only. |
| This Mac | Darwin. Not `pairfi-vnic`. No `systemctl`, no `/opt/pairfi-discovery-api`. | Local validators, offline Discovery API artifact smoke, docs only. |
| Local throwaway catalog | `127.0.0.1:55440`, database name `pairfi_discovery`, datadir `/tmp/pairfi-layer1/pg-throwaway-4663/data`, role `pairfi_throwaway`. Last counted 19 markets, 531 swaps, 6 candles, 2 metric buckets, 2 venues. | Read-only evidence. Not production. Do not write. Do not treat as certified. |
| Web app | Next.js on Vercel for hosted preview. Discovery reads go to the Discovery API when `VERCEL=1` or the oracle URL is set. | No homepage flip. No trading unlock. No Preview env edits. |

SSH user and key for Oracle are **not** in this repo or in `~/.ssh/config`. Do not guess `ubuntu` or `opc`.

## 2. Oracle limits

The guest is a 2 GB box already running PostgreSQL 16 and a 128 MiB Discovery API. That budget is the whole application budget on that host.

Do not add:

- the Discovery indexer or `DISCOVERY_ONCE`
- candle backfill, metric history workers, or chain agents
- a second Postgres, a restore drill, or a larger Node heap
- the four-file API install until the stay-on-Oracle versus move-to-AWS decision is explicit

The API template is deliberately tiny (`MemoryMax=128M`, `--max-old-space-size=64`, `statement_timeout=3500`, `default_transaction_read_only=on`). Raising those limits on this guest competes with Postgres.

## 3. 16 GB AWS Mumbai primary (`m7g.xlarge` ARM64 — fresh primary)

**Inventory (2026-11-16):** Guest **exists**. Application stack **not** ready. Do not reuse `47.129.174.16`, `172.26.0.21`, `47.131.250.234`, or `129.151.213.201`. Initialize three **empty** databases with Prisma — do not bulk-restore Oracle or preview into them.

| Choice | Locked / recorded |
|---|---|
| Region | `ap-south-1` (Mumbai) |
| Instance | `m7g.xlarge` — 4 vCPU Graviton3, **ARM64**, 16 GiB |
| OS | Ubuntu Server 24.04 LTS ARM64 |
| Root | 30 GB gp3 |
| Data | 100 GB gp3 `/dev/nvme1n1` — **not yet** partitioned/formatted/mounted |
| Postgres | 16.x planned; listen `127.0.0.1` only; **not installed** |
| Node for Discovery API | `/opt/pairfi-live/node-v22.23.2-linux-arm64/` (never Oracle `linux-x64`) |

Process layout on that guest, all loopback except the SSH bastion and an intentional tunnel:

```
Ubuntu 24.04 ARM64, m7g.xlarge (16 GiB)
├── /dev/nvme1n1 → Postgres data volume (after APPROVED mount)
├── PostgreSQL 16
│   ├── pairfi_discovery          writer: indexer role; reader: discovery_api role
│   ├── pairfi_native_46630       writer: native indexer role; reader: native API role
│   └── pairfi_agents             writer/reader: agents role only
├── pairfi-discovery-api          127.0.0.1:4188, read-only, bearer token (ARM64 unit)
├── discovery indexer             one venue loop, not on Oracle
├── native indexer + native API   only after native move is approved
└── agents API :4194 + worker     only after agents move is approved
Next.js stays on Vercel and calls the APIs. It does not open any of the three databases.
```

Suggested memory budget (planning numbers, not a load test):

| Consumer | Budget |
|---|---|
| OS + ssh + journald | ~1 GB |
| Postgres (`shared_buffers` 4 GB, cache left to the OS) | ~6 GB RSS ceiling |
| Discovery API | 512 MB (the Oracle 128 MB cap is a 2 GB-guest limit, not the product limit) |
| Discovery indexer | 1 GB |
| Agents API + worker | start from the existing 608 MB hard ceilings, raise only after RSS is measured |
| Native indexer, if moved | 1 GB |
| Headroom | ~4 GB |

`max_connections` stays near 100. Each service uses its own role and a pool of 2–10. Discovery API sessions stay `default_transaction_read_only=on`.

## 4. Three-database boundary

One Postgres instance. Three database names. No shared `DATABASE_URL` fallback.

| Database | Client | Rule in this tree |
|---|---|---|
| `pairfi_discovery` | `@/lib/discovery/db` | `DISCOVERY_DATABASE_URL` only. Path must be `pairfi_discovery`. Refuses `VERCEL=1`. Refuses a URL equal to `DATABASE_URL`, `PAIRFI_NATIVE_DATABASE_URL`, or `AGENTS_DATABASE_URL`. |
| `pairfi_native_46630` | `@/lib/db` via `nativeDatabaseUrl()` | `PAIRFI_NATIVE_DATABASE_URL` or `DATABASE_URL`. Refuses `/pairfi_discovery` and equality with `DISCOVERY_DATABASE_URL`. Requires `/pairfi_native_46630` when `PAIRFI_NATIVE_ORACLE=1`. |
| `pairfi_agents` | `@/lib/agents/db` | `AGENTS_DATABASE_URL` only. Refuses `pairfi_discovery` and `pairfi_native_46630`. Canonical name `pairfi_agents`. Also accepts three committed names: `pairfi_agents_preview`, `pairfi_agents_runtime_test`, `pairfi_terminal_agents_preview`. Localhost unless `AGENTS_DATABASE_ALLOW_REMOTE=1`. `VERCEL=1` throws. |

Prisma schema is one file with all models. Runtime clients expose different slices. Do not `prisma migrate` a second schema into another database by pointing `DATABASE_URL` at the wrong name.

Local catalog reads already follow that split: `queries-local.ts`, `lib/home/markets.ts`, `lib/intel/loader.ts`, and the local branch of `lib/intel/terminal/history.ts`. Hosted preview and a configured Discovery API stay on HTTP (`@/lib/discovery/queries`).

## 5. Security and backup

- Postgres listens on localhost. Security group allows SSH from the operator only. 5432, 4188, and 4194 are not public.
- Tokens and DB JSON stay in root-owned files loaded with systemd `LoadCredential`. They are not in git, not in Next public env, and not printed by inventory commands.
- Separate roles: `discovery_migrator` (migrations only, not the API), `discovery_writer` (indexer), `discovery_reader` (API), and the same pattern for native and agents.
- Backups, after the AWS host exists and a backup approval is given: nightly `pg_dump -Fc` per **AWS** database to encrypted object storage, plus a monthly restore into an empty database name on AWS. WAL archiving is a later step, not part of first boot. Oracle dumps are not the AWS primary init path.
- The 55440 cluster is a laptop throwaway. It is not a backup of Oracle and must not be restored over either host.

## 6. AWS fresh primary (no bulk migration)

**Purchase timing (Master Blueprint):** Option B — buy after Dec 1. Until then Oracle keeps Discovery API + existing Postgres; indexer does not start on Oracle.

**Locked approach:** On the new 16 GB guest, create empty `pairfi_discovery`, `pairfi_native_46630`, and `pairfi_agents`; apply reviewed Prisma migrations; install APIs against those clean schemas. Oracle and preview DBs are **not** migration sources and must not be bulk-restored onto AWS. They remain temporary reference until AWS is verified, then retire.

Post-purchase sequence (detail in [AWS-16GB-RUNBOOK.md](./AWS-16GB-RUNBOOK.md)):

| Step | Action | Notes |
|---|---|---|
| 1. Empty PG + roles | Three databases, migrator/writer/reader per DB | Localhost listen only |
| 2. Prisma init | Migrate one DB at a time; confirm `current_database()` | No fake seeds; no Oracle dump |
| 3. Discovery API | Four-file bundle on AWS against empty `pairfi_discovery` | Honest empty / absent windows |
| 4. Native + Agents | Separate approvals; HTTP observe only for agents | Canonical `pairfi_agents` primary |
| 5. Validate + backup drill | Health, boundaries, restore AWS dumps into new empty names | No production cutover before this |
| 6. Selective recovery | Optional read-only inventory of old DBs; row-level transfer only if needed | Own approval; never bulk overwrite |
| 7. Cutover + retire | Point Vercel at HTTPS APIs; retire Oracle after verify | No dual writer; ingest still `APPROVED ONE-SHOT` |
| Rejected | Bulk `pg_dump` Oracle/preview → AWS primary; reuse 14 October guest | Forbidden / refused identity |

## 7. Pending four-file Discovery API deploy (ops-gated)

**Status: PENDING / ops-gated.** Prefer installing the four-file bundle on Mumbai after `nvme1n1` mount + empty-DB Prisma init. Unit template: `scripts/discovery-api/pairfi-discovery-api.aws-arm64.service`. An Oracle-only four-file restart still needs an explicit `APPROVED` sentence. Not installed on either host. Services not restarted from this track.

Host build inputs (dirty relative to `d3ae151`):

| Path | Why |
|---|---|
| `scripts/discovery-api/queries.ts` | list, search, and detail hydrate with `{windows:true}` |
| `lib/discovery/terminal-metrics-sql.ts` | `readTerminalWindows`, tag `layer1:terminal-windows` |
| `lib/discovery/terminal-metrics.ts` | window builders |
| `lib/discovery/view.ts` | emits `windows` / `freshness` |

`queries-local.ts` and `queries.ts` (under `lib/discovery`) are Next readers. They are not part of the API bundle copy set. Offline Mac smoke: `node scripts/discovery-api/smoke-artifact.mjs` → `.local/discovery-api/server.mjs` with `layer1:terminal-windows` count ≥ 1. That file is **not** copied to Mumbai or Oracle until `APPROVED`. Live `/health` and `/markets` were not called from this track.

## 8. 55440 candle note (FAIL-41)

The kept loopback catalog is **uncertified**. Harness `scripts/validate-discovery-candles-vs-swaps.ts` exit **1**, `RESULT FAIL mismatches=41`, `buckets_pass=0 buckets_fail=17`, `candles_pass=0 candles_fail=0`, `terminal_windows_pass=0 terminal_windows_fail=24`. Same baseline in `OPS-CANDLE-VERIFY.md` (2026-11-10) and `OPS-RESUME.md` (2026-11-12, `now=2026-11-12T08:03:12.691Z`). This session did not re-run it and did not write the cluster. v2 bins fail because the metrics stream has not reached the window end. v4 bins fail because coverage is not certified. Stored candles are not a pass.

## 9. Explicit non-actions

No AWS API call, no instance purchase, no SSH, no `systemctl`, no tunnel or Postgres restart, no indexer, no `DISCOVERY_ONCE`, no migration, no 55440 write, no secret printed, no homepage flip, no trading unlock, no native 46630 launchpad edit.
