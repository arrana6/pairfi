# Phase 7 PR readiness (draft — do not open yet)

**Branch:** `integration/phase7-prep`  
**Intended base:** `codex/pairfi-watch` (Window 0 baseline `bb33b18`)  
**Status:** Local preparation only. **Do not push, create PR, merge, or deploy from this document.**

---

## Proposed PR title

`feat(intelligence): integrate Evidence Engine, Discovery canonical plane, and fail-closed hosted foundations`

---

## Proposed PR description

### Summary

- Integrate Discovery canonical indexing + Evidence Engine investigation APIs onto the Terminal UX baseline (`bb33b18` → `integration/phase7-prep`).
- Persist authenticated Analyze / investigation / monitoring data only in isolated `pairfi_evidence_dev`; Discovery stays SELECT-only.
- Add disabled-by-default monitoring worker + durable lease migration **source** (not applied) and application-side hosted intelligence HTTPS BFF foundation (unconfigured; fail closed).
- Document current state, DB isolation/migration readiness, and remaining hosting prerequisites without claiming hosted intelligence or monitoring are operational.

### Test plan

- [x] `pnpm typecheck`
- [x] `pnpm validate:evidence-engine`
- [x] `pnpm validate:ai-investigation-ui`
- [x] `pnpm validate:preview-host-boundaries`
- [x] `pnpm validate:privy-session` (offline fixtures)
- [x] `pnpm validate:monitoring-worker`
- [x] `pnpm validate:intelligence-hosted-transport`
- [x] `pnpm monitoring:worker:check` (disabled; no start)
- [ ] Preview deploy smoke (deferred — not performed in this sprint)
- [ ] Apply Evidence lease migration on approved `pairfi_evidence_dev` only (deferred)
- [ ] Hosted intelligence backend provision (deferred)

### Security review (local)

- Owner isolation retained on investigation/monitoring routes.
- `VERCEL=1` refuses Evidence and Discovery DB URL opens before sockets.
- Research surfaces keep `executionAllowed: false`; no trading/signing paths added.
- Hosted BFF bearer stays server-only; proxy sanitizes secret-bearing payloads.
- Monitoring worker dual-gated (`PAIRFI_MONITORING_WORKER_ENABLED` + `PAIRFI_MONITORING_WORKER_START`); not started by Next.js.
- Prisma CLI uses `DATABASE_URL` only; investigation/lease SQL must never be applied to Discovery/Native.

### DB migration plan

1. Investigation tables SQL: `prisma/migrations/20261123130000_market_investigations/migration.sql` → **only** `pairfi_evidence_dev`.
2. Monitoring lease SQL: `prisma/migrations/20261126120000_market_monitoring_worker_lease/migration.sql` → **only** `pairfi_evidence_dev`, after explicit approval.
3. Do **not** run `prisma migrate deploy` / `db push` against Discovery `pairfi` / `pairfi_discovery` or Native.
4. Hosted Vercel `scripts/hosted-migrate.mjs` continues to target Preview/Neon `DATABASE_URL` under existing rollout approval — it is not an Evidence migration path.

See [`DATABASE_ISOLATION_AND_MIGRATION_READINESS.md`](./DATABASE_ISOLATION_AND_MIGRATION_READINESS.md).

### Known limitations

- Hosted Preview/Production are not an intelligence deployment; investigation APIs return 503 without a separately hosted backend.
- Monitoring worker is not operational until lease migration apply + dual enable gates + intentional process start.
- Local Evidence role on disposable `:54329` may be superuser; production Evidence must use a constrained writer.
- Disposable Evidence DB may lack `_prisma_migrations` history even when tables exist.
- Discovery indexer start remains operator-gated and out of scope.

### Rollback approach

1. Revert or close the PR without merge if review fails.
2. If merged later: revert the merge commit; leave Evidence DB tables in place (additive) unless a separate approved teardown is scheduled.
3. Hosted: unset any `PAIRFI_INTELLIGENCE_API_*` credentials; keep DB URLs off Vercel.
4. Monitoring: ensure enable/start env vars remain unset; stop any manually started worker process.

### Preview deployment prerequisites (future)

1. No `INTELLIGENCE_DATABASE_URL` / `DISCOVERY_DATABASE_URL` / `AGENTS_DATABASE_URL` on Vercel.
2. Existing Discovery/Native HTTPS BFF tokens remain as today.
3. Optional later: `PAIRFI_INTELLIGENCE_API_URL` + long `PAIRFI_INTELLIGENCE_API_TOKEN` only after backend host exists.
4. Confirm `/api/intelligence/*` fail closed (503) and auth (401) on Preview before enabling remote.
5. Trading lock remains on.

---

## Change summary vs Window 0 (`bb33b18`)

Major themes already on branch before this sprint’s local commits:

- Discovery canonical indexing schema, indexer integrity, BFF/rate-limit reconciliation.
- Evidence Engine library, investigation/monitoring APIs, validators, starter kit.
- Analyze with PairFi AI Terminal chart action; local catalog / coverage honesty fixes.
- Docs keeping monitoring request-scoped and hosted intelligence fail-closed.

This sprint adds (local commits):

1. `2545f0e` — current-state + DB isolation/migration readiness documentation.
2. `960932d` — monitoring worker foundation + lease migration source + offline tests.
3. `6fc3518` — hosted intelligence BFF foundation + health route + offline transport tests.
4. This PR readiness draft (follow-on commit on the same branch).

---

## Exact next action for eventual hosting

Provision a **separate** intelligence backend host that holds server-only Evidence + Discovery RO DB URLs, apply Evidence migrations only there after approval, then configure Vercel with HTTPS BFF credentials (`PAIRFI_INTELLIGENCE_API_*`) and **no** database URLs. Keep the monitoring worker disabled until a distinct ops approval. Do not start Discovery indexers or unlock trading as part of that step.
