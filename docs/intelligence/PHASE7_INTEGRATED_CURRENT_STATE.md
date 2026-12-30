# Phase 7 integrated current state

**Date:** 2026-11-26  
**Branch:** `integration/phase7-prep`  
**Documented HEAD at authoring:** `91837922ec44dab8b8ac1d69b24a9ded91aa3c76` (update after subsequent local commits on this sprint)  
**Baseline (Window 0):** `bb33b18` on `codex/pairfi-watch`  
**Status:** Local integration complete for Discovery + Evidence + Analyze UI. Monitoring worker and hosted intelligence BFF exist as **disabled-by-default application foundations**. Neither is operational on hosted infrastructure.

Historical prep notes remain in [`docs/market-terminal/PAIRFI_PHASE7_INTEGRATION_PREP.md`](../market-terminal/PAIRFI_PHASE7_INTEGRATION_PREP.md). This file is the current-state overlay; it does not replace that history.

Companion verification: [`DATABASE_ISOLATION_AND_MIGRATION_READINESS.md`](./DATABASE_ISOLATION_AND_MIGRATION_READINESS.md).

---

## What is integrated locally

### Discovery backend

- Canonical indexing schema/migrations and live indexer libraries from Window 1 are on this branch.
- Local catalog reads may use `DISCOVERY_DATABASE_URL` (today: database name `pairfi` on Colima via SSH tunnel `127.0.0.1:5432`, SELECT-only role `pairfi_evidence_read`).
- Hosted Preview continues to use the HTTPS Discovery BFF; `VERCEL=1` refuses opening `DISCOVERY_DATABASE_URL` from the web tier.
- Discovery indexer processes are **not** started by this worktree and must not be started without an explicit operator gate.

### Evidence Engine

- Investigation orchestration, proof paging, coverage honesty, persistence, follow-up lookup, and owner-scoped monitoring rules live under `lib/intelligence/evidence/**` and `app/api/intelligence/**`.
- Persistence target is only `pairfi_evidence_dev` via `INTELLIGENCE_DATABASE_URL` (local listener `127.0.0.1:54329`).
- Storage timeouts and Preview environments fail closed with HTTP 503; they do not pretend a report was saved.
- Authenticated Terminal surface: **Analyze with PairFi AI** on the market chart (`feat` commit on this branch). Session owner comes from `readAgentOwnerId` (same agent session cookie).

### Monitoring (request-scoped + dormant worker)

- `POST /api/intelligence/monitoring` stores owner-scoped rules.
- `POST /api/intelligence/monitoring/:id/evaluate` evaluates one rule against one stored investigation for the same owner. No trading or signing.
- A separate monitoring worker foundation may exist under `lib/intelligence/monitoring/**` / `scripts/intelligence/monitoring-worker.ts`. It is **disabled unless** `PAIRFI_MONITORING_WORKER_ENABLED=1`, is **not** started by Next.js, and must not attach to the agents strategy scheduler. Until an operator intentionally starts it against `pairfi_evidence_dev` after applying the lease migration, automatic evaluation is not activated.

### Hosted intelligence backend (application foundation only)

- Vercel investigation routes fail closed before opening DB connections (`intelligenceDatabaseUrl` / `discoveryReadUrl` throw when `VERCEL=1`).
- Application-side HTTPS BFF transport for a future separately hosted intelligence service lives under `lib/intelligence/hosted/**`. Unconfigured by default. Browsers stay on the PairFi app origin. DB URLs stay server-side on that future backend only. This document does **not** claim a working hosted intelligence deployment.

---

## Local database requirements

| Role | Env | Database name | Notes |
| --- | --- | --- | --- |
| Investigation persistence | `INTELLIGENCE_DATABASE_URL` | `pairfi_evidence_dev` | Local host only. Refuses Discovery/Native/postgres names. |
| Discovery evidence reads | `DISCOVERY_DATABASE_URL` + `PAIRFI_INTELLIGENCE_DISCOVERY=readonly` | `pairfi`, `pairfi_discovery`, or `pairfi_discovery_fixture` | SELECT-only role; session `default_transaction_read_only=on`. |
| Prisma CLI / Native | `DATABASE_URL` | Native/Anvil catalog | Not used by intelligence URL guards. Unset in this worktree’s `.env.local` at verification time. |

Do not point investigation migrations at Discovery or Native. See the isolation report.

---

## Current monitoring behavior

1. Rules are stored; evaluation is on-demand and owner-scoped.
2. Quote-volume triggers require a `VERIFIED` finding. Non-`HEALTHY` indexer status is a freshness trigger, not a token-risk fact.
3. Automatic worker evaluation remains off by default. Durable lease SQL (if present) is source-only until an approved apply against `pairfi_evidence_dev`.

---

## Hosted intelligence limitations

- Preview/Production are **not** an intelligence deployment.
- Vercel must not receive `INTELLIGENCE_DATABASE_URL`, `DISCOVERY_DATABASE_URL`, or `AGENTS_DATABASE_URL`.
- Investigation APIs return 503 on hosted web runtimes until a separately hosted backend + BFF credentials are provisioned and approved.
- Trading, wallet signing, and autonomous execution stay off on research surfaces (`executionAllowed: false`).

---

## Security boundaries

- Owner isolation on every investigation/monitoring read and write.
- Research surface asserts `executionAllowed === false` and rejects signing/private-key capability keys.
- Discovery reader refuses write SQL and refuses superuser / writer roles.
- Hosted public web runtime (`VERCEL=1` / public web signals) fails closed before DB sockets for intelligence and Discovery URLs.
- Secrets and DB URLs are server-only; responses must not echo connection strings or bearer tokens.

---

## Deployment prerequisites (future — not performed here)

1. Separate intelligence backend host with server-only `INTELLIGENCE_DATABASE_URL` → `pairfi_evidence_dev` (or production equivalent) and Discovery RO URL.
2. Apply investigation (+ lease) migrations **only** to the Evidence database after explicit approval.
3. Configure PairFi app BFF env (`PAIRFI_INTELLIGENCE_API_URL` + long `PAIRFI_INTELLIGENCE_API_TOKEN`) on Vercel **without** DB URLs.
4. Health checks green; Preview smoke for 401/503 fail-closed paths.
5. Monitoring worker remains disabled until a separate ops approval; never auto-start from Next.js.
6. No Discovery indexer start, no trading unlock, no wallet signing enablement as part of intelligence hosting.

---

## Validators (local)

Preferred offline/local scripts (do not apply migrations):

- `pnpm typecheck`
- `pnpm validate:evidence-engine`
- `pnpm validate:ai-investigation-ui`
- `pnpm validate:preview-host-boundaries`
- `pnpm validate:privy-session` (safe offline fixtures)
- `pnpm validate:discovery-database` / discovery boundary scripts as applicable
- `pnpm validate:monitoring-worker` (when present)
- `pnpm validate:intelligence-hosted-transport` (when present)

Persistence validators that open `pairfi_evidence_dev` are local-only and must never target Discovery/Native.
