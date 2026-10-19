# PAIRFI — PUBLIC DATA UX IMPLEMENTATION REPORT

Date: 2026-10-19 (Asia/Karachi).

Worktree: `/Users/arcrypto/Documents/PairFi/public-data-ux-fixes`  
Branch: `codex/public-data-ux-fixes`  
Baseline: RC2 assembly `e182b982e6046dcfde0ee8e850e4b2266635e47c`.

Implemented against `docs/market-terminal/PAIRFI_PUBLIC_DATA_UX_ACCEPTANCE_SPEC.md` from the supplied workspace. The original RC2 assembly remains unchanged.

## Changes

- Removed embedded graph/passport consumers and active navigation into those unavailable capabilities. Their hooks are disabled before fetching. Both graph document routes and the passport document route return 503, `noindex`, explanatory copy and exact parent navigation. All three disabled API handlers return 503 with `CAPABILITY_UNAVAILABLE`. No graph or passport backend was fabricated.
- Kept `/markets` as the canonical Native list. The shared parser validates `type`, `creator`, `offset` and `limit`, normalizes category/address values, rejects ambiguous repetitions and unsupported data filters, and accepts only the specified tracking parameters. Controls read the URL. Filter and page-size changes reset pagination; removing one selection preserves the other.
- Applied category and exact market-creator predicates before database counting, stable ordering and pagination. Results include normalized filter metadata. A proxied backend that cannot echo the filter contract returns unavailable rather than silently providing an unfiltered list.
- Added a shared seven-state classifier and bounded transport for the affected public reads. It validates response shape and payload availability, distinguishes semantic entity absence from endpoint failure, retains only the same query's eligible snapshot, honors retry hints, stops polling after terminal failure, and separates source observation time from receipt time. Freshness boundaries are 60 seconds and five minutes; one request attempt has a 10-second deadline.
- Updated Pairs, Compare, Narratives, Analytics, Leaderboard, Native charts and holders to expose scoped failure/retry, partial coverage and stale data. Compare selections and leaderboard tabs survive failure. Creator links and explorer links are separate anchors. Missing chart observations, missing metric inputs and insufficient points have different copy.
- Added pre-stream document checks for narrative and Native pair identity. A healthy authoritative absence returns HTTP 404; failed lookup returns HTTP 503. Static themes remain valid, registered additional themes are supported, and `/narratives/macro` redirects to `/narratives/inflation` with 308.
- Removed swallowed indexer failures that produced empty lists or zero headline totals. Narrative weighted returns now require complete operands and a positive liquidity denominator.

## Validation

The reproducible offline suite is `npm run validate:public-data-ux` (equivalently `node scripts/validate-public-data-ux.mjs`). It reuses installed dependencies and local Chrome. `PAIRFI_TEST_NODE_MODULES` can point to a local runtime containing Playwright; no installation or download is performed.

- Production Native filter service and API handler exercised against an in-memory storage boundary: 640 records, 630 visible, 40 combined matches beyond record 500, 25/15 pagination, multiple creators/types, same-time ordering, primary/secondary markets, out-of-range pages, normalized metadata and 11 invalid-query cases.
- All seven normalized states, HTTP 429/500/502/503/504, generic versus authoritative 404, unavailable HTTP-200 payloads, malformed payloads, stale empty/partial observations, retry hints, timeout and exact freshness/expiry boundaries.
- Real affected React components and hooks mounted in Chromium. Covered outage versus empty, recovery, stale retention, independent Compare slots, unselected slots without requests, unavailable holders, one chart observation, filter reset, invalid filters without requests, late-response isolation, leaderboard tab retention and creator-link markup.
- Mounted disabled graph/passport consumers issue zero feature requests and expose zero active feature links.
- Real proxy/route-handler responses served over loopback verify 200/308/404/503 semantics and `noindex`; registry/storage responses are deterministic fixtures.
- Keyboard-addressable native buttons and labeled controls, accessible status/loading attributes, and no page-level horizontal overflow at 375px and 1280px.
- TypeScript, ESLint on all changed/new TypeScript/TSX/test-runner files, and `git diff --check` pass.

Evidence: [fixture results and request/copy observations](evidence/public-data-ux/results.json), [mobile outage capture](evidence/public-data-ux/outage-mobile.png), and the committed fixture sources under `scripts/public-data-fixtures/`.

## Scope of evidence

These are offline implementation checks. Storage, the Next navigation shell and unrelated agent providers are substituted in the fixture harness; application query hooks, affected components, filtering service, API handlers and document proxy execute their production code. No live PostgreSQL, remote API, RPC, wallet, hosted environment or production build was exercised.

Upstream observation timestamps that the existing backend does not supply remain unknown and explicitly partial. Bounded legacy market/analytics/narrative samples remain labeled as samples; this task does not claim global coverage or repair separate leaderboard accounting issues. The canonical `/markets` filter query does not use the legacy 500-candidate path.

```text
GRAPH ENTRY POINTS SAFE: PASS
PASSPORT ENTRY POINTS SAFE: PASS
UNCONDITIONAL 404 USER JOURNEY: REMOVED
MARKETS CATEGORY FILTER: PASS
MARKETS CREATOR FILTER: PASS
PAGINATION RESET: PASS
OUTAGE VS EMPTY: PASS
OUTAGE VS NOT_FOUND: PASS
UNKNOWN NARRATIVE: PASS
TESTS: PASS
REMOTE CONTACT: NONE
PUSHED: NO
DEPLOYED: NO

STOP.
```
