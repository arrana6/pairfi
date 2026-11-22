# PairFi — Final Master Blueprint

**Status:** Approved product and technical direction (clarified plan).  
**Repo:** `/Users/arcrypto/Documents/PairFi/pairfi-watch` · branch `codex/pairfi-watch` · HEAD `d3ae151`  
**Companion docs:** [OPS-INFRASTRUCTURE-REVIEW.md](./OPS-INFRASTRUCTURE-REVIEW.md) · [PAIRFI-DEVELOPMENT-ROADMAP.md](./PAIRFI-DEVELOPMENT-ROADMAP.md) · [PAIRFI-DEPLOYMENT-CHECKLIST.md](./PAIRFI-DEPLOYMENT-CHECKLIST.md) · [AWS-16GB-RUNBOOK.md](./AWS-16GB-RUNBOOK.md) · [NATIVE-46630-TESTNET-QA.md](./NATIVE-46630-TESTNET-QA.md)

Evidence labels: **(1)** Verified existing · **(2)** Partial · **(3)** Approved direction · **(4)** Recommendation · **(5)** Future vision · **(6)** Unknown / needs verification

---

## What PairFi is becoming

A place to **discover any market** (starting with Robinhood Chain), **understand it with honest data and AI agents**, and **launch/trade PairFi-native pairs** on 46630 — designed so more chains plug in later without rewriting the product.

Users browse and search Discovery markets, open charts with freshness, run agents that explain opportunities with evidence and deep-link to the right market, and create/trade native pairs on unlocked/testnet. On Hosted Preview, trading stays locked until verified.

---

## 1. Multi-chain product vision

**Positioning (5):** *Any asset. Any pair. Any market.* — chain-agnostic market identity + agent observation; chain-specific execution/indexer adapters.

| Network | Role now | Role later |
|---|---|---|
| **Robinhood Chain 4663** | External Discovery terminal (V2/V4 pools PairFi indexes) | Flagship discovery + intelligence |
| **Native 46630** | PairFi launchpad (create, curve, graduate, fees) | Flagship execution + PairFi-native markets |
| **Ethereum / BNB / Solana** | Not in product surfaces | Discover/compare first; launchpad adapters only when contracts + compliance exist |

**Discovery across networks (4):** Keep `marketKey = chainId:venueId:poolId` (`lib/terminal/market-ref.ts`). Per-chain indexers write chain-scoped catalogs (start: one `pairfi_discovery` with `chainId`). Cross-chain Pair Graph / Passport are **stubs today (2)** — Graph as a later read model over Discovery(+native) APIs, not a fourth DB.

**First-release complexity control (3)+(4):** Ship **only RH 4663 + 46630**. Keep `chainId` in IDs/APIs/agent observations. No Solana/ETH/BNB indexer work before AWS + RH path is certified. Graph/Passport deferred — not Terminal v1 blockers.

---

## 2. Main Agentic Terminal

**Recommendation (4): Central product experience**, not a side feature. Individual agent dashboards and `IntelligenceSlot` are parts of it.

| Surface | Role | Status |
|---|---|---|
| **`/agents` hub** | Opportunities, alerts, fleet status, Ask PairFi, deep-links, hunters | Partial → hub composition with Watchers & Hunters |
| **My Agents / create / detail** | Templates, pause/resume, history, evidence, signals | Strong (1) |
| **Market `IntelligenceSlot`** | Market-scoped Ask / Why / Watch + hunter panels | Slot + Ask/Why/Watch + hunter panels |
| **Screener / market pages** | Data plane; agents deep-link via `discoveryMarketHref` | Terminal v1 (1) |

**User journey (4):** Open hub → alerts + scored opportunities + agent status → create/configure agent (NLH, Whale, Momentum, RWA, Pair Hunter, Custom) → observe → signal → score → suggest → optional propose (`PROPOSE_PAIR`) → **execute locked** → evidence always shown → CTA opens exact Discovery or native market → market slot shows context Ask/Why/Watch + hunter panels.

**Distinguish:** Hub = intelligence home; My Agents = fleet mgmt; Templates = blueprints; IntelligenceSlot = embed on one market.

**Continuous monitoring:** Local/manual runs verified (1). Durable hosted scheduler needs AWS agents API+worker (6 until provisioned).

---

## 3. Three-database architecture

| DB | Owner | Writers | Readers | Isolation |
|---|---|---|---|---|
| **`pairfi_discovery`** | Discovery plane | Discovery indexer / persist | Discovery API; local Next via `@/lib/discovery/db` | Name enforced; never Vercel process |
| **`pairfi_native_46630`** | Native plane | Native indexer / unlocked app writes | Native APIs / `@/lib/db` | Refuses discovery URL/name |
| **`pairfi_agents`** | Agents plane | Agents API/worker | Agents UI via API or local Prisma | Canonical + allowlisted preview/runtime/AWS names; refuses discovery/native |

**Infra (4):** Phase-1 AWS = **one PG 16 instance, three databases**. Separate instances later only if blast-radius demands it. Oracle stays thin Discovery API — do not add agents/indexer load there.

```
Browser → Vercel Next → HTTPS → Discovery API → pairfi_discovery
                      → HTTPS → Agents API    → pairfi_agents
                      → HTTPS → Native path   → pairfi_native_46630
Discovery indexer → pairfi_discovery only
Native indexer    → pairfi_native_46630 only
Agents worker     → Agents API + HTTPS observe Discovery/Native (never Discovery Prisma)
```

Hosted frontend never opens Discovery/Agents DB sockets. Migrations, backups, and app integration are mandatory — UI without PG is not done.

**Boundary fixes already in the dirty tree (do not casually reopen):**

| Path | Change |
|---|---|
| `lib/intel/loader.ts` | DYOR local: Discovery via `@/lib/discovery/db`; native via `@/lib/db`; refuse `VERCEL=1` |
| `lib/intel/terminal/history.ts` | Local Discovery candles/swaps via discovery client; HTTP when `VERCEL=1` or Oracle configured |
| `lib/agents/db.ts` | Canonical `pairfi_agents` + allowlisted names; refuse discovery/native |
| `scripts/validate-agents-database.ts` | Name-gate unit test (no socket) |

---

## 4. AWS timing — Option B (chosen) + fresh primary

**Do not purchase before December 1.** Continue development on existing infrastructure; purchase/provision the 16 GB AWS VM **on or after December 1**.

**Database decision (locked):** AWS is the permanent primary backend. Create three **fresh, empty** databases (`pairfi_discovery`, `pairfi_native_46630`, `pairfi_agents`) and initialize with reviewed Prisma migrations. **No bulk migration or restore** from Oracle or preview. Oracle/preview stay temporary reference until AWS is verified; retire only after verification. Selective historical recovery only when inspection proves a need (reviewed controlled process).

Target AWS: one 16 GB VM — PG16 (3 empty DBs → migrate), Discovery API, Discovery indexer, Agents API+worker, backups/monitoring; Vercel stays frontend over HTTPS APIs only.

See [AWS-16GB-RUNBOOK.md](./AWS-16GB-RUNBOOK.md).

---

## 5. Measurable completion criteria

Complete only with observable proof — not source existence or unit scripts alone.

- **Layer 1 Terminal v1:** Screener/search/workspace/5m·1h/freshness exist. Incomplete: certified Preview windows; homepage still `/discovery`. Proof: validators + manual screener→detail. Locked: homepage flip; rankings boards.
- **Layer 2 intelligence:** Windows/freshness UI exist. Incomplete: host API without four-file hydrate; uncertified 55440. Proof: `/markets` windows when indexed; harness PASS on certified bins or honest FAIL.
- **Main Agentic Terminal:** `/agents` surfaces + Watchers & Hunters hub. Incomplete: hosted continuous monitoring. Proof: create→run→evidence→open Discovery link.
- **Individual agents:** Five hunters + custom + Scout/DYOR/Builder. Slot hunter panels present. Incomplete: email; execute. Proof: one local run/template with evidence; execute locked.
- **Discovery indexing:** Indexer/once-mode/venue parents exist. Incomplete: authorized certified ingest; hosting. Proof: once-mode exit 0; cursors certify; harness PASS subset. Locked: production indexer without approval.
- **PostgreSQL:** Schemas + three clients + boundary fixes. Incomplete: AWS fresh primary placement + backups. Proof: empty DBs created; Prisma migrate per DB; preflight name gates; no cross-DB URL equality; no Oracle bulk restore used as init.
- **RH 4663:** Terminal + models. Proof: real pool rows + charts from indexed data.
- **Native 46630:** Launch/trade/graduate/portfolio/fees. Incomplete: Graph/Passport; V4 default-off. Proof: local unlocked testnet path; hosted trading lock on. See [NATIVE-46630-TESTNET-QA.md](./NATIVE-46630-TESTNET-QA.md).
- **Hosted Preview:** Vercel + API envs; windows after API redeploy; trading lock. Locked: Discovery/Agents DB URLs on Vercel.
- **Security/production:** Locks hold; no secret commits; backup restore drill; explicit unlock approvals.

---

## 6. December 1 delivery review

**Must before Dec 1 (local, no AWS buy):** Freeze Terminal v1; keep boundaries; Agentic Terminal hub + slot hunter wiring + local worker smoke; native testnet QA checklist; AWS runbook ready; this blueprint.

**Defer:** Categories/trending boards; email; execute/unlock; homepage flip; Solana/ETH/BNB indexers; Graph/Passport full product; Redis.

**RPC-gated:** Certified `DISCOVERY_ONCE` + candle harness PASS (`APPROVED ONE-SHOT` required).

**Infra-gated (after Dec 1):** Fresh AWS PG16 + three empty DBs; Prisma init; Discovery/Native/Agents APIs; validation; optional selective recovery; then Preview cutover; durable agents scheduler; certified ingest (`APPROVED ONE-SHOT`); scale backups.

**Risks:** Dirty-tree conflicts; scope creep to multi-chain/rankings; waiting on Oracle instead of coding; treating FAIL-41 as engineering failure.

---

## 7. After-approval task map

| Task | Roadmap home | Status |
|---|---|---|
| docs-consolidate | M0/M7 | This file + aligned OPS/roadmap/checklist |
| m2-db-boundaries | M2 | Largely done; validators verify |
| m5-agents-slot | M5 | Hub + IntelligenceSlot hunter panels + local worker smoke |
| m6-native-qa | M6 | Native testnet QA checklist; Graph/Passport deferred |
| m7-aws-runbook | M7 / Option B | AWS-16GB-RUNBOOK.md (fresh primary; no bulk migrate) |
| ops-gated | M3/M4 | **Not executed** — see [OPS-GATED.md](./OPS-GATED.md); needs `APPROVED ONE-SHOT` and/or Oracle four-file deploy approval |

---

## Path to finished

Lock Terminal v1 → finish agent UX + native QA locally by Dec 1 → buy 16 GB AWS after Dec 1 → create three empty DBs + Prisma init → stand up APIs/indexers/agents on clean schemas → validate + backup drill → optional selective historical recovery → point Preview at HTTPS APIs → certify Discovery ingest (`APPROVED ONE-SHOT`) → retire Oracle after verify → testnet → security → controlled unlock → public launch.
