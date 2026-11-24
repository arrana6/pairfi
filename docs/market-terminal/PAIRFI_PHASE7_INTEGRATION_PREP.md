# PairFi Phase 7 — Safe Integration Preparation

**Date:** 2026-11-24  
**Status:** Preparation only — no merges, cherry-picks, rebases, pushes, deploys, or migrations performed  
**Integration worktree:** `/Users/arcrypto/Documents/PairFi/pairfi-integration-prep`  
**Integration branch:** `integration/phase7-prep` @ `bb33b18`

---

## 0. Workspace verification (before any action)

| Window | Path | Branch | HEAD (verified) | Dirty | Notes |
|---|---|---|---|---|---|
| **0 — Terminal UX** | `/Users/arcrypto/Documents/PairFi/pairfi-watch` | `codex/pairfi-watch` | `bb33b18` | `.tmp-qa-probe/`, integration readiness report untracked | Same Cursor app window as Chat 0 |
| **1 — Discovery** | `/Users/arcrypto/Documents/PairFi/terminal-native-transport-fix` | `candidate/agents-saved-scope-execution` | `c63befe` | **199** porcelain paths | Primary git dir; indexer still running |
| **2 — Evidence** | `/Users/arcrypto/Documents/PairFi/pairfi-evidence-engine` | `feat/pairfi-evidence-engine` | `a3763d2` | clean | Second Cursor window |
| **Integration (new)** | `/Users/arcrypto/Documents/PairFi/pairfi-integration-prep` | `integration/phase7-prep` | `bb33b18` | clean | Created for Phase 7 only |

**Important:** All four paths are worktrees of **one** repo (`arrana6/pairfi`). Different Agent chats do **not** automatically isolate worktrees — paths were verified explicitly.

**Preserved commits still exist:** `bb33b18`, `c63befe`, `a3763d2` — verified via `git rev-parse`.

**Existing windows untouched after worktree create:** W0/W1/W2 HEAD + W1 dirty count (199) unchanged.

---

## 1. New integration worktree

| Field | Value |
|---|---|
| Path | `/Users/arcrypto/Documents/PairFi/pairfi-integration-prep` |
| Branch | `integration/phase7-prep` |
| Baseline | `bb33b18` (`fix(terminal): show markets when ranking fails, prefer pair symbols`) |
| Created with | `git worktree add -b integration/phase7-prep … bb33b18` |
| Remote | local-only so far (not pushed) |

---

## 2. Verified baseline commits

### Window 0 — Terminal UX tip
- `bb33b18` — densified Terminal, ranked-board fallback, fail-closed Preview BFF consumers

### Window 1 — Discovery preserve series (`cde13af..c63befe`)
1. `b295ef9` — canonical indexing Prisma models + operational SQL  
2. `bc1cc50` — live indexer, coverage, receipts, history-gap, canonical recovery  
3. `9cd5f2a` — query/API, hosted reads, rate limits, home catalog helpers  
4. `c63befe` — canonical + V3 validators + discovery storage test tweak  

Also on W1 tip (pre-preserve, shared with W2 tip base): Graph/bootstrap/docs commits `db33171`…`cde13af`.

### Window 2 — Evidence preserve series (`cde13af..a3763d2`)
1. `a0a0e9d` — investigation Prisma models + migration  
2. `6d3ce8c` — evidence library + Terminal contract doc  
3. `aa7a819` — investigation/monitoring APIs + validators  
4. `a3763d2` — starter kit + eslint/tsconfig excludes  

### Divergence fact
- Merge-base(W0, W1) = merge-base(W0, W2) = `c000cf5`  
- `bb33b18` and `c63befe` have **diverged** (neither is ancestor of the other)  
- Blind `git merge` of full W1 tip into W0 produces **~35 “changed in both”** paths (`git merge-tree`)

---

## 3. Exact commit integration order (proposed — not executed)

**Do not merge whole branches.** Prefer selective application onto `integration/phase7-prep`:

### Phase A — Keep Terminal UX (already present)
Baseline is already Window 0. **Never replace** these with W1 dirties/older UI:
- `app/(public)/discovery/**`
- `components/discovery/discovery-chart.tsx`
- `components/terminal/**`
- `hooks/use-api.ts`
- densified screener/workspace on W0

### Phase B — Discovery data plane (from W1 preserve only)
Apply in order, with conflict resolution rules below:
1. `b295ef9` (schema/migration/generated/operational)  
2. `bc1cc50` (indexer + integrity libs)  
3. `9cd5f2a` (queries/APIs/home/http/hosted-environment) — **manual resolve** vs W0 BFF  
4. `c63befe` (validators) — expect `validate:v3-discovery` UI assert gap  

Optional later: evaluate pre-preserve Graph/bootstrap commits (`db33171`…`cde13af`) separately; not required for Evidence.

### Phase C — Evidence plane (from W2 preserve only)
After Discovery schema is on the integration branch:
1. `a0a0e9d` — merge investigation models into **already-updated** `prisma/schema.prisma` (additive)  
2. `6d3ce8c` — mostly additive `lib/intelligence/**`  
3. `aa7a819` — additive APIs + validators; merge `package.json` scripts surgically  
4. `a3763d2` — starter + eslint/tsconfig excludes  

**Avoid** merging full `a3763d2` tip as a branch merge into W0: tip also contains host/Graph commits that conflict with W0 Discovery API paths.

### Phase D — Regenerate / validate (approval-gated later)
- Regenerate Prisma client **only inside integration worktree** after schema union  
- Run offline validators; **do not** apply migrations to live Colima DBs until approved  

---

## 4. Conflicting files and proposed resolutions

### 4.1 High-risk: W0 ↔ W1 (`git merge-tree` “changed in both” — 35 paths)

| Area | Paths | Resolution |
|---|---|---|
| Discovery API routes | `app/api/discovery/**` (9 routes) | **Manual merge:** keep W0 fail-closed / `discoveryFailure` behavior; take W1 rate-limit wrapper (`withPublicRateLimit`), richer market/candle payloads, quarantine-aware fields |
| BFF core | `lib/discovery/remote.ts`, `queries.ts`, `queries-local.ts` | **Manual merge:** W0 already has `DiscoveryReadError` / fail-closed messaging; fold in W1 `hostedEnvironment()`, 6h rollup, signal/abort improvements |
| Engine/indexer shared | `indexer/discovery/index.ts`, `lib/discovery/{engine,persist,live-storage,rpc,identity,types,storage,graph-model,pair-sql}` | Prefer **W1** for indexer integrity; re-check any W0-only honesty fixes |
| Home catalog | `lib/home/{markets,catalog-query,ranking,search,remote-markets,native-public}` | Prefer **W1** for quarantine/V3 venue/gainers helpers; ensure Terminal screener on W0 still compiles against exported types |
| Discovery API server scripts | `scripts/discovery-api/{queries,server,README}.md` | Prefer **W1** writer/API improvements; keep W0 Preview boundary docs if stronger |
| Validators | `scripts/validate-discovery-storage.ts`, `validate-pair-graph.ts`, `validate-pair-passport.ts` | Merge carefully; pair-passport/graph validators on W0 may assert densified UI copy |
| `package.json` | scripts | **Surgical:** add W1 discovery validator scripts only; do not drop W0 scripts |

### 4.2 W0 ↔ W2 (full tip merge noise)
Full `a3763d2` also conflicts on Discovery API/remote because shared pre-preserve commits diverge from W0.  
**Mitigation:** apply **Evidence preserve commits only** after Phase B → conflicts shrink to roughly `package.json`, `prisma/schema.prisma`, `eslint.config.mjs`, `tsconfig.json`, native route registry.

### 4.3 W1 ↔ W2 shared touchpoints
| File | Resolution |
|---|---|
| `prisma/schema.prisma` | Union: keep W1 canonical/quarantine/receipt/gap models **and** W2 investigation models |
| `package.json` | Union scripts: discovery validators + evidence validators |

### 4.4 Explicit non-goals
- Do **not** bring W1’s remaining **199 uncommitted** paths  
- Do **not** overwrite densified Terminal UX with W1 older UI  
- Do **not** start a second indexer from the integration worktree  

---

## 5. Prisma and API reconciliation plan

### 5.1 Schema union (logical)

**From W1 (Discovery integrity):**  
`CanonicalBlock`, `CanonicalRecovery`, `PairQuarantine`, `TokenQuarantine`, `PriceHistoryGap`, `NativeHolderDelta`, `DiscoverySwapReceipt`, `DiscoveryHistoryGap` (+ relation fields on existing models)

**From W2 (Evidence):**  
`MarketInvestigation`, `MarketInvestigationEvidence`, `MarketMonitoringRule`

**Migrations (ordered later, not applied now):**
1. `prisma/migrations/20261105110000_canonical_indexing/` (W1)  
2. `prisma/migrations/20261123130000_market_investigations/` (W2)  

Timestamps already order correctly (Nov 5 → Nov 23).

**Operational SQL (W1):** `prisma/operational/pairfi_discovery_*.sql` documents `pairfi_discovery` naming — see DB naming below.

**Generated client:** W1 committed a large `lib/generated/prisma/**` update. After schema union in integration WT, regenerate **there only** (approval-gated). Do not regenerate in W0/W1/W2 worktrees during prep.

### 5.2 Database naming

| Role | Expected name | Observed (Colima) |
|---|---|---|
| Discovery catalog (local live) | docs often say `pairfi_discovery` | **`pairfi`** on `pairfi-postgres-1` |
| Evidence | `pairfi_evidence_dev` via `INTELLIGENCE_DATABASE_URL` | verified earlier on `:54329` |
| Native | `pairfi_native_46630` / `pairfi` | separate |

**Integration requirement:** configure explicit URLs; do not assume name `pairfi_discovery`. Evidence readonly mode (`PAIRFI_INTELLIGENCE_DISCOVERY=readonly` + `DISCOVERY_DATABASE_URL`) must point at the **same** catalog the indexer writes (`pairfi` today).

### 5.3 Discovery API / BFF compatibility

| Concern | Plan |
|---|---|
| Preview / Vercel | Keep W0 rule: `PAIRFI_DISCOVERY_API_URL` + token only; **never** Discovery/Agents DB on `VERCEL=1` |
| Hosted detection | Take W1 `lib/server/hosted-environment.ts`; replace brittle `VERCEL===1` checks |
| Fail-closed | Keep W0 `DiscoveryReadError` / non-empty-catalog-on-failure semantics when merging `remote.ts` |
| Rate limits | Take W1 `withPublicRateLimit` on public Discovery routes |
| Local Next reads | Local may use `DISCOVERY_DATABASE_URL` / DB name `pairfi`; Preview uses HTTPS BFF |

### 5.4 Auth / session (Evidence)

- Investigations use `readAgentOwnerId()` — same agent session cookie as Agents  
- No session → **401**; wrong owner → **404**  
- Terminal wiring remains deferred until Discovery data trustworthiness is accepted  

### 5.5 Evidence API contract (unchanged)

- `POST/GET /api/intelligence/investigations`  
- `GET .../:id`, `GET .../:id/evidence`, `POST .../:id/follow-up`  
- `POST/GET /api/intelligence/monitoring`, `POST .../:id/evaluate`  
- Docs: `docs/intelligence/terminal-integration.md`  
- Venues in contract: `uniswap-v2` / `uniswap-v4` (not V3)

### 5.6 V3 validator vs live venues

- W1 `validate:v3-discovery` asserts UI `venueId==='uniswap-v3'` on market page  
- Densified W0 UI + deliberately unstaged W1 UI do **not** satisfy that assert today  
- Live indexing focus remains V2/V4; V3 registration may be documented/disabled  
- **Plan:** keep validator offline for adapter fixtures; relax or split UI assertions before requiring green on integration branch  

### 5.7 Shared config / scripts

- Merge `package.json` scripts surgically (discovery + evidence validators)  
- Native route registry (`scripts/native/routes.json`) needs Evidence routes from W2  
- eslint/tsconfig: exclude `pairfi-evidence-engine-starter`  

---

## 6. Required environment configuration (integration WT / local)

### Discovery writer / local Terminal (data plane)
- `DISCOVERY_DATABASE_URL` → local catalog (**currently `pairfi`**, not necessarily `pairfi_discovery`)  
- RPC / chain 4663 settings as already used by running indexer  
- Do **not** point integration WT at production writers  

### Preview / hosted Terminal
- `PAIRFI_DISCOVERY_API_URL`  
- `PAIRFI_DISCOVERY_API_TOKEN`  
- Forbidden: `DISCOVERY_DATABASE_URL`, `AGENTS_DATABASE_URL` on Vercel  

### Evidence
- `INTELLIGENCE_DATABASE_URL` → `pairfi_evidence_dev`  
- Optional: `PAIRFI_INTELLIGENCE_DISCOVERY=readonly` + `DISCOVERY_DATABASE_URL` (read-only SELECT)  
- Agent session for investigation routes  

### Explicit non-config
- No trading unlock vars  
- No production credentials in integration WT  

---

## 7. Safe validations performed (prep)

| Check | Result |
|---|---|
| Commit existence (`bb33b18`, `c63befe`, `a3763d2`) | OK |
| Worktree create without touching W0/W1/W2 | OK (HEADs + W1 dirty=199 unchanged) |
| `git merge-tree` W0←W1 | **Conflicts** (~35 changed-in-both) — listed above |
| `git merge-tree` W0←W2 full tip | Conflicts on Discovery API/remote (shared divergent host commits) |
| Prisma model set diff W0/W1/W2 | Additive sets disjoint except shared base; union is feasible |
| Migration order | `20261105110000` then `20261123130000` |
| Indexer process | Still running from W1; not restarted |
| Merges / cherry-picks / pushes / migrations | **Not performed** |

---

## 8. Remaining approvals needed before integration

1. **Approve selective application** of W1 preserve commits onto `integration/phase7-prep` with manual BFF/API conflict resolution (not blind merge).  
2. **Approve schema union + Prisma generate** inside integration worktree only.  
3. **Approve** Evidence preserve commit application after Discovery schema lands.  
4. **Decide DB naming policy:** keep Colima `pairfi` vs rename/migrate to `pairfi_discovery` (docs/operational SQL).  
5. **Approve** offline validator policy for V3 UI asserts.  
6. **Separate approval** before: push branch, Preview deploy, any `migrate deploy`, stopping/restarting indexer.  
7. **Leave W1’s 199 uncommitted paths alone** until Window 1 owner triages them.

---

## 9. Bottom line

Preparation is ready: an isolated branch/worktree exists at Window 0’s Terminal UX baseline. Window 1 Discovery preserve and Window 2 Evidence preserve can be integrated **selectively** with a known conflict set centered on Discovery API/BFF and `package.json`/`prisma/schema.prisma`. Blind branch merges are unsafe. No feature worktrees were modified; the live indexer was left running.
