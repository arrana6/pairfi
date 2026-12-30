# Native 46630 — testnet proof checklist

**Status:** Proof checklist for Dec 1 local/unlocked native QA. Graph/Passport remain deferred stubs.  
**Canonical direction:** [PAIRFI-MASTER-BLUEPRINT.md](./PAIRFI-MASTER-BLUEPRINT.md)  
**Primary ops companion:** [docs/native/ORACLE-46630.md](../native/ORACLE-46630.md)

Hosted trading stays **locked**. This document does not authorize unlock, Oracle restarts, or launchpad source edits.

---

## What already exists (verified source)

- Launch / trade / graduate / portfolio / fees flows in the native app surface
- DB name gate: `pairfi_native_46630` via `@/lib/db` / `nativeDatabaseUrl()`
- Validators: `pnpm validate:native-oracle`, `pnpm validate:native-v1-core`, `pnpm validate:testnet-public-ready`, `pnpm validate:hosted-trading-lock`
- Contracts deployment record: `contracts/deployments/46630.json`
- Evidence tree: `evidence/native-recovery/*`
- Tooling: `scripts/native/provision.py`, `schema.mjs`, `verify-chain.ts`, `pnpm native:build`

## What is incomplete / deferred

| Item | Status |
|---|---|
| Pair Graph / Pair Passport product | Deferred — UI/API return `CAPABILITY_UNAVAILABLE` |
| V4 trading as default | Off / gated |
| Hosted trading unlock | Locked — separate approval |
| Production backups on AWS | After Dec 1 purchase (Option B) |

---

## Proof checklist (run locally / unlocked env only)

Mark each item only when evidence is observed (command output, screenshot, or evidence JSON). Do not claim completion from source existence alone.

### A. Locks and boundaries

- [ ] `pnpm validate:hosted-trading-lock` exits 0
- [ ] Hosted Preview still cannot open native writer paths that unlock trading
- [ ] `PAIRFI_NATIVE_DATABASE_URL` / `DATABASE_URL` path is `/pairfi_native_46630` when asserting Oracle native mode
- [ ] Native URL is not equal to `DISCOVERY_DATABASE_URL` or `AGENTS_DATABASE_URL`

### B. Schema and build

- [ ] `pnpm native:build` exits 0 (or documented skip if not on that host)
- [ ] Migrations for native models apply cleanly on an empty `pairfi_native_46630` (local or approved host only)
- [ ] No `migrate reset` against a non-empty catalog

### C. Chain identity (read-only)

- [ ] `tsx scripts/native/verify-chain.ts` (or documented equivalent) confirms expected 46630 deployment identity against `contracts/deployments/46630.json`
- [ ] RPC used is the intended testnet endpoint; value not committed to this checklist

### D. Product path (unlocked local / testnet only)

- [ ] Create token / pair path completes without requiring Graph/Passport
- [ ] Bonding / trade / graduate path documented with tx hashes or evidence files under `evidence/native-recovery/`
- [ ] Portfolio / fees surfaces show real indexed state or honest empty/unavailable
- [ ] Discovery loopback (if used): `PAIRFI_NATIVE_DISCOVERY_LOOPBACK=1` → `127.0.0.1:4188` only

### E. Validators

- [ ] `pnpm validate:native-v1-core` exits 0
- [ ] `pnpm validate:native-oracle` exits 0 **or** skipped with written reason (no live Oracle socket from this Mac)
- [ ] `pnpm validate:testnet-public-ready` exits 0 **or** records remaining public blockers honestly

### F. Explicit non-claims

- [ ] Graph/Passport pages still 503 / unavailable — accepted for Dec 1
- [ ] No homepage flip
- [ ] No trading unlock on Vercel
- [ ] No production indexer start justified by this checklist alone

---

## Observable proof of completion

Native 46630 Dec 1 bar is met when:

1. Hosted trading lock validator passes.
2. At least one unlocked local/testnet path through create→trade (or graduate) is evidenced.
3. Graph/Passport remain documented as deferred, not silently claimed live.
4. DB name isolation from Discovery and Agents is validated.

Until those hold, native launchpad is **partial**, not complete.
