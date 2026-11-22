# AWS 16 GB — Mumbai ARM64 primary runbook (m7g.xlarge)

**Host inventory (operator-reported, 2026-11-16):** EC2 **already launched** in Mumbai. Application stack is **not** installed. This document is the install sequence after an explicit operator `APPROVED` sentence — it is **not** permission to SSH, format disks, install Postgres, migrate, restart units, or mutate Vercel today.

| Fact | Value |
|---|---|
| Region | `ap-south-1` (Mumbai) |
| Instance | `m7g.xlarge` — 4 vCPU, **ARM64 Graviton3**, 16 GiB RAM |
| OS | Ubuntu Server 24.04 LTS **ARM64** |
| Root | 30 GB gp3 |
| Data disk | 100 GB gp3 encrypted, device `/dev/nvme1n1` — **empty; not partitioned / formatted / mounted** |
| PostgreSQL | **Not installed** |
| Planned empty DBs | `pairfi_discovery` · `pairfi_native_46630` · `pairfi_agents` |

**Database decision (locked):** This guest is PairFi’s **permanent primary** database and backend host. Create three **fresh, empty** PostgreSQL 16 databases and initialize them with reviewed Prisma schemas/migrations. **No bulk migration or restore** from Oracle or preview PostgreSQL.  
**Canonical direction:** [PAIRFI-MASTER-BLUEPRINT.md](./PAIRFI-MASTER-BLUEPRINT.md)  
**Checklist companion:** [PAIRFI-DEPLOYMENT-CHECKLIST.md](./PAIRFI-DEPLOYMENT-CHECKLIST.md)  
**Inventory:** [OPS-INFRASTRUCTURE-REVIEW.md](./OPS-INFRASTRUCTURE-REVIEW.md) · [OPS-GATED.md](./OPS-GATED.md)

**Final principle:** Fresh infrastructure, clean schemas, controlled initialization, and only selective historical data recovery when demonstrably necessary.

---

## Target architecture

```
Ubuntu 24.04 ARM64, m7g.xlarge (16 GiB)
├── /dev/nvme1n1 → mounted data volume (Postgres data_directory)
├── PostgreSQL 16 (listen localhost only)
│   ├── pairfi_discovery        EMPTY → Prisma migrate → writer: indexer; reader: Discovery API
│   ├── pairfi_native_46630     EMPTY → Prisma migrate → writer: native indexer; reader: native API
│   └── pairfi_agents           EMPTY → Prisma migrate → agents API + worker only
├── pairfi-discovery-api        127.0.0.1:4188, read-only, bearer (ARM64 Node)
├── discovery indexer           one venue loop — not on Oracle; needs APPROVED ONE-SHOT
├── native API (+ indexer)      after separate native approval
└── agents API :4194 + worker   after separate agents approval
Next.js stays on Vercel → authenticated HTTPS APIs only (no Discovery/Agents DB sockets)
```

Refuse historical identities as the new host: `47.129.174.16`, `ip-172-26-0-21`, `47.131.250.234`, `129.151.213.201`. Do not install x86_64 Node binaries on this guest.

Suggested memory budget: OS ~1 GB · Postgres ~6 GB · Discovery API 512 MB · indexer 1 GB · agents ~0.6 GB · native 1 GB · headroom ~4 GB.

Oracle and preview databases remain **temporary reference** until AWS is verified. They are **not** migration sources. Do not overwrite them.

---

## Phase 0 — Gates before any remote command

- [ ] Operator sentence names this Mumbai guest and unlocks the phase (examples in [OPS-GATED.md](./OPS-GATED.md)): empty-DB create / Prisma init / Discovery API install / Vercel URL cutover are **separate** approvals when required
- [ ] Confirm architecture: `uname -m` → `aarch64`; refuse if `x86_64`
- [ ] Security group: SSH from operator IP only; **5432 / 4188 / 4194 closed to the internet**
- [ ] Hostname recorded (must not be `pairfi-vnic` or `ip-172-26-0-21`)
- [ ] Dirty tree preserved on the build Mac; deploy from reviewed four-file copy or reviewed commit — not `git reset` / `git clean`
- [ ] Confirm **fresh primary** decision (no Oracle/preview bulk dump into AWS)

---

## Phase 0b — Data volume (`/dev/nvme1n1`) — APPROVED install only

Do this once, before PostgreSQL data_directory points at the new disk:

1. Confirm device: `lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINT /dev/nvme1n1` (expect empty, no FSTYPE/MOUNTPOINT).
2. Partition + filesystem (operator chooses GPT + ext4 or xfs; record the choice in the ticket).
3. Mount under a stable path (example: `/var/lib/postgresql-data`) and add `/etc/fstab` with `UUID=` + `nofail` or equivalent reviewed options.
4. `df -h` shows the 100 GB volume mounted. Do **not** put Postgres data on the 30 GB root.

This phase does not install packages beyond what is required for the filesystem/mount.

---

## Phase 1 — PostgreSQL + roles (empty databases) — APPROVED install only

- [ ] Install PostgreSQL **16.x for ARM64** (`postgresql-16` from PGDG or Ubuntu); `listen_addresses = localhost`; scram; no trust on a public interface
- [ ] Point `data_directory` (or tablespace / cluster) at the mounted 100 GB volume
- [ ] Create three **empty** databases: `pairfi_discovery`, `pairfi_native_46630`, `pairfi_agents`
- [ ] Roles per DB: `*_migrator`, `*_writer`, `*_reader` (API reader is not the indexer writer; migrator is not the API)
- [ ] `shared_buffers` ~4 GB class; API role `statement_timeout` 3500 ms; Discovery API sessions `default_transaction_read_only=on`
- [ ] Confirm each database has zero application tables before migrate (or only empty public schema)
- [ ] Schedule nightly `pg_dump -Fc` **of these new AWS databases** to encrypted object storage (after first successful init). First restore drill restores into **new empty DB names on AWS** — never into Oracle, never over the live primary name in the same step

Systemd / unit references already in repo:

| Unit | Path |
|---|---|
| Discovery API (Oracle x86_64) | `scripts/discovery-api/pairfi-discovery-api.service` |
| Discovery API (**Mumbai ARM64**) | `scripts/discovery-api/pairfi-discovery-api.aws-arm64.service` |
| Discovery tunnel | `scripts/discovery-api/pairfi-discovery-tunnel.service` |
| Native API | `scripts/native/pairfi-native-api.service` |
| Agents API | `scripts/agents/aws/pairfi-terminal-agents-api.service` |
| Agents worker | `scripts/agents/aws/pairfi-terminal-agents-worker.service` |

There is **no** Discovery indexer systemd unit in-repo; indexer is `pnpm discovery:indexer` / `DISCOVERY_ONCE` under explicit `APPROVED ONE-SHOT`.

Agents install companion: [docs/agents/aws/INSTALL.md](../agents/aws/INSTALL.md) · [ARCHITECTURE.md](../agents/aws/ARCHITECTURE.md) · [ROLLBACK.md](../agents/aws/ROLLBACK.md)

---

## Phase 2 — Schema init (one database at a time) — APPROVED migrate only

Apply reviewed Prisma migrations from the PairFi codebase. **Do not** `pg_restore` Oracle or preview dumps into these databases.

For each database, in order Discovery → Native → Agents (or any order as long as URLs never cross):

1. Set migrator URL path to exactly that database name.
2. Confirm `SELECT current_database();` matches the intended name before any migrate command.
3. Apply migrations with the migrator role only.
4. Run name-gate / preflight validators (`validate:discovery-database`, native URL checks, `validate:agents-database`).
5. Refuse if migrator URL equals another plane’s URL or uses the wrong database name.
6. No `migrate reset` against a non-empty catalog, no `db push` as a substitute for reviewed migrations, no seed of fake markets.

**Primary agents database name:** `pairfi_agents`. Allowlisted preview/harness names (`pairfi_agents_preview`, `pairfi_agents_runtime_test`, `pairfi_terminal_agents_preview`) are for tests/adapters only — **not** the permanent primary on Mumbai.

---

## Phase 3 — Discovery API four-file install (ARM64) — APPROVED install only

### 3a. Offline build on the Mac (already safe; no SSH)

```bash
cd /Users/arcrypto/Documents/PairFi/pairfi-watch
node scripts/discovery-api/smoke-artifact.mjs
# equivalent:
# node scripts/discovery-api/build.mjs server
# grep -o 'layer1:terminal-windows' .local/discovery-api/server.mjs | wc -l   # ≥ 1
# node --check .local/discovery-api/server.mjs
```

Four-file sources (must be in the tree used for the build):

1. `scripts/discovery-api/queries.ts`
2. `lib/discovery/terminal-metrics-sql.ts` (tag `layer1:terminal-windows`)
3. `lib/discovery/terminal-metrics.ts`
4. `lib/discovery/view.ts`

Artifact: `.local/discovery-api/server.mjs` (ignored). Tag count must be ≥ 1 or **do not install**.

### 3b. On Mumbai (after approval)

1. Install **Node 22 ARM64** tarball to `/opt/pairfi-live/node-v22.23.2-linux-arm64/` (not `linux-x64`).
2. Install unit from `scripts/discovery-api/pairfi-discovery-api.aws-arm64.service` → `/etc/systemd/system/pairfi-discovery-api.service` (or drop-in that keeps the same unit name).
3. Copy `server.mjs` → `/opt/pairfi-discovery-api/server.mjs` (mode `0644` or tighter; keep prior `server.mjs.bak-<date>`).
4. Reader credential JSON → `LoadCredential` path in the unit; bearer file `/etc/pairfi-discovery-api/token` mode `0600` root-owned.
5. Reader role URL → AWS **`pairfi_discovery` only** (never native/agents URLs).
6. `systemctl daemon-reload` then start/restart **only** `pairfi-discovery-api`. Do not restart Postgres, tunnel, or workers in the same command unless separately approved.
7. `GET http://127.0.0.1:4188/health` → `ok: true`, `service: pairfi-discovery`, `readOnly: true`.
8. Authenticated `GET /markets` may be empty; `windows` / `freshness` absent or honest — **do not invent zeros**.

Tunnel (optional Preview HTTPS): install `pairfi-discovery-tunnel.service` only after API health is green; update Vercel URL after tunnel hostname is stable (Phase 4).

---

## Phase 4 — Application integration + Vercel env matrix

### Where secrets live

| Surface | Configures | Must not receive |
|---|---|---|
| Discovery indexer / API on AWS | `DISCOVERY_DATABASE_URL` → `pairfi_discovery` | Native or agents URLs |
| Native services on AWS | `PAIRFI_NATIVE_DATABASE_URL` / `DATABASE_URL` → `pairfi_native_46630` | Discovery or agents URLs |
| Agents API + worker on AWS | `AGENTS_DATABASE_URL` → `pairfi_agents` | Discovery or native URLs |
| Vercel Next (`VERCEL=1`) | HTTPS API origins + bearers only | **Any** `*_DATABASE_URL` for Discovery or Agents |

Credential files: mode `0600`, root-owned, systemd `LoadCredential`. Do not put secrets in git or world-readable unit env files.

Preserve isolation clients: `@/lib/discovery/db`, `@/lib/db` (native), `@/lib/agents/db`.

### Vercel env matrix (Preview / Production — operator mutation only)

| Variable | On `VERCEL=1`? | Notes |
|---|---|---|
| `PAIRFI_DISCOVERY_API_URL` | **Yes** (server-only) | HTTPS origin of Discovery API (Quick Tunnel or fixed hostname). No trailing path required beyond origin. |
| `PAIRFI_DISCOVERY_API_TOKEN` | **Yes** (server-only, sensitive) | Bearer matching AWS `/etc/pairfi-discovery-api/token`. Never `NEXT_PUBLIC_*`. |
| Agents HTTPS origin + bearer (when Agents Preview is wired) | **Yes** (server-only) | Agents plane over HTTPS only. |
| Existing native / public chain config already on the branch | As today | Native stays on its authenticated path — not Discovery Postgres. |
| `DISCOVERY_DATABASE_URL` | **NEVER** | `lib/discovery/db` refuses `VERCEL=1`. |
| `AGENTS_DATABASE_URL` | **NEVER** | `lib/agents/db` throws on `VERCEL=1`. |
| `DATABASE_URL` / `PAIRFI_NATIVE_DATABASE_URL` as Discovery/Agents sockets | **NEVER for Discovery/Agents** | Do not point Vercel at Mumbai Postgres. |

Do **not** run `vercel env` / dashboard mutations from a coding agent unless the operator explicitly approves a named env change. Quick Tunnel hostnames change on tunnel restart — update **only** `PAIRFI_DISCOVERY_API_URL` for the scoped branch, then create a fresh Preview.

---

## Phase 5 — Validation before production cutover

- [ ] Boundary preflights green against the new URLs (name gates; no cross-DB equality)
- [ ] Discovery `/health` and empty-catalog honesty
- [ ] Native and Agents health (when those services are installed)
- [ ] Hosted trading lock still closed (`validate:hosted-trading-lock`)
- [ ] Backup: `pg_dump -Fc` of each new AWS DB; restore drill into **new empty DB names** on AWS
- [ ] No production cutover until this phase passes

---

## Phase 6 — Selective historical recovery (exception only)

Before decommissioning Oracle or preview, perform a **read-only inventory** for information that may still be needed:

- Deployment / ops records
- Agent configurations and run history
- Wallet / transaction evidence
- Discovery cursors and certified market history
- Other operational records

**If** specific rows are required:

- Transfer only that information through a **reviewed, controlled** export-import process
- Never bulk-restore a full catalog over AWS
- Never overwrite Oracle/preview as part of “fix”
- Requires its own operator approval sentence (see [OPS-GATED.md](./OPS-GATED.md))

If inspection finds nothing required, skip transfer entirely.

---

## Phase 7 — Cutover, ingest, and retire

1. Point Preview / tunnels at AWS Discovery (and Agents) **HTTPS** origins after Phase 5 passes (Vercel: URL + bearer only — see Phase 4 matrix).
2. Keep Oracle serving as reference until AWS behavior is confirmed.
3. Indexer / `DISCOVERY_ONCE` only with `APPROVED ONE-SHOT` + rotated RPC — not implied by this runbook alone. Venue parents before market upserts. FAIL-41 is not success.
4. Retire old database infrastructure only after AWS is verified correct.
5. No dual writer across Oracle and AWS for the same catalog.

---

## Monitoring and rollback

- Journald + disk alerts; Postgres connectivity; API `/health`
- Rollback Discovery API: previous `server.mjs.bak-*`, restart only that unit
- Database rollback: restore an **AWS** dump into a **new** DB name, then pointer change — not `DROP` of the live name in the same step; not restore of Oracle dumps onto primary
- Indexer stays stopped during API rollback

---

## Explicit non-actions

| Forbidden | Status |
|---|---|
| Bulk DB migration / Oracle or preview dump into AWS primary | Forbidden |
| Overwrite of old Oracle/preview databases | Forbidden |
| Production cutover before Phase 5 validation | Forbidden |
| Oracle retirement before AWS verification | Forbidden |
| Trading unlock or homepage flip | Separate gates; not implied |
| Production ingest without `APPROVED ONE-SHOT` | Forbidden |
| Secrets in git / transcripts | Forbidden |
| Reuse of refused historical IPs as the new host | Forbidden |
| Install Oracle `linux-x64` Node on Mumbai ARM64 | Forbidden |
| Coding-agent SSH / disk format / `systemctl` / Vercel env mutation without `APPROVED` | Forbidden |
