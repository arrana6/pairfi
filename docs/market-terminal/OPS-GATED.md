# Ops-gated work (not in Dec 1 coding track)

**Status:** Documented gate only. **Not executed** unless a fresh operator `APPROVED` sentence says so.  
**Canonical direction:** [PAIRFI-MASTER-BLUEPRINT.md](./PAIRFI-MASTER-BLUEPRINT.md)  
**AWS sequence:** [AWS-16GB-RUNBOOK.md](./AWS-16GB-RUNBOOK.md)

These actions require a fresh, explicit operator sentence. Coding agents must not start them from product/docs approval alone.

---

## Locked infrastructure decision (docs aligned; guest launched, stack not installed)

- Mumbai **`m7g.xlarge`** (`ap-south-1`, 16 GiB, **ARM64**) is PairFi’s **permanent primary** DB/backend environment. EC2 is up; `/dev/nvme1n1` unmounted; PostgreSQL and APIs are **not** installed until `APPROVED`.
- Initialize with **three fresh empty** databases + Prisma migrations — **no bulk migration** from Oracle or preview. Canonical agents name: **`pairfi_agents`** (preview allowlist may include `pairfi_terminal_agents_preview`).
- Oracle/preview remain temporary reference until AWS is verified; retire only after verification.
- Selective historical recovery (if any) needs its **own** reviewed approval — never a full catalog overwrite.
- Vercel gets `PAIRFI_DISCOVERY_API_URL` + bearer only — **never** `DISCOVERY_DATABASE_URL` or `AGENTS_DATABASE_URL` on `VERCEL=1`.

This document does not authorize SSH, disk format, migrate, service start, or Vercel env mutation.

---

## Gates

| Gate | Required operator sentence | What it unlocks |
|---|---|---|
| **AWS disk / PG / Prisma / API install** | Explicit approval naming Mumbai `m7g.xlarge` and the phase (nvme1n1 / PG16 / empty DBs / migrate / Discovery API) | Phases 0b–4 of [AWS-16GB-RUNBOOK.md](./AWS-16GB-RUNBOOK.md) |
| **Vercel Discovery URL/token** | Explicit approval to set/update Preview (or Production) `PAIRFI_DISCOVERY_API_URL` + bearer | HTTPS cutover only; never DB URLs |
| **Selective historical recovery** | Explicit approval naming which rows/tables and source host | Controlled export-import only; never bulk restore onto primary |
| **Production cutover** | Explicit approval after Phase 5 validation | Point Vercel/tunnels at AWS HTTPS APIs |
| **Oracle / preview retirement** | Explicit approval after AWS verification | Decommission old DB infra |
| **APPROVED ONE-SHOT** | Must contain the literal phrase `APPROVED ONE-SHOT` plus rotated RPC in process env | `DISCOVERY_ONCE` / certified Discovery ingest on the AWS writer |
| **Oracle four-file deploy** | Explicit “APPROVED Oracle four-file Discovery API install/restart on pairfi-vnic” | Temporary Oracle-only API update (prefer AWS after purchase) |
| **Homepage flip** | Separate approval | Change `TERMINAL_HOME_HREF` off `/discovery` |
| **Trading unlock** | Separate approval | Hosted trading; native unlock on Preview |

---

## Current state (do not treat as done)

- Mumbai Discovery API + Cloudflare Quick Tunnel were stood up under separate Phase 3/4 approvals; Vercel Preview BFF → tunnel can return **200** for `/api/discovery/status` and `/api/discovery/markets`
- **Empty `markets: []` on Preview is expected until ingest:** the HTTPS path works; the Discovery catalog has no certified writer population yet. A **503** is a different fact (unavailable). Do not describe a 503 as an empty catalog.
- Local webpack on 2026-11-20 (`127.0.0.1:4174`, no `DISCOVERY_DATABASE_URL`) returned **503** `DISCOVERY_DATABASE_URL is not configured` for `/api/discovery/status` and `/api/discovery/markets`. That is the local unset-URL case, not a populated catalog and not permission to ingest.
- The historical Preview alias `pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app` returned **410** `The deployment has been removed` on 2026-11-20 (read-only GET). It is not a live Preview to accept. A new Preview needs its own approval. Do not mutate Vercel env from this note.
- `DISCOVERY_ONCE` / **`APPROVED ONE-SHOT`** ingest remains **gated** — this is what blocks populated Discovery markets (not BFF auth, once URL/token are correct)
- FAIL-41 on legacy 55440 remains **uncertified**; do not treat it as the AWS writer baseline
- No bulk dump/restore onto Mumbai primary authorized
- Trading unlock and homepage flip remain closed
- Trading Copilot / Simulated Trading Engine / Autopilot are **product-deferred** (not ops gates) — do not implement in the completion sprint

---

## Isolation and hosted boundaries (must survive every ops step)

- Vercel communicates with Discovery and Agents over **authenticated HTTPS only** — never `DISCOVERY_DATABASE_URL` or `AGENTS_DATABASE_URL` on `VERCEL=1`
- Three databases stay isolated: `pairfi_discovery` · `pairfi_native_46630` · `pairfi_agents`
- Clients: `@/lib/discovery/db` · `@/lib/db` (native) · `@/lib/agents/db`

---

## What the Dec 1 coding track did instead

- Master Blueprint + aligned OPS/roadmap/checklist
- Fresh-primary AWS runbook (no bulk migrate)
- DB boundary validators (no socket writes)
- Agentic Terminal hub + IntelligenceSlot hunter panels + local worker smoke
- Native 46630 testnet QA checklist (Graph/Passport deferred)

When an ops gate is approved, follow [PAIRFI-DEPLOYMENT-CHECKLIST.md](./PAIRFI-DEPLOYMENT-CHECKLIST.md) and [AWS-16GB-RUNBOOK.md](./AWS-16GB-RUNBOOK.md) — do not invent a parallel procedure.
