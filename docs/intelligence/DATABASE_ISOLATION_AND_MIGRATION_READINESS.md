# Database isolation and migration readiness

**Verified:** 2026-11-26 (read-only inspection; **no migrations applied**)  
**Worktree:** `/Users/arcrypto/Documents/PairFi/pairfi-integration-prep`  
**Branch / HEAD at verification:** `integration/phase7-prep` @ `91837922ec44dab8b8ac1d69b24a9ded91aa3c76`

This report records isolation facts for investigation/Evidence storage. It is not approval to migrate, grant, deploy, or start indexers.

---

## 1. Configured targets (names only)

| Env var | Host | Port | Database | Role | Purpose |
| --- | --- | --- | --- | --- | --- |
| `INTELLIGENCE_DATABASE_URL` | `127.0.0.1` | `54329` | `pairfi_evidence_dev` | `pairfi_evidence` | Investigation persistence |
| `DISCOVERY_DATABASE_URL` | `127.0.0.1` | `5432` (SSH tunnel → Colima `172.18.0.2:5432`) | `pairfi` | `pairfi_evidence_read` | Discovery SELECT-only reads |
| `DATABASE_URL` | — | — | unset | — | Prisma CLI / Native; **unset** in this worktree’s local env |
| `PAIRFI_NATIVE_DATABASE_URL` | — | — | unset | — | Native override; unset |
| `AGENTS_DATABASE_URL` | — | — | unset | — | Agents; unset |

Listeners observed: local Postgres on `127.0.0.1:54329`; SSH forward on `127.0.0.1:5432`.

---

## 2. Read-only catalog facts

### Evidence (`pairfi_evidence_dev`)

- Tables present: `MarketInvestigation`, `MarketInvestigationEvidence`, `MarketMonitoringRule`.
- Tables absent: `DiscoveredMarket`, `DiscoveredSwap`, `DiscoveryIndexerState`, `Token`, `Pair`, `AgentRun`.
- `_prisma_migrations` table: **absent** (tables were installed outside Prisma migration history for this disposable DB).
- Role `pairfi_evidence` is currently a **local superuser** on this disposable listener. That is acceptable only for local evidence_dev; production Evidence must use a non-superuser writer limited to investigation tables.

### Discovery (`pairfi` via RO role)

- Tables present: `DiscoveredMarket`, `DiscoveredSwap`, `DiscoveryIndexerState` (and related Discovery catalog).
- Investigation tables: **absent**.
- Session: `is_superuser=off`, `transaction_read_only=on` when opened with `default_transaction_read_only=on`.
- Row counts sampled: ~2084 `DiscoveredMarket` (catalog populated; not modified by this check).

**Conclusion:** Investigation rows and Discovery catalog rows are on separate databases. Discovery does not carry investigation schema.

---

## 3. Application URL guards

`intelligenceDatabaseUrl` (`lib/intelligence/evidence/database.ts`):

- Requires database name exactly `pairfi_evidence_dev`.
- Requires local hostname (`127.0.0.1` / `localhost`).
- Refuses `/pairfi_discovery`, `/pairfi_native_46630`, `/postgres`, and non-matching names (including `/pairfi`).
- Throws before pool/socket when `VERCEL=1`.

`discoveryReadUrl` (`lib/intelligence/evidence/discovery-read.ts`):

- Allows `/pairfi`, `/pairfi_discovery`, `/pairfi_discovery_fixture` only.
- Refuses Evidence and Native names; refuses writer/superuser role names; forces read-only session options.
- Throws before pool/socket when `VERCEL=1`.

Offline guard checks on this sprint: PASS for Vercel blocks, Discovery-as-intel refusal, Evidence-as-discovery refusal, Native refusal.

---

## 4. Migration command targeting risk

| Command / path | Datasource | Can it hit Evidence? | Can it hit Discovery `pairfi`? | Can it hit Native? |
| --- | --- | --- | --- | --- |
| `pnpm db:migrate` / `prisma migrate dev` | `prisma.config.ts` → `DATABASE_URL` | Only if operator sets `DATABASE_URL` to Evidence (not default) | Only if operator mis-sets `DATABASE_URL` to Discovery | Only if `DATABASE_URL` points at Native |
| `pnpm db:push` | same | same | same | same |
| `scripts/hosted-migrate.mjs` | `DATABASE_URL` on `VERCEL=1` only; blocked unless storage rollout approved | Hosted build uses Preview/Neon `DATABASE_URL`, **not** `INTELLIGENCE_DATABASE_URL` | Not Evidence; Discovery URLs are separate and refused on Vercel web tier | Hosted Native/Preview DB only when approved |
| Evidence app runtime | `INTELLIGENCE_DATABASE_URL` only | Yes (intended) | No (name guard) | No (name guard) |

**Important:** Prisma CLI does **not** read `INTELLIGENCE_DATABASE_URL`. Accidental investigation-table install on Discovery/Native requires an operator to set `DATABASE_URL` incorrectly. With `DATABASE_URL` unset locally, migrate/push fail closed for lack of datasource rather than silently targeting Evidence or Discovery.

Investigation SQL source of record:

- `prisma/migrations/20261123130000_market_investigations/migration.sql`
- Header comment still mentions an older “agents database” wording; **runtime and docs target `pairfi_evidence_dev` only**. Do not apply this file to Discovery, Agents, Native, Preview, or production from an unapproved window.

Lease migration (monitoring worker), when present:

- `prisma/migrations/20261126120000_market_monitoring_worker_lease/migration.sql` (source only until approved)
- Apply **only** to `pairfi_evidence_dev` after explicit approval. **Not applied** during this verification sprint.

---

## 5. Hosted Vercel fail-closed

- `VERCEL=1` → `intelligenceDatabaseUrl` and `discoveryReadUrl` throw before opening connections.
- Investigation routes surface 503 via `publicStorageError`.
- Preview host boundary validator covers intelligence URL refusal alongside Discovery/Agents URL refusal.
- This sprint does not change hosted environment variables and does not claim investigation success on HTTPS Preview/Production.

---

## 6. Migration readiness verdict

| Item | Status |
| --- | --- |
| Investigation schema present on `pairfi_evidence_dev` | Yes (tables exist; not via `_prisma_migrations` on this disposable DB) |
| Investigation schema absent from Discovery `pairfi` | Verified |
| URL guards prevent cross-DB runtime opens | Verified |
| Prisma CLI defaults cannot silently hit Evidence/Discovery here | Verified (`DATABASE_URL` unset) |
| Monitoring lease migration applied | **No** — source only if committed; do not apply in this sprint |
| Safe to claim hosted Evidence DB readiness | **No** — local only |
| Safe next migrate action (when approved) | Point a **one-off** `DATABASE_URL`/`INTELLIGENCE` apply procedure exclusively at `pairfi_evidence_dev` on `:54329`, never at `pairfi` / Native |

**Do not run** `prisma migrate deploy`, `prisma db push`, or `pnpm db:migrate` against Discovery or Native to install investigation or monitoring-lease tables.
