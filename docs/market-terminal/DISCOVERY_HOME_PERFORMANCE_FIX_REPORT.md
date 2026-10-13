# DISCOVERY HOME PERFORMANCE FIX REPORT

**Final status: INTEGRATED. READY FOR DISCOVERY REPLACEMENT PREVIEW DEPLOY: NO. Deployed: NO.**

The query/index repair is validated against a complete captured Discovery catalog and integrated as code. Oracle has not received the index or candidate service. Local replay cannot certify its live latency or restore hosted mixed discovery.

This report follows [the mandatory phase template](PHASE_COMPLETION_REPORT_TEMPLATE.md) and [the North Star contract](NORTH_STAR_PRODUCT_CONTRACT.md).

## Build / Environment Identity

- Date: 13 October 2026, Asia/Karachi; source evidence timestamps are UTC.
- Repository: `arrana6/pairfi`; base `78f20e7cb54bcf0571dc3668b9a9637689f937d9`.
- Fix branch: `fix/discovery-home-performance`.
- Implementation commit: `cbe6042ce80767cb380ce59a4bcad3d75757c6b8`; the companion validation/report commit corrects the replay runtime to UTC.
- Integration: `integration/pairfi-terminal-next`; automatic deployment remains disabled.
- LIVE diagnostics: read-only Oracle Discovery queries, PostgreSQL 16.15, existing 3,500 ms SQL timeout.
- HISTORICAL REPLAY: PostgreSQL 16.15 on the local Mac; complete consistent export of the eight tables used by Discovery reads. API runs locally with the actual server bundle, UTC, one DB connection, 64 MiB Node old space and unchanged query/request budgets.
- Snapshot: **688,788 pools** (111,169 V2; 577,619 V4), **499,280 assets**, chain **4663**. The snapshot is an indexed catalog, not proof of exhaustive chain coverage. Native remains chain **46630**.
- Snapshot provenance, checksum and checkpoints: [metadata](evidence/discovery-home-performance/snapshot-metadata.json). The full database archive stays in the ignored local validation directory; it is not committed.
- Candidate deployment URL: none. No replacement Preview or full hosted acceptance was run.

## Root Cause

The deployed `/home` path performs this exact count statement after selecting its page:

```sql
SELECT m.id,
  (SELECT count(*)::int FROM "DiscoveredMarket" p
   WHERE p."chainId"=m."chainId"
     AND p."baseAssetId"=m."baseAssetId"
     AND p."quoteAssetId"=m."quoteAssetId"
     AND ($2::text='all' OR p."venueId"=$2)) count
FROM "DiscoveredMarket" m WHERE m.id=ANY($1::text[])
```

PostgreSQL combines separate base/quote indexes with a correlated `BitmapAnd`. It estimates the quote lookup from average selectivity because the quote comes from the outer row. On one real pair, it estimated **316** quote entries but scanned **189,859**, intersecting those with **13** base entries to obtain **one** matching row. That single-pair statement took **991.766 ms**; the full 25-ID execution was canceled at the existing timeout. Repeating a popular quote bitmap for each displayed pair is the confirmed count bottleneck.

The integration source differs from deployment: it already contains an `OFFSET 0` base-only subquery fence. That avoids the broad quote bitmap but still scans all pools for a base asset, and repeats peer work for canonical selection and counting. Its canonical-selection statement timed out on all three LIVE function probes: All, V2 and V4. A values-bound query-only experiment also failed under the live budget, so it was not accepted as sufficient.

The live host was under substantial pressure during diagnostics: 75 MiB available memory, 323 MiB swap used, and two `vmstat` samples showing 80% CPU steal. A subsequent diagnostic connection also exceeded its 1,500 ms budget. These observations limit live latency conclusions; no resources, services or timeouts were changed. [Host evidence](evidence/discovery-home-performance/live-host-observation.json).

### `/home` query audit

- The slow count is an exact **per-pair** aggregate, not a table-wide market total or ranking denominator.
- It is one SQL statement with repeated correlated lookups, not HTTP N+1 calls or separate All/V2/V4 count requests.
- The count itself has no history/swap join, `DISTINCT`, grouping over the catalog, or unnecessary sort.
- Canonical pool selection legitimately sorts matching peers by the existing liquidity, complete-volume, activity and ID rules. Its metric subqueries remain unchanged.
- Candidate ranking still uses the existing indexed partitions and shared authoritative SQL. No ranking formula, protocol partition, candidate limit or pagination rule changed.
- Catalog totals are already skipped; the API returns `count: null` and `discoveryCount: null`. It uses one look-ahead row for continuation.
- Normal All requests used nine read queries before and eight after, excluding transaction control. There are no outbound HTTP calls inside Discovery `/home`; Terminal's two-source HTTP behavior stays unchanged.

## Query Plan Evidence

LIVE evidence: [exact deployed count plans](evidence/discovery-home-performance/live-deployed-count-plans.json), [integration-source probes](evidence/discovery-home-performance/live-before.json), [query-only experiments](evidence/discovery-home-performance/live-after-initial.json), [additional failed diagnostics](evidence/discovery-home-performance/live-extra-diagnostics.json).

A canceled `EXPLAIN ANALYZE` does not return a complete actual plan. The 25-ID LIVE failure therefore has an estimated plan and timeout evidence; its actual scanned-row total is unavailable. The single-ID execution provides the actual skew evidence above. No timeout was raised to obtain a full plan.

The following completed plans use the **same restored snapshot**, matching 25 representative IDs and 1 MiB work memory with parallel query workers disabled:

| Query | Before supporting index | After supporting index |
|---|---|---|
| Exact deployed count SQL | BitmapAnd; base estimate 5 / actual average 123, quote estimate 313 / actual average 179,065; 25 loops | Pair index-only scan; estimate 1 / actual average 7 matching peers; 25 loops; zero heap fetches |
| Count estimated total cost | 601.79 | 428.53 |
| Count execution time | **305.742 ms** | **0.493 ms** |
| Integration canonical selection | Base-only index scans; average 123 rows per pair; small peer sorts | Still base-only if only the index is added; the SQL fence must also be removed |
| Final combined count + canonical selection | Separate statements before | **1.192 ms**, total cost 456.28; PK lookup of 25 representatives, pair index scans averaging 7 peers over 25 loops, WindowAgg and per-pair sort/limit |

Actual per-loop row counts are PostgreSQL's rounded averages, not invented exact totals. The final plan has no catalog-wide scan or quote bitmap. Its small `DiscoveryMetricCursor` sequential scan examines two rows; the metric-bucket subplan is not executed in this incomplete-coverage sample. The fixture suite separately exercises complete-volume canonical selection.

Full estimated/actual costs, buffer counters, loops, sort methods, SQL and bindings: [before](evidence/discovery-home-performance/replay-before-plans.json), [original SQL with index](evidence/discovery-home-performance/replay-indexed-original-plans.json), [final combined query](evidence/discovery-home-performance/after-combined-plan.json). These local execution times are **not LIVE timings**.

## Fix

| File | Change |
|---|---|
| `scripts/discovery-api/home-pools.ts` | One indexed peer lookup per returned pair; exact `count(*) OVER ()` before canonical ordering and `LIMIT 1`. |
| `scripts/discovery-api/queries.ts` | Uses the combined query; removes the separate count statement and fallback `1`; missing peers/counts fail explicitly. |
| `prisma/schema.prisma` | Declares the supporting pair index. |
| `prisma/migrations/20261013140000_discovery_home_pair_lookup/migration.sql` | Creates that index concurrently, outside a transaction. |
| `scripts/validate-discovery-home-performance.ts` | Rollback-only local fixtures covering counts, protocols, canonical selection, ranking, paging, old peers and wrong-chain/missing-count cases. |
| `scripts/measure-discovery-home-performance.ts` | Records 20 actual loopback HTTP requests with status, latency, identities, counts, protocol composition and errors. |
| `scripts/discovery-api/README.md` | Documents exact count semantics, index prerequisite and UTC replay setup. |
| This report and `evidence/discovery-home-performance/` | Inspectable plans, all attempts, regression results and safety/build evidence. |

No runtime timeout, cache, stale-result fallback or approximate/capped/deferred count was added. Terminal resilience and Native transport are unchanged.

## Index Review

| Property | Result |
|---|---|
| Table / index | `DiscoveredMarket` / `DiscoveredMarket_pair_lookup_idx` |
| Columns and order | `chainId ASC, baseAssetId ASC, quoteAssetId ASC, venueId ASC` |
| Partial predicate / included columns | None / none |
| Supports | Exact chain/pair peer lookup; final protocol equality when filtered; All scans the same pair across protocols |
| Benefit | Avoids repeated popular-quote bitmaps and unrelated base peers; supports index-only execution of the original count SQL |
| Measured storage | **79,020,032 bytes / 75.4 MiB** on the complete restored catalog |
| Tradeoff | Additional disk, WAL and index maintenance for pool inserts and non-HOT updates; live write overhead has not been benchmarked |
| Redundancy audit | No existing index has this prefix. Existing single-asset, pool-identity and activity indexes support other readers and remain intact |
| Validation | Concurrent migration succeeded on disposable fixture and replay databases; `indisvalid=true` |
| Deployed application | **NOT APPLIED** to Oracle, AWS, Production or any hosted database |

The migration is a prerequisite for a separately authorized Discovery release. An interrupted concurrent build must be checked for an invalid index before retrying. Integration alone does not install it.

## Count Semantics

`poolCount` remains the exact number of indexed pools with the same **chain ID + oriented base asset ID + quote asset ID**, restricted to the requested protocol. All includes both supported protocols. New still counts older peers belonging to the selected pair. It does not count tokens, certified whole-chain markets, fresh markets, or ranked rows.

Counting occurs after all peer filters and before `LIMIT 1`, in the existing read-only repeatable-read request snapshot. The displayed canonical pool and its exact count therefore use the same peer set. Counts were compared field-for-field with the old implementation in all 30 replay cases.

Top-level `count` and `discoveryCount` remain `null`; `pairFiCount` retains the existing meaning of the supplied Native ranking records. Next-offset look-ahead is unchanged. The Terminal first page does not require an exact catalog total and does not display `poolCount`, but its existing API field remains exact. No contract adjustment was made.

## Performance

**HISTORICAL REPLAY, local HTTP; not comparable to the prior live mixed-feed measurements.** Before is the actual integration source at `78f20e7`, without the new index; after is the final candidate with the index. Both use the same full snapshot and unchanged budgets. This source already had the unreleased base-only count rewrite, so its baseline is faster than the deployed count shape. Twenty samples are not a long-term reliability certification.

| Metric | Before | After |
|---|---:|---:|
| p50 | 13.30 ms | 10.87 ms |
| p95, nearest rank | 17.70 ms | 19.26 ms |
| max, including first request | 105.25 ms | 105.21 ms |
| timeout failures | 0/20 | 0/20 |
| upstream HTTP calls inside `/home` | 0 | 0 |
| Terminal mixed upstream HTTP calls | 2 | 2, unchanged |
| Discovery SQL reads, excluding BEGIN/COMMIT | 9 | 8 |

Both local runs meet the target. Endpoint p95 was slightly higher in this candidate run; the major demonstrated gain is the bounded count plan. A faster local machine, restored index layout and cache state do not establish Oracle's p95. **Live p50/p95/max for the final indexed candidate are NOT MEASURED.**

## Repeated Request Test

| Metric | Result |
|---|---:|
| classification | HISTORICAL REPLAY |
| requests | 20 |
| successes | 20/20, HTTP 200 |
| statement / HTTP / client timeouts | 0 / 0 / 0 |
| p50 | 10.87 ms |
| p95 | 19.26 ms |
| max | 105.21 ms |
| rows | 25 every request |
| V2 / V4 composition | 2 / 23 every request |
| count metadata | Exact positive per-pair counts; catalog totals null; nextOffset 25 |
| retries | 0 |

Every response's canonical IDs, pool counts, count metadata, status and latency are retained in [all 20 final attempts](evidence/discovery-home-performance/repeated-after.json). [Before attempts](evidence/discovery-home-performance/repeated-before.json) and [SQL call counts](evidence/discovery-home-performance/query-call-counts-after.json) are also retained. Additional GET requests returned 50/50 rows for All, V2 and V4: [larger-page results](evidence/discovery-home-performance/get-limit50.json).

The required 20-request **LIVE** indexed-candidate test was not possible without applying the index to Oracle and running a replacement candidate there. Those changes were outside authorization. It remains a readiness gate.

## Regression

| Test | Classification | Result |
|---|---|---|
| `/home` | HISTORICAL REPLAY | PASS: 20 POST requests, plus larger GET pages |
| V2 filter | HISTORICAL REPLAY | PASS: exact old/new rows and counts; 50-row V2 page contains only V2 |
| V4 filter | HISTORICAL REPLAY | PASS: exact old/new rows and counts; 50-row V4 page contains only V4 |
| pagination | HISTORICAL REPLAY | PASS: offsets 0/25 across all five boards and three venue filters; nextOffset preserved |
| ranking | HISTORICAL REPLAY | PASS: all 30 before/after responses deeply equal with a fixed UTC clock |
| canonical identity | HISTORICAL REPLAY | PASS: IDs, links, selected pools and fields equal |
| duplicate handling / protocol partition | HISTORICAL REPLAY | PASS: unique returned IDs; both partitions reachable; All retains existing pair grouping |
| chain identity | FIXTURE | PASS: 46630 decoy excluded; existing Native transport chain checks retained |
| exact counts / older peers / unavailable count | FIXTURE | PASS: 13 focused groups, including no fabricated one/zero fallback |
| Native transport / Terminal failure isolation | FIXTURE | PASS: 14 Native + 13 federation groups; Native survival behavior unchanged |
| PairFi V1 home | FIXTURE | PASS: existing regression script |
| concurrent migration | FIXTURE | PASS: disposable database only, valid index |
| secret exposure | STATIC / CODE REVIEW | PASS: 517 browser JS files scanned; no DB URL or service-token-name markers or local test token. Actual deployed token values were not obtained/scanned |
| production build | STATIC / CODE REVIEW | PASS: Next webpack build, migrations bypassed, compilation 71 seconds; existing dependency warnings |
| API bundle / typecheck / lint / schema / scope | STATIC / CODE REVIEW | PASS |

[Thirty full comparisons](evidence/discovery-home-performance/replay-regression.json), [focused fixtures](evidence/discovery-home-performance/fixtures.log), [federation](evidence/discovery-home-performance/federation.log), [Native](evidence/discovery-home-performance/native-transport.log), [V1](evidence/discovery-home-performance/home-v1.log), [build](evidence/discovery-home-performance/build-result.json), [bundle scan](evidence/discovery-home-performance/client-bundle-scan.json).

### Validation summary and setup failures

- LIVE principal diagnostics: **1 passed, 8 failed**: successful single-pair deployed-count plan; three original-home timeouts; two early query-only home timeouts; full deployed-count timeout; direct query-only SQL timeout; one connection-timeout probe. Repeated EXPLAIN calls are supporting evidence, not additional acceptance cases. Final indexed-candidate LIVE HTTP cases: **0 executed**.
- HISTORICAL REPLAY final acceptance cases: **53 passed, 0 failed** (20 repeated POSTs, three larger GETs, 30 full-response comparisons). The separate before run and plan measurements are comparison evidence.
- FIXTURE: **42 groups passed, 0 failed** (13 focused + 13 federation + 14 Native + one V1 + one migration check).
- STATIC / CODE REVIEW: **8 report-level checks passed, 0 failed**: typecheck, lint, schema, frontend build, API bundle, browser scan, scope/diff/auto-deploy review, and server read-only/timeout boundary review.
- Initial build attempts encountered sandbox font-fetch failure and a build lock; the final network-enabled memory-cache build passed. Only regenerable build caches were removed to resolve disk pressure.
- Initial local HTTP clients used fetch-blocked port 4190; those calls never reached the API. Port 4189 fixed the harness. [Failure evidence](evidence/discovery-home-performance/http-harness-initial-failure.json).
- Initial replay used the local host timezone. The final before/after runs, plans, metadata, fixtures and equivalence comparisons were rerun with **UTC**; only those corrected measurements appear above.

## North Star Traceability

Requirements touched: **Terminal Experience → Homepage and discovery**, **Canonical identity**, **Freshness, completeness, and provenance**, **Non-Negotiables 2, 4, 9, 13, 19**, and **P0 → Terminal homepage and discovery / Safety and continuity**.

Improved portions: **FLOW A — Market monitoring** (reaching an exact market), **FLOW J — Wrong-chain / safety** (retained chain identity), and **FLOW L — Outage, restart, and correction** (removing a query-level outage cause while retaining truthful failure handling). Persistent monitoring, alerts and recovery across the full flows are not newly accepted.

## Trader Usability

**Material improvement: PARTIAL. Status: TECHNICALLY IMPLEMENTED ONLY for this repair. Discovery is not yet proven reliable enough to restore full hosted mixed Terminal discovery.**

1. A normal trader can reach the existing Terminal, but not this undeployed repair.
2. Existing UI count/partial-state wording is preserved; no new technical controls are required.
3. Replay uses real canonical chain/pool identities and source data; the response records retain exact IDs and measured counts.
4. Market links and pagination context match the previous implementation in the tested snapshot.
5. Browser close/reopen and persistence were not newly tested; this stateless read repair does not implement Agent persistence.
6. Incomplete metrics and unavailable totals remain explicit. Reading the snapshot does not refresh the underlying data.
7. Failures still propagate to the existing source-isolation handling. Live recovery remains unproven until the authorized index/service release and acceptance.

## Coverage / Freshness Proof

The captured inventory contains the two configured protocol records and 688,788 indexed pools on 4663. The V2 checkpoint is **87,544,563**, safe checkpoint **87,544,555**, updated **13:23:42.116 UTC**. V4 is **87,544,447**, safe **87,544,439**, updated **13:23:38.562 UTC**. These are stored checkpoints, not an independent certificate of contiguous coverage or current chain head.

Both metric cursors have `since: null`; the source does not certify a complete 24-hour metric window. Source `through` values are 13:23:39 UTC (V2) and 13:23:27 UTC (V4). New response timestamps do not repair that gap.

Current chain head, independently finalized head, certified contiguous head, block/time lag, complete historical origin, unresolved ranges, unknown/unsupported protocol inventory, current/stale/unavailable/unsupported market totals, and complete sweep/evaluation outcomes are **UNKNOWN / not certified by this task**. No whole-chain coverage percentage is claimed. Raw checkpoint records remain inspectable in the snapshot metadata.

## Safety / Regression Result

No behavioral change to PairFi V1, Launch, Buy/Sell, graduation, Pair Builder, Portfolio, Privy/auth, owner isolation, Native transport or Terminal resilience. No changes to `main`, Production, Oracle/AWS services/configuration, Vercel environment, existing bearer tokens, contracts or chain IDs. No blockchain transactions. Oracle access was read-only; the migration was applied only locally. Browser DB access remains absent. Integration auto-deploy remains disabled. [Safety record](evidence/discovery-home-performance/safety.json).

## What Remains Missing

- **BLOCKER:** separately authorized Discovery index application; verify index validity and host capacity before any candidate release. The current deployed service is unchanged.
- **BLOCKER:** at least 20 successful indexed-candidate LIVE `/home` requests under the unchanged timeout, with p95 below 2.5 seconds. The observed host pressure must be accounted for.
- **BLOCKER:** replacement Preview deployment and full mixed Terminal hosted acceptance, neither performed here.
- **REQUIRED:** existing Ask-AI DB transport issue remains unresolved.
- **REQUIRED:** freshness, historical coverage and uncertified global denominators remain unresolved; unknown counts do not become zero.
- **REQUIRED query limitations:** deep offsets through the existing 5,000 cap are not latency-certified; large-catalog volume/trending performance when complete 24-hour coverage activates the full SQL path is not certified by this snapshot. Complete-window semantics were tested with fixtures. Offset pages remain stable only for unchanged data, as before.
- **LATER:** universal ingestion, wider wallet/social evidence, persistent watches and notifications, reorg/restart proof and remaining North Star flows. No Universal Indexer work was started.

## Product Contract Questions

1. **Material trader improvement?** PARTIAL: a measured query repair exists, but it is not deployed.
2. **Exact flows improved?** The discovery/read prerequisites of A, J and L.
3. **What is missing end to end?** Authorized live index/service validation, replacement Preview and hosted mixed acceptance; broader flow obligations remain above.
4. **Trader usable or technical only?** Technical only for this repair.
5. **Real-data proof?** Live skew/timeout plans and complete-snapshot replay with exact counts, identities and 30 equivalent responses.
6. **Validation split?** LIVE diagnostics only; HISTORICAL REPLAY for candidate performance/equivalence; FIXTURE for edge/failure cases; STATIC / CODE REVIEW for builds, schema and boundaries. No live acceptance claim.

## Git

- Fix branch: `fix/discovery-home-performance`.
- Implementation commit: `cbe6042ce80767cb380ce59a4bcad3d75757c6b8`.
- Integration resulting HEAD: the companion UTC-validation/report commit at the tip of `integration/pairfi-terminal-next`; its immutable SHA and confirmed push result are supplied in the final handoff.
- Push: authorized integration push, verified in the final handoff.
- Deployed: **NO**.

## Final Status

**INTEGRATED** — code and local real-data replay only; not LIVE ACCEPTED or PHASE COMPLETE.

**READY FOR DISCOVERY REPLACEMENT PREVIEW DEPLOY: NO**

Stop here. Do not deploy.
