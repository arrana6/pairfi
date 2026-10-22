# PAIRFI — ANALYTICS DENOMINATOR FIX REPORT

Date: 2026-10-19 (Asia/Karachi)

Branch: `analytics-denominator-coverage-v2`  
Worktree: `/Users/arcrypto/Documents/PairFi/analytics-denominator-coverage-v2`  
Base: `e182b982e6046dcfde0ee8e850e4b2266635e47c` (RC2 assembly). Ported from the uncommitted `codex/analytics-denominator-fix` candidate (base `cde13af`), which was left untouched.

## v2 addition (2026-10-22): stale indexer disclosure

Analytics responses carry `analytics.freshness` (checkpoint block, `updatedAt`, age, threshold `PAIRFI_INDEXER_STALE_SECONDS`, default 900s). When stale, no metric may report `complete` (downgraded to `unknown`), every metric note discloses the lag, and the Analytics page shows a stale banner. Stale data is still served (HTTP 200) with disclosure; missing checkpoint/factory mismatch/outages remain 503.

The parent workspace was a documentation-only checkout. This isolated application worktree starts from the local application repository's current commit. No other worktree's uncommitted changes were copied.

## Result

Analytics now reads `/api/stats?view=analytics`, which performs server-side PostgreSQL aggregation independently of market display pages. It does not fetch market pages to calculate totals, and it skips the expensive discovery-list enrichment used by the ordinary stats response.

The indexed universe is all non-hidden markets in the current factory index. GLOBAL describes completeness within that universe; it does not assert complete on-chain ingestion or pre-index history. An indexer checkpoint matching the active factory is required. Missing checkpoints, factory mismatch, database failures, and provider outages remain unavailable, with HTTP 503 where appropriate.

The aggregate query computes distinct tokens, all active registered quote assets, lifecycle counts, quote distribution, category/narrative counts, retained-trade volume, distinct retained traders, available liquidity, and relative rankings. Lifecycle includes CREATED, ACTIVE_CURVE, GRADUATING, GRADUATED, PAUSED, and DEPRECATED. Hidden markets are excluded from the market-based denominators. The quote-asset total counts all active registry rows instead of the eight selected for display.

Relative leaders are ranked over every eligible indexed market before selecting eight results. Eligibility requires positive known start/end prices, a market old enough for the requested window, and a 1-minute start observation within five minutes before the cutoff. A short history, stale start, missing quote price, or stablecoin symbol cannot substitute for observed return history. Measured 0% returns remain eligible. Narrative indices weight only members with both a known return and positive known liquidity.

## Metric inventory

| Metric | Indexed classification | Universe/window |
| --- | --- | --- |
| Market count; lifecycle; markets by quote | GLOBAL | All visible current-factory indexed markets, current indexed state |
| Token count | GLOBAL | Distinct base tokens of visible indexed markets |
| Quote-asset total | GLOBAL | All active indexed registry assets |
| Cumulative volume | GLOBAL | Sum of cumulative counters for visible indexed markets; indexed events only |
| 24h volume | RETENTION_LIMITED | Retained trades within the last 24h, across visible indexed markets |
| Trader count | RETENTION_LIMITED | Case-normalized distinct wallets in retained trades for visible indexed markets |
| Liquidity | SOURCE_LIMITED | Known indexed valuations; raw curve reserves × quote price for curve/graduating markets; indexed pool liquidity otherwise |
| Relative leaders | RETENTION_LIMITED | Top eight across all indexed markets with full-window price observations; eligible/total coverage exposed |
| Quote health | SOURCE_LIMITED | Actual returned registry/provider source and available oracle/price observations |
| Category/narrative market and quote counts | GLOBAL | All visible indexed members of the named group |
| Category/narrative volume | RETENTION_LIMITED | Retained 24h trade observations for group members |
| Category/narrative liquidity | SOURCE_LIMITED | Available indexed valuations of group members |
| Narrative pair index | RETENTION_LIMITED | Full-window members with usable return and positive known liquidity |
| Bounded market pages / displayed group lists | SAMPLED | Returned rows and full matching denominator; computed sorts disclose the 500 highest-volume candidate ceiling |
| Every live-provider metric | SOURCE_LIMITED | Returned provider catalog; protocol-wide denominator unknown |

Every displayed metric has source, window, universe, coverage, and completeness metadata. Provider warnings and missing observations remain visible in coverage notes. Unknown quote valuations are excluded from valued sums. Known indexed activity with no retained trades produces unavailable volume/trader values, not invented zeros. A successful empty, initialized index returns genuine zero totals. Partial observed sums can include a true measured zero while still disclosing incomplete coverage.

`/api/markets` keeps `count` as the number of returned rows and adds `totalMatching` for the indexed denominator. Volume/new/market-cap display ordering happens in the database before applying the output limit. Computed sorts remain bounded and explicitly sampled. Unknown relative returns sort after known negative returns.

## Validation

`node --import tsx scripts/validate-analytics-denominators.ts` (also `pnpm validate:analytics-denominators`) creates and destroys an isolated, socket-only PostgreSQL cluster, applies the repository migrations locally, clears inherited database/service settings, and blocks real fetch calls. Provider calls are replaced with fixtures. It requires installed PostgreSQL binaries (`pg_config --bindir`, or `PAIRFI_TEST_PG_BIN`). The suite exercises actual aggregate SQL, Prisma, API handlers, and server-rendered Analytics states.

The regression groups cover:

- 120 and 501 visible markets, plus a hidden market; all six lifecycle states; nine active quote assets; full category/narrative counts; the winning relative market beyond both legacy output boundaries.
- Default 100-row market responses with a 501-market matching denominator and explicit sample metadata.
- Partially retained and entirely missing trade history; distinct retained traders; unavailable versus measured zero values.
- Missing, short, and stale price history; missing quote valuations; undiluted narrative weighting; measured 0% returns.
- Confirmed empty initialized index, factory mismatch, and absent indexer checkpoint.
- Partial provider coverage, missing stablecoin return history, provider outage, and database outage.
- Rendered source labels, loading, and API error states without zero/empty fallback boards.
- Parameterized UTC window handling with an Asia/Karachi database session.

Additional checks: full TypeScript typecheck, ESLint on changed TypeScript/TSX files, the existing `validate-market-stats` fixtures, and `git diff --check`.

## Remaining limits

Retention and ingestion watermarks are not available, so trader/24h history completeness is not claimed. Latest indexed prices may lag. Cumulative counters cover indexed events rather than guaranteed chain lifetime. Live provider catalogs remain source-limited. Relative history uses the existing 1-minute snapshot source and deliberately excludes unusable windows. These limits are disclosed rather than represented as global historical facts.

No remote database, external provider, RPC, push, or deployment was used. No schema migration or new package dependency is required. The implementation was validated on synthetic local data, not production load.

## Final checks

All 12 analytics regression groups passed. Full TypeScript typecheck, changed-file ESLint, the existing market-stats fixtures, and diff whitespace validation passed. Changes remain local and uncommitted on the isolated branch.

GLOBAL TOTALS CORRECT: PASS  
LIFECYCLE DENOMINATORS: PASS  
RELATIVE RANKINGS: PASS  
SAMPLE LABELING: PASS  
COVERAGE METADATA: PASS  
OUTAGE ZERO CONFUSION: FIXED  
TESTS: PASS  
REMOTE CONTACT: NONE  
PUSHED: NO  
DEPLOYED: NO
