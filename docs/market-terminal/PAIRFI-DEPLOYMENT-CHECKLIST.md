# PairFi — deployment checklist

**Date:** 2026-11-16 (Mumbai ARM64 inventory + Vercel env matrix)
**Canonical direction:** [PAIRFI-MASTER-BLUEPRINT.md](./PAIRFI-MASTER-BLUEPRINT.md)
**AWS host:** Mumbai `ap-south-1` · `m7g.xlarge` · 16 GiB · **ARM64** Ubuntu 24.04 — EC2 up; PG/API **not** installed. Full sequence: [AWS-16GB-RUNBOOK.md](./AWS-16GB-RUNBOOK.md).  
**Database decision:** Fresh primary on AWS — three empty DBs + Prisma init. **No** Oracle/preview bulk dump/restore into AWS. Canonical agents DB: **`pairfi_agents`** (preview allowlist may include `pairfi_terminal_agents_preview`).
**Repo:** `/Users/arcrypto/Documents/PairFi/pairfi-watch` @ `codex/pairfi-watch` `d3ae151`
**Status of every step below:** not started on the guest (local offline artifact smoke may already pass). Each infrastructure step needs a fresh explicit approval. This document is the sequence, not the permission.

Oracle today: do not restart `pairfi-discovery-api`, Postgres, workers, or the tunnel. Four-file API deploy and `DISCOVERY_ONCE` remain **ops-gated** (need operator `APPROVED` sentence). Prefer four-file install on Mumbai after empty-DB Prisma init.

---

## 0. Gates before any remote command

- [ ] Operator `APPROVED` sentence names the Mumbai `m7g.xlarge` guest and the specific phase (disk / PG / migrate / Discovery API / Vercel). Oracle four-file-only deploy needs its own `APPROVED` sentence.
- [ ] Fresh primary confirmed: no bulk `pg_dump`/`pg_restore` from Oracle or preview into AWS `pairfi_*` databases.
- [ ] No `DISCOVERY_ONCE`, no indexer, no write to `127.0.0.1:55440`.
- [ ] No secret in the ticket, the shell transcript, or git.
- [ ] Dirty tree preserved. Deploy uses a copy of the four API files or a reviewed commit, not `git reset` / `git clean`.
- [ ] Homepage flip and trading unlock are separate gates and stay closed.
- [ ] No production cutover before AWS validation; no Oracle retirement before AWS verify.
- [ ] No coding-agent SSH, disk format, `systemctl`, or Vercel env mutation without approval.

## 1. AWS Mumbai prerequisites (guest exists; install still gated)

- [ ] Confirm instance: `ap-south-1`, `m7g.xlarge`, `uname -m` → `aarch64` (refuse x86_64 Node paths).
- [ ] Security group: SSH from the operator IP only. 5432, 4188, 4194 closed to the internet.
- [ ] Hostname recorded. Stop if it is `pairfi-vnic` or `ip-172-26-0-21`.
- [ ] `/dev/nvme1n1` (100 GB) partitioned, formatted, mounted for Postgres data (not left on 30 GB root). See runbook Phase 0b.
- [ ] Node **22 ARM64** installed at `/opt/pairfi-live/node-v22.23.2-linux-arm64/` (not `linux-x64`). Do not reuse Oracle’s x86_64 binary tree.
- [ ] Time sync on. Unattended upgrades do not restart Postgres without a window.

## 2. PostgreSQL (fresh empty databases)

- [ ] PostgreSQL 16.x, `listen_addresses = localhost`, scram, no trust on a public interface.
- [ ] Three **empty** databases: `pairfi_discovery`, `pairfi_native_46630`, `pairfi_agents`.
- [ ] Roles: reader, writer, migrator per database. The Discovery API role is not the indexer role and has no write grant.
- [ ] `shared_buffers` 4 GB class. `statement_timeout` 3500 ms on the API role.
- [ ] Nightly `pg_dump -Fc` of the **new AWS** databases; encryption named; restore drill into **new empty DB names on AWS**. Do not restore Oracle dumps onto AWS primary. Do not run the first drill against Oracle as the restore target.

## 3. Prisma migrate (clean init — not bulk restore)

- [ ] Migrations run with the migrator role against **one named database at a time**.
- [ ] Confirm `current_database()` before each command.
- [ ] Discovery migrator URL path is `/pairfi_discovery` and is not equal to the native or agents URL.
- [ ] Native migrator URL path is `/pairfi_native_46630`.
- [ ] Agents migrator URL path is `/pairfi_agents` (primary). Allowlisted preview names are harness-only, not the permanent primary.
- [ ] No `migrate reset`, no `db push` against a non-empty catalog, no seed of fake markets.
- [ ] No `pg_restore` of Oracle/preview catalogs into these databases as the init path.
- [ ] Schema file in git is still the clean `d3ae151` schema unless a reviewed migration commit says otherwise.

## 4. Env and secrets + Vercel matrix

### On AWS (systemd / process env — never commit values)

- [ ] `DISCOVERY_DATABASE_URL`, `PAIRFI_NATIVE_DATABASE_URL` / `DATABASE_URL`, and `AGENTS_DATABASE_URL` are different URLs and different database names.
- [ ] Files mode `0600`, root-owned, loaded with `LoadCredential`. Not in the unit `Environment=` file if that file is world-readable.
- [ ] Discovery and agents bearers are new on AWS. Do not copy the Oracle token into git or into the Next public env.
- [ ] Inventory commands do not `cat` token files.

### Vercel (`VERCEL=1`) — set only with operator approval

| Variable | Set on Vercel? | Purpose |
|---|---|---|
| `PAIRFI_DISCOVERY_API_URL` | **Required** (server-only) | HTTPS Discovery API origin (Mumbai tunnel or fixed host) |
| `PAIRFI_DISCOVERY_API_TOKEN` | **Required** (server-only, sensitive) | Bearer; never `NEXT_PUBLIC_*` |
| Agents HTTPS origin + bearer | When Agents Preview is wired | HTTP observe only |
| `DISCOVERY_DATABASE_URL` | **FORBIDDEN** | Refused by `lib/discovery/db` when `VERCEL=1` |
| `AGENTS_DATABASE_URL` | **FORBIDDEN** | Throws in `lib/agents/db` when `VERCEL=1` |

- [ ] Confirm Preview/Production env editors show Discovery/Agents **HTTPS** vars only — no Discovery/Agents database URLs.
- [ ] After tunnel restart, update **only** `PAIRFI_DISCOVERY_API_URL` for the scoped branch and ship a fresh Preview.

## 5. Backend (Next)

- [ ] Hosted preview build from the reviewed tree, not from an untitled dirty upload, unless the operator accepts the dirty four-file set on purpose.
- [ ] `TERMINAL_HOME_HREF` still `"/discovery"` until the flip gate.
- [ ] Trading routes still locked (`validate-hosted-trading-lock`).
- [ ] Local reads of Discovery tables use `@/lib/discovery/db`. Hosted path uses `@/lib/discovery/queries` → HTTPS API.

## 6. Discovery API

**Local offline (safe now):**

- [ ] Working tree contains the four files: `scripts/discovery-api/queries.ts`, `lib/discovery/terminal-metrics-sql.ts`, `lib/discovery/terminal-metrics.ts`, `lib/discovery/view.ts`.
- [ ] `node scripts/discovery-api/smoke-artifact.mjs` exits 0 (or `build.mjs server` + `grep -o layer1:terminal-windows` count ≥ 1 + `node --check`).

**On Mumbai only, after gate 0 APPROVED:**

- [ ] Unit file from `scripts/discovery-api/pairfi-discovery-api.aws-arm64.service` (ARM64 Node path, `MemoryMax=512M`). Do not install Oracle’s `linux-x64` unit as-is.
- [ ] Install only `server.mjs` to `/opt/pairfi-discovery-api/server.mjs` (keep `server.mjs.bak-<date>`).
- [ ] Restart **only** `pairfi-discovery-api`. Do not restart Postgres, the tunnel, or workers in the same command.
- [ ] `GET http://127.0.0.1:4188/health` returns `ok: true`, `service: pairfi-discovery`, `readOnly: true`.
- [ ] Authenticated `GET /markets` shows `windows.m5` / `windows.h1` / `freshness` or an explicit absence. Do not fill zeros.
- [ ] Journal shows the unit active and under its memory cap.

If gate 0 is still "do not install/restart," skip the Mumbai half of this section. Oracle `MemoryMax=128M` stays unchanged.

## 7. Indexer

- [ ] Not on Oracle.
- [ ] Process env has `DISCOVERY_DATABASE_URL` named `pairfi_discovery`, and does not export a writer URL for native or agents.
- [ ] One-shot only when the instruction contains `APPROVED ONE-SHOT` and a rotated RPC is in the process environment. Retired RPC is not reused. The RPC value is not written into this checklist.
- [ ] `DISCOVERY_ONCE` exits. The long-lived indexer is a later approval.
- [ ] Venue rows exist before market upserts. Do not weaken the foreign key.

## 8. Workers and agents

- [ ] Agents API and worker stay down until their own approval.
- [ ] New Launch Filter is the existing `NEW_LAUNCH_HUNTER` agent. Schedule it only when the agents worker itself is approved. This checklist does not start that worker.
- [ ] No Pons or bonding-curve venue is registered. The indexer venue list stays Uniswap V2 and Uniswap V4 until a documented factory, events, and start block exist.
- [ ] `AGENTS_DATABASE_URL` name is `pairfi_agents` or one of the three allowed preview names. It is not `pairfi_discovery`.
- [ ] Agents read Discovery and Native over HTTP, matching `docs/agents/aws/ARCHITECTURE.md`.
- [ ] No transfer indexer is started just because the worker starts.
- [ ] Email outbox is not treated as a delivered channel.

## 9. Frontend and E2E

After the API restart evidence exists:

- [ ] One screener load, one market detail (5m and 1h), one `#market-intelligence` slot, one `/discovery/markets/4663/{venue}/{pool}` handoff.
- [ ] Missing windows render as unavailable, not as zero volume.
- [ ] Search with terminal scope returns Discovery hrefs, not `/pairs/` for chain 4663.
- [ ] A 46630 pair page still uses the native chart. No Layer 1 rewrite of that page.
- [ ] Desktop and a narrow viewport, because the screener layout is part of the contract.

## 10. Rollback

- [ ] Previous `server.mjs` copied aside before install (`server.mjs.bak-<date>`), same mode.
- [ ] Rollback is `install` the backup and restart **only** the Discovery API unit.
- [ ] Database rollback is restore of an **AWS** dump into a **new** database name, then a pointer change. Not `DROP` of the live name in the same step. Not restore of Oracle/preview dumps onto AWS primary.
- [ ] Vercel URL change reverses to the previous Discovery origin. Oracle stays available as reference until AWS health is recorded and cutover is approved.
- [ ] Indexer stays stopped during rollback. A half-written checkpoint is not "fixed" by starting a second writer.
- [ ] FAIL-41 is not a rollback trigger and not a success metric. Success is a later harness with mismatches 0 after a certified cursor.

## 11. Still refused without a new instruction

Commit, push, homepage flip, trading unlock, native 46630 launchpad edits, destructive migrations, fake production rows, Oracle service restarts, AWS purchase before Dec 1, bulk Oracle/preview → AWS restore, production cutover before validation, Oracle retirement before AWS verify, and any write to port 55440.

## 12. Preview journey a human can run later (do not deploy from this section)

This section is the click-and-curl pass. It does not create a deployment, change Vercel env, ingest, flip `TERMINAL_HOME_HREF`, unlock trading, or start Autopilot.

Local proof already recorded on 2026-11-20 is in [LOCAL-AGENT-HANDOFF-SMOKE.md](./LOCAL-AGENT-HANDOFF-SMOKE.md). Repeat it only if you need a fresh reading.

1. Stay on the dirty tree you mean to preview. Do not `git clean` or `git reset`.
2. Confirm `node_modules` is still the symlink out of the repo. Start webpack, not Turbopack: `pnpm exec next dev --webpack -H 127.0.0.1 -p 4174`. If 4174 is already this repo's webpack server, reuse it.
3. Wait until the log says Ready **and** the first route compile finishes (several minutes the first time). Then curl, one route at a time:
   - `/` `/discovery` `/agents` `/launch` `/markets` `/discovery/watchlist` `/discovery/compare` `/pairs` `/analytics` `/portfolio` `/docs`
   - `/api/discovery/status` `/api/discovery/markets` `/api/agents/definitions` `/api/agents/my` `/api/home/markets` `/api/markets`
4. Write down the status code and one honest phrase. `503` plus "not configured" is unavailable. `200` with `markets: []` and no error is an empty catalog. Do not fill either with fake rows.
5. Source-only, no database: `pnpm validate:preview-journey-links` and `pnpm validate:preview-journey-routes`. Both should print PASS.
6. Hosted Preview, only after someone has approved a deployment and you have that deployment's HTTPS origin (do not reuse a 410 alias):
   - `curl -sS -D - -o /tmp/pf-status.json --max-time 25 "$PREVIEW/api/discovery/status"`
   - `curl -sS -D - -o /tmp/pf-markets.json --max-time 25 "$PREVIEW/api/discovery/markets"`
   - Open `/discovery`, `/agents`, `/markets`, `/launch` in a browser. Do not sign a launch or a trade.
7. Stop if the response is 503 and record it as unavailable. If both Discovery routes are 200 and `markets` is `[]`, stop and leave ingest gated. Populating the catalog needs a fresh operator sentence that contains `APPROVED ONE-SHOT`. This checklist does not run it.
8. Confirm Preview env still has no `DISCOVERY_DATABASE_URL` and no `AGENTS_DATABASE_URL`. Do not run `vercel env` from the agent or from this pass.
