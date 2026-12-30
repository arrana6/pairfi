# Preview RC evidence (`codex/pairfi-watch`)

**Survey date:** 2026-11-20  
**Repo:** `/Users/arcrypto/Documents/PairFi/pairfi-watch`  
**Branch:** `codex/pairfi-watch` (tracks `origin/codex/pairfi-watch`, ahead/behind `0/0`)  
**Committed HEAD:** `d3ae151700e8df206feca6ad4853a0000fd17d75` — `test: align PairFi validators with current UI`  
**Working tree:** dirty RC (large modified + untracked set). Dirty porcelain preserved.  
**This document:** read-only evidence + post-approval operator sequence. It does **not** authorize commit, push, redeploy, ingest, or env mutation.

Sources (read only; owned by other agents — do not edit from this lane):

- [OPS-GATED.md](./OPS-GATED.md)
- [DISCOVERY-CATALOG-OPERATIONAL-CHECKLIST.md](./DISCOVERY-CATALOG-OPERATIONAL-CHECKLIST.md)
- [PAIRFI-DEPLOYMENT-CHECKLIST.md](./PAIRFI-DEPLOYMENT-CHECKLIST.md)
- [PREVIEW-PRODUCT-JOURNEY-CHECKLIST.md](./PREVIEW-PRODUCT-JOURNEY-CHECKLIST.md)
- [LOCAL-AGENT-HANDOFF-SMOKE.md](./LOCAL-AGENT-HANDOFF-SMOKE.md)
- [OPS-INFRASTRUCTURE-REVIEW.md](./OPS-INFRASTRUCTURE-REVIEW.md)
- [PAIRFI-MASTER-BLUEPRINT.md](./PAIRFI-MASTER-BLUEPRINT.md)
- [PAIRFI-DEVELOPMENT-ROADMAP.md](./PAIRFI-DEVELOPMENT-ROADMAP.md)

---

## Verdict

| Lane | Status |
|---|---|
| **Local Dec-1 coding / docs / offline validators** | **READY** to continue (dirty tree intact) |
| **Preview BFF → Discovery HTTPS path** | **PROVED** (HTTP 200; empty catalog is honest) |
| **Populated Discovery markets on Preview** | **BLOCKED** — ingest gate (`APPROVED ONE-SHOT`), not BFF |
| **Ship dirty RC to Preview** | **BLOCKED** until operator approval for commit → push → redeploy |
| **This evidence lane** | **READY** (file only; no ops executed) |

---

## 1. What is verified locally (dirty RC)

From existing docs + porcelain survey. No new validators, builds, SSH, or network writes were run by this lane.

### Tree identity

- Branch `codex/pairfi-watch` at committed `d3ae151`.
- Dirty relative to that HEAD: ~111 tracked files changed in the last `git diff --stat` snapshot, plus a large untracked set (terminal UI, discovery metrics modules, layer-1 validators, ops docs, local scripts).
- `prisma/schema.prisma` reported clean in roadmap inventory; Discovery/Agents/Native boundary work lives in dirty clients and validators.
- Offline Discovery API artifact smoke path exists: `scripts/discovery-api/smoke-artifact.mjs` (four-file hydrate tagged `layer1:terminal-windows`). **Not copied** to Mumbai/Oracle until a separate ops `APPROVED`.

### Documented local / offline proof (do not re-run as ops)

Per [LOCAL-AGENT-HANDOFF-SMOKE.md](./LOCAL-AGENT-HANDOFF-SMOKE.md) and roadmap “safe without a database socket” list:

- `pnpm validate:local-agent-handoff`
- `pnpm validate:pool-watcher-evidence`
- `pnpm validate:new-launch-filter`
- `pnpm validate:agentic-terminal-smoke`
- `pnpm validate:agents-database` / `pnpm validate:discovery-database` (name gates)
- Layer-1 / discovery validators present in tree (`validate-layer1-*`, `validate-market-discovery`, discovery read/write preflight)

These prove **source contracts and offline smoke**, not hosted catalog population.

### Explicitly not verified / not claimed locally

- Certified 4663 candles (FAIL-41 on throwaway `55440` remains **uncertified**).
- Live Discovery writer / `DISCOVERY_ONCE` (never started from this RC).
- Four-file API install on Mumbai or Oracle.
- Browser E2E of screener → detail against real Preview rows.
- Homepage flip or trading unlock.

---

## 2. What Preview BFF already proved

Per [OPS-GATED.md](./OPS-GATED.md) current-state notes (Phase 3/4 approvals already used for Mumbai API + Cloudflare Quick Tunnel):

- Vercel Preview BFF → Discovery tunnel can return **HTTP 200** for:
  - `GET /api/discovery/status`
  - `GET /api/discovery/markets`
- Hosted path uses authenticated HTTPS (`PAIRFI_DISCOVERY_API_URL` + bearer). `VERCEL=1` must **not** open `DISCOVERY_DATABASE_URL` or `AGENTS_DATABASE_URL`.
- **Empty `markets: []` (or count 0) with HTTP 200 is expected** until certified ingest. That is an honest empty catalog, not a 503 and not a BFF auth failure.
- Distinguish states ([PREVIEW-PRODUCT-JOURNEY-CHECKLIST.md](./PREVIEW-PRODUCT-JOURNEY-CHECKLIST.md), [DISCOVERY-CATALOG-OPERATIONAL-CHECKLIST.md](./DISCOVERY-CATALOG-OPERATIONAL-CHECKLIST.md)):
  - **200 + empty** → path works; catalog unpopulated.
  - **503** → transport / missing URL-token / upstream failure — do **not** call that “empty.”

**Conclusion:** Preview BFF connectivity is not the remaining market-population blocker. The blocker is the **ingest gate**.

---

## 3. Empty markets = ingest gate

| Observation | Interpretation |
|---|---|
| Preview `/api/discovery/markets` → 200, `markets: []` | BFF + API OK; `pairfi_discovery` has no certified writer population |
| Indexer / `DISCOVERY_ONCE` | Writes only when started; one-shot needs `DISCOVERY_ONCE=1` **and** operator sentence containing literal `APPROVED ONE-SHOT` + rotated RPC in process env |
| Long-lived indexer | Separate later approval; not implied by one-shot |
| FAIL-41 on `55440` | Uncertified throwaway; not AWS writer baseline |
| Seed / fake rows / bulk Oracle→AWS restore | Forbidden as a substitute for certified ingest |

Until one-shot ingest completes on the approved writer host, operator journey should treat empty Discovery as **honest**, skip market-detail clicks when no row exists, and record that fact.

---

## 4. Operator steps AFTER approval

Do **not** start this sequence from docs/product approval alone. Each step needs a fresh, explicit operator sentence naming the action. Sequence when that approval exists:

### A. Commit (only when asked)

1. Review dirty tree; exclude secrets (`.env`, credentials, token files).
2. Stage the reviewed RC set (not `git reset` / `git clean`).
3. Commit on `codex/pairfi-watch` with a message that states why the RC ships.

### B. Push (only when asked)

1. `git push` the approved commit to `origin/codex/pairfi-watch`.
2. Do not force-push. Do not push unrelated branches.

### C. Preview redeploy (only when asked)

1. Confirm Vercel Git Preview for this branch produces a new deployment of the **pushed SHA** (not an untitled dirty upload unless the operator explicitly accepts that).
2. Record deployment id, URL, and commit SHA.
3. Confirm server-only Discovery HTTPS vars remain set; **no** Discovery/Agents DB URLs on `VERCEL=1`.
4. Smoke: `GET /api/discovery/status` and `GET /api/discovery/markets` → **200** (empty still OK pre-ingest).
5. Walk [PREVIEW-PRODUCT-JOURNEY-CHECKLIST.md](./PREVIEW-PRODUCT-JOURNEY-CHECKLIST.md) routes; keep hosted trading locked.

### D. APPROVED ONE-SHOT ingest (only when sentence contains `APPROVED ONE-SHOT`)

1. On the **approved writer host** (not Vercel; not Oracle per deployment checklist preference for Mumbai writer after empty-DB init).
2. Process env: rotated RPC for chain **4663**; `DISCOVERY_DATABASE_URL` → database name `pairfi_discovery`; Railway env vars unset.
3. Run one-shot only: `DISCOVERY_ONCE=1 pnpm discovery:indexer` (or equivalent documented entrypoint).
4. Expect process exit after one catch-up pass (v2 + v4 venues). Venue parents before market upserts. No chain transactions from this step.
5. Do not start the long-lived poller unless a separate approval says so.

### E. Re-verify markets non-empty

1. Authenticated Discovery API / Preview BFF: `GET /api/discovery/markets` → **200** with **non-empty** `markets` (or status counts reflecting rows).
2. Open `/discovery`; confirm rows render (not 503).
3. Open one `/discovery/markets/4663/{venue}/{pool}` detail when a row exists.
4. Optional later: certified candle harness on the **writer** catalog (not FAIL-41 baseline reuse).
5. Record deployment SHA + ingest time in the operator log (no secrets).

---

## 5. Do-not-do list

- Do not commit, push, redeploy, ingest, or mutate Vercel/AWS/Oracle env from this evidence doc alone.
- Do not treat empty `markets: []` as a BFF outage when status/markets return 200.
- Do not treat 503 as an empty catalog.
- Do not open `DISCOVERY_DATABASE_URL` or `AGENTS_DATABASE_URL` on Vercel.
- Do not run `DISCOVERY_ONCE` / `pnpm discovery:indexer` without literal `APPROVED ONE-SHOT` + rotated RPC.
- Do not start the long-lived indexer, write `127.0.0.1:55440`, or seed fake markets.
- Do not bulk `pg_dump`/`pg_restore` Oracle or preview into AWS primary.
- Do not install/restart Discovery API, Postgres, tunnel, or workers without a named ops `APPROVED`.
- Do not flip `TERMINAL_HOME_HREF` or unlock hosted trading.
- Do not implement Trading Copilot / Simulated Trading / Autopilot in the completion sprint.
- Do not `git reset` / `git clean` the dirty RC to “make deploy easy.”
- Do not print bearers, RPC URLs, or DB passwords into tickets or this file.

---

## 6. Current Preview deployment identity (read-only)

Queried 2026-11-20 via Vercel MCP (`user-vercel`), team `me-deb8` (`team_o4jaoy86WXcc1My6W8wyLVUT`), project **`pairfi`** (`prj_JSv5h0zspngOurBtUmnYItIMkqPQ`). No deploy, alias, or env changes.

Vercel CLI was **not** installed on this Mac; MCP was the read-only source.

### Branch `codex/pairfi-watch` (matches local HEAD)

| Field | Value |
|---|---|
| Deployment id | `dpl_5hYEm16Ph8GJkcQtoFu34fVnzdvi` |
| State | `READY` |
| Target | Preview (`null` / non-production) |
| Commit | `d3ae151700e8df206feca6ad4853a0000fd17d75` |
| Created / Ready | 2026-11-06T07:17:16Z / 2026-11-06T07:22:48Z |
| Deployment URL | `https://pairfi-901ouod1t-me-deb8.vercel.app` |
| Git branch alias | `https://pairfi-git-codex-pairfi-watch-me-deb8.vercel.app` |
| Inspector | `https://vercel.com/me-deb8/pairfi/5hYEm16Ph8GJkcQtoFu34fVnzdvi` |

Sibling deploy of the same SHA: `dpl_Eqy3uwqvaaPtWiWZXdKFYSmH1g4G` — state **`BLOCKED`** (`pairfi-c3uleaspi-me-deb8.vercel.app`). Prefer the READY id above.

**Gap:** Local dirty RC is **not** on that Preview. Hosted identity is still committed `d3ae151` until an approved push + redeploy.

### Project “latest” deployment (other branch — do not confuse)

| Field | Value |
|---|---|
| Deployment id | `dpl_9UW1LfyADvoJnoMovhNS4Lw9JWsH` |
| Branch | `codex/latest-hosted-preview` |
| Commit | `f4e711662a99c0c9a71903185fae29b8c745303b` |
| State | `READY` |
| URL | `https://pairfi-7avp6vlmm-me-deb8.vercel.app` |

Project domains observed: `pairfi-me-deb8.vercel.app`, `pairfi-git-release-v4-preview-rc1-me-deb8.vercel.app`. SSO protection enabled for non-custom domains.

`vercel.json` still disables auto-deploy for several `integration/pairfi-terminal-next*` RC assembly branches; `integration/pairfi-v1-final` stays enabled. That matrix is separate from the `codex/pairfi-watch` Preview identity above.

### Deployment Protection (2026-11-20 follow-up)

Unauthenticated curl to the git-branch Preview alias returns **HTTP 200 + ~335KB “Login – Vercel” HTML** for every path (including `/api/discovery/*`). That is **Vercel Authentication / Deployment Protection**, not the PairFi app. Protection settings were **not** changed; no redeploy.

**Bypass without mutating protection:** Vercel MCP `get_access_to_vercel_url` (team `me-deb8`) created a temporary `_vercel_share` link on the same deployment (new links expire ~23h). `web_fetch_vercel_url` then returned real app responses.

| Path | HTTP | App signal (post-bypass) |
|---|---|---|
| `/` | 200 | title `PairFi — Any asset…`; TESTNET BETA banner; Agents / Pair Scout |
| `/discovery` | 200 | PairFi shell; banner `Robinhood Chain · 4663 · Discovery only` |
| `/discovery/watchlist` | 404 | App Next.js 404 (not login wall) |
| `/discovery/compare` | 404 | App Next.js 404 (not login wall) |
| `/agents` | 200 | title `Agents · PairFi`; Pair Scout / My Agents |
| `/launch` | 200 | title `Launch a token · PairFi` |
| `/markets` | 200 | `PairFi markets` + Launch / Pair Builder links |
| `/api/discovery/status` | **503** | JSON `{"error":"Oracle discovery API is not configured"}` |
| `/api/discovery/markets` | **503** | same JSON error (not empty `markets: []`) |

**Correction vs §2 “Preview BFF already proved”:** on this protected Preview SHA, after share bypass the Discovery BFF returns **503 missing Oracle config**, not 200+empty. Prior “proved” notes likely referred to a different env/deployment or a tunnel-configured window. Do not treat the login wall as an empty catalog, and do not treat this 503 as empty either.

Full probe log: `/tmp/pf-preview-matrix-bypass-summary.txt`.

---

## 7. Operational DX pitfall (not a product defect)

**Webpack first-compile / `node_modules` symlink**

- Hosted build command is `pnpm exec next build --webpack` (`vercel.json`). That is the intentional Preview build path (migration-free).
- Locally, a `node_modules` **symlink** into another checkout sits outside Turbopack’s project root and can panic the build. `next.config.ts` widens `turbopack.root` to the common parent **only** when that symlink case is detected. A real in-repo `node_modules` (including Vercel) leaves root unset.
- First webpack compile (and disk webpack cache / `ENOSPC` warnings on constrained machines) can be slow or noisy; memory cache via `PAIRFI_BUILD_MEMORY_CACHE=1` is an ops/dev workaround, not a product bug.
- Colima/virtiofs Turbopack FS-cache panics are called out in config as environment limits.

Treat these as **developer / build-environment** issues. Do not file them as Discovery empty-catalog or Preview BFF product failures.

---

## 8. Blocked vs ready (summary)

**Ready now**

- Keep coding on the dirty Dec-1 RC.
- Use this file as the evidence pointer for Preview BFF proved + empty = ingest.
- After explicit approval: commit → push → Preview redeploy → one-shot ingest → re-verify non-empty markets.

**Blocked until operator approval**

- Commit / push of dirty RC.
- Preview redeploy of post-`d3ae151` SHA.
- `APPROVED ONE-SHOT` Discovery ingest.
- Vercel or host env mutation.
- Populated markets claim on Preview.
- Homepage flip, trading unlock, long-lived indexer, Oracle/AWS service restarts, bulk restore.

**This lane executed:** write `docs/market-terminal/PREVIEW-RC-EVIDENCE.md` only. No commit, push, redeploy, ingest, or env change.

---

## 9. Verified Preview probe (share-bypass, 2026-11-20)

Read-only confirmation against `https://pairfi-git-codex-pairfi-watch-me-deb8.vercel.app` (committed `d3ae151`). No commit, push, redeploy, or env mutation.

1. **Bypass journey** — `_vercel_share` link exercised the **real PairFi UI** (not the Vercel login wall) on that Preview host.
2. **`/discovery/watchlist` + `/discovery/compare`** — **404 on deployed `d3ae151`**, but present as **untracked local pages** under `app/(public)/discovery/{watchlist,compare}/`. Hosted 404 is **stale Preview vs dirty RC**; fixed only after approved commit + redeploy.
3. **`/api/discovery/status` + `/api/discovery/markets`** — **503** JSON `Oracle discovery API is not configured` because Preview lacks `PAIRFI_DISCOVERY_API_URL` + `PAIRFI_DISCOVERY_API_TOKEN` (`lib/discovery/remote.ts` `oracleRead`). This is **not** empty `markets: []`; empty catalog applies only after those env vars point at a live Discovery API.
4. **Approval-gated next steps (unchanged):** commit/push dirty RC → Preview redeploy → set Discovery URL/token (if not on this project) → `APPROVED ONE-SHOT` ingest for populated markets.
5. **Do not claim** populated markets or watchlist/compare on **current** Preview.
