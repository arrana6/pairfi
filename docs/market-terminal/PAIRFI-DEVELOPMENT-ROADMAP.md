# PairFi — development roadmap

**Date:** 2026-11-14 (aligned with Master Blueprint)
**Canonical direction:** [PAIRFI-MASTER-BLUEPRINT.md](./PAIRFI-MASTER-BLUEPRINT.md)
**AWS timing:** Option B — purchase 16 GB AWS **after December 1**. Fresh primary DBs (no Oracle/preview bulk restore) — [AWS-16GB-RUNBOOK.md](./AWS-16GB-RUNBOOK.md).
**Repo:** `/Users/arcrypto/Documents/PairFi/pairfi-watch` @ `codex/pairfi-watch` `d3ae151700e8df206feca6ad4853a0000fd17d75`
**Dirty porcelain:** preserved.
**Inputs:** Master Blueprint, `OPS-READINESS.md`, `WAVE2-FINAL.md`, `F-FINAL.md`, `OPS-RESUME.md`, `OPS-REDEPLOY.md`, `OPS-HOST.md`, `OPS-CANDLE-VERIFY.md`, working tree.

No commit, deploy, homepage flip, trading unlock, indexer, or 55440 write without explicit approval.

### Sprint deferral (approved 2026-11-19)

**Do not implement in the current completion sprint:** Trading Copilot orchestration, Simulated Trading Engine / paper portfolio, Autopilot Trading Agent, authorized real-money agent execution, Pair Graph / Pair Passport expansion. Keep catalog roadmap cards and execution locks as-is. Finish Terminal, Discovery app integration, and observe-only Agents first.

---

## Completed (source)

Wave 2 is **GO in source**. Homepage flip is **NO-GO**.

| Area | Evidence |
|---|---|
| Screener, search, new markets | `app/(public)/discovery/page.tsx`, `components/terminal/market-screener.tsx`, `validate-layer1-screener` |
| Market detail and 5m/1h chart | `market-workspace.tsx`, `discovery-chart.tsx`, `terminal-chart.ts`, chart + detail validators |
| Layer 2 seams, not a Layer 2 product | `IntelligenceSlot`, `lib/terminal/market-ref.ts`, `docs/market-terminal/LAYER2_EXTENSION_POINTS.md` |
| Terminal windows contract | `terminal-metrics.ts`, `terminal-metrics-sql.ts` tag `layer1:terminal-windows`, view `windows` / `freshness` |
| UI primitives and chrome | `components/terminal-ui/**`, header/footer, `globals.css` |
| Discovery DB client | `lib/discovery/db.ts` requires `pairfi_discovery` and refuses Vercel and cross-URL reuse |
| Local catalog reads on that client | `queries-local.ts` (native `token` / `protocolState` stay on `@/lib/db`), `lib/home/markets.ts` |
| Intel local Discovery reads | `lib/intel/loader.ts` uses `@/lib/discovery/db` and throws on `VERCEL=1`. `lib/intel/terminal/history.ts` uses `@/lib/discovery/queries` when `VERCEL=1` or the oracle is configured, and `@/lib/discovery/db` otherwise. |
| Agents name gate | `lib/agents/db.ts` + `scripts/validate-agents-database.ts`. Canonical `pairfi_agents`, plus the three committed preview/harness names. |
| Once-mode stop helpers | `onceModeShouldStop` / `isPersistentTransportRpcError` in dirty `lib/discovery/rpc.ts` and the indexer. Not executed. |
| Venue parent before market upsert | dirty `lib/discovery/persist.ts`. Empty-catalog insert was not replayed. |
| Trading lock and home href | `TERMINAL_HOME_HREF` is `"/discovery"`. Hosted trading stays locked. |

`F-FINAL.md` (2026-11-10) still says `queries-local` imported `@/lib/db` for catalog reads. The working tree has since moved those reads. The integration validator now asserts the discovery client, the native alias, and the intel split.

## In progress (dirty, not shipped)

31 modified and 24 untracked paths at session start. Schema `prisma/schema.prisma` is clean. The important uncommitted groups:

- Discovery API window hydrate (`scripts/discovery-api/queries.ts`, `view.ts`, untracked metrics modules)
- Local/remote query split and home/search
- Terminal screener, workspace, intelligence slot, terminal-ui
- Indexer once-mode and persist venue parent
- Layer 1 validators, candle harness, discovery preflight

## Missing or not operational

| Gap | DB dependency | Blocker |
|---|---|---|
| Four-file API on a real host | Reads `pairfi_discovery` | Stay-on-Oracle vs new 16 GB AWS. Restart not approved while that is open. |
| Certified 4663 candles | Writer into `pairfi_discovery` | FAIL-41 on 55440. Ingest needs `APPROVED ONE-SHOT` and a rotated RPC. Not on the 2 GB Oracle guest. |
| Live screener population | Discovery writer + API | No indexer running. Hosted preview has no redeploy evidence for `windows`. |
| Reorg-safe rewind | Discovery checkpoints | Advance-only. Derived rebuild is a separate design. **NO-GO** to claim recovery. |
| Homepage is the terminal | None for the flag; needs real Discovery data before a flip | Flip unauthorized. |
| Trading unlock, native launchpad | `pairfi_native_46630` | Out of scope. Locked. |
| Agents on the integrated host | `pairfi_agents` separate from the other two | Historical agents VM is not the Discovery host. Move is last and unapproved. |
| Production backups and a restore drill | All three databases | No AWS host yet. Do not drill against Oracle. |
| Browser E2E of screener, detail, search | Discovery API with real rows | Not claimed. Validators are source and fixture checks. |

## Tests

Safe without a database socket: discovery read/write preflight, `validate-discovery-database`, `validate-agents-database`, `validate-layer1-metrics`, screener, chart, market detail, layer2-ready, integration, ui primitives, `validate-market-discovery`.

Do not run in this program without a new approval:

- `validate-layer1-metrics-db.ts` and `validate-launch-round1-integration.ts` (they write a disposable database)
- `discovery-memory-preflight.ts` (opens `DATABASE_URL`, refuses port 55440, still a live connection)
- `validate-discovery-candles-vs-swaps.ts` against 55440 (read-only, but the FAIL-41 baseline is already recorded and this session does not touch that cluster)
- `pnpm discovery:indexer` and anything with `DISCOVERY_ONCE`

## Milestones (aligned with Master Blueprint)

1. **M0 — docs + Option B + fresh primary.** Master Blueprint approved. AWS purchase deferred until after Dec 1. Runbook = empty DBs + Prisma init (no bulk migrate).
2. **M1 — boundaries stay green.** Local validators for the three database names. Source state includes intel/agents boundary fixes.
3. **M2 — empty integrated Postgres on AWS.** After post–Dec 1 purchase: create `pairfi_discovery`, `pairfi_native_46630`, `pairfi_agents`; roles; Prisma migrate one DB at a time. No fake markets. No Oracle dump.
4. **M3 — Discovery API with terminal windows.** Build, tag count ≥ 1, install on AWS against the fresh discovery DB (prefer; Oracle four-file needs separate ops approval).
5. **M4 — one certified ingest.** Rotated RPC, `APPROVED ONE-SHOT`, then read-only candle re-check. Not the current 41 mismatches. **ops-gated.** Not implied by fresh DB init.
6. **M5 — Agentic Terminal + preview spot check.** Hub Watchers & Hunters, IntelligenceSlot hunter panels, local worker smoke; then one screener/detail/handoff with real `windows` or explicit coverage reason.
7. **M6 — native QA + agents on fresh DBs.** Native checklist; Graph/Passport deferred. Agents last on `pairfi_agents`. Optional selective recovery from old DBs only with review.
8. **M7 — homepage flip and trading.** Still unauthorized. Not implied by M5 or AWS init.

## Priority order (Dec 1 coding track)

1. Keep Oracle at Discovery API + existing Postgres. No indexer there.
2. Do not purchase AWS before Dec 1; finish local Dec 1 bar + [AWS-16GB-RUNBOOK.md](./AWS-16GB-RUNBOOK.md).
3. Leave FAIL-41 uncertified until an approved ingest on the non-Oracle writer.
4. Install the four-file bundle only with explicit ops approval (prefer post–purchase AWS).
5. After purchase: create three **empty** databases on AWS; Prisma-migrate each; do **not** bulk-restore Oracle or preview into them.
6. Keep Next on the HTTP APIs (`VERCEL=1` must not open Discovery or agents Postgres).
7. Run the local no-socket validators on every boundary edit.
8. Re-check candles only after M4.
9. Do not flip `TERMINAL_HOME_HREF` and do not unlock trading.
10. Stand agents last on `pairfi_agents`; do not point agents SQL at `pairfi_discovery`. Retire Oracle only after AWS verify.
