# TERMINAL FEDERATION RELIABILITY FIX REPORT

**The source-isolation repair is integrated. Full Discovery reliability is still blocked by a deployed upstream query. READY FOR FEDERATION REPLACEMENT PREVIEW DEPLOY: NO.**

This report follows `PHASE_COMPLETION_REPORT_TEMPLATE.md`. Passing the transport checks does not establish trader acceptance. Nothing was deployed; the existing Preview still runs the previous code.

## Build / Environment Identity

- Date: 13 October 2026, Asia/Karachi. Raw evidence uses UTC timestamps.
- Repository: `arrana6/pairfi`.
- Base: `8e6472cf71d7da1ca116746de871650dcb35f212`.
- Fix branch: `fix/terminal-federation-reliability`.
- Implementation commit: `e92469ab0702167f68f78c3557e045cdb62765e3`.
- Integration branch: `integration/pairfi-terminal-next`.
- Tested candidate: local route handlers and a clean local production build, using real deployed Native and Discovery APIs. No local database URL was present. Agents API was not queried.
- Native network: Robinhood Chain Testnet, **46630**. Discovery network: Robinhood Chain Mainnet, **4663**.
- Existing Preview, unchanged: `dpl_3rz1hqFoUmEg5WaE3Fs3Uq9EKsyf`, https://pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app/ . No replacement deployment or full North Star hosted acceptance was attempted.

## Root Cause

1. **Discovery fails inside PostgreSQL, before Vercel can return a full page.** At 11:52:41.633, 11:52:52.211, 11:53:01.698, 11:53:15.197, 11:53:19.120 and 11:53:23.617 UTC, the deployed service's per-pair pool-count query was canceled by its 3,500 ms statement timeout. The actual logged statement is:

   ```sql
   SELECT m.id,
     (SELECT count(*)::int FROM "DiscoveredMarket" p
      WHERE p."chainId"=m."chainId"
        AND p."baseAssetId"=m."baseAssetId"
        AND p."quoteAssetId"=m."quoteAssetId"
        AND ($2::text='all' OR p."venueId"=$2)) count
   FROM "DiscoveredMarket" m WHERE m.id=ANY($1::text[])
   ```

   This correlated count is repeated for returned pairs. The current repository's `scripts/discovery-api/queries.ts` already has a different, bounded peer subquery; the logged deployed statement does not have that shape. This task did not change or redeploy Oracle, and does not claim that the repository variant is live or proven sufficient.

2. **The hosted adapter serializes otherwise independent work and adds an N+1 enrichment stage.** Before: Native catalog → Discovery `/home` with Native ranks → up to one Native `/api/markets/{id}` per displayed Native row, with concurrency two. Five real Native rows produced seven upstream requests. Even after Discovery failed, those five summary calls ran before returning the Native fallback. The Native `PriceSnapshot` lookup also hit a statement timeout at 11:52:45.409 UTC.

3. **Summary fallback mixes separate reads and treats missing fields as an invitation to reread.** The deployed Native home rows lack status and carry null change/freshness fields. `nativeHomeRowNeedsSummary()` requests detail for those rows; `mergeNativeHomeDisplay()` combines them with independently timed detail responses. Timeouts and different source snapshots therefore change which fields appear. No cache explanation is needed to reproduce this behavior.

4. **An HTTP 200 containing source errors was rendered as an empty market universe when no rows survived.** The UI checked only the HTTP/query error state before displaying “No markets yet.”

Evidence: [exact upstream statements](evidence/federation-reliability/upstream-timeouts.json) and [all attempts with per-call timings and response identities](evidence/federation-reliability/all-attempts.json).

### Complete transport trace

`GET /api/terminal/markets` → `listHomeMarkets()` → hosted transport selected before any local Prisma access → `listRemoteHomeMarkets()`.

Before this repair, Native enumeration used `/api/home/markets?venue=pairfi&offset=...&limit=50`, up to four sequential pages / 200 rows, each with a separate 4,500 ms fetch timeout. Discovery then received one authenticated `POST /home` with all Native ranking fields. It applies candidate selection, global ranking, canonical pool hydration, asset/venue reads, rolling metrics, historical change anchors, reserves, and pool counts. These database stages run sequentially in a read-only repeatable-read transaction; they are not separate HTTP fan-out. V2 skips the representative anti-join that V4/all uses. Finally, the hosted adapter performed Native detail enrichment, two requests at a time, each with a 4,500 ms limit. There were no application retries.

The Discovery API has one DB connection, permits two active API requests, uses a 1,500 ms connection budget, a 3,500 ms statement timeout and a 4,800 ms API deadline. Its client also uses 4,800 ms, so network/body time can cause a client timeout before the server's deadline response arrives. Native's API deadline is 4,200 ms. On the Native service only, configured loopback Discovery reads can use a 2,200 ms client deadline; hosted Vercel uses authenticated HTTPS and its normal 4,800 ms Discovery deadline. These upstream settings are unchanged.

Repeated queries, SQL timeouts and enrichment explain the measured failure without attributing it to cold start, local sorting, JSON serialization, or a Vercel execution kill. Network overhead is present, but HTTP 503 responses and PostgreSQL logs locate the primary failure upstream. No Discovery indexer rewrite is indicated by this evidence.

## Timing Evidence

| Request / stage | Before | After |
|---|---:|---:|
| Mixed default page, three baseline requests | 10,840 / 8,440 / 10,192 ms | See 20-request table below |
| Native catalog within those requests | 377 / 345 / 1,078 ms | 206–2,121 ms in the repeated run |
| Discovery stage within baseline mixed requests | 4,403 / 4,302 / 4,627 ms, all HTTP 503 | 3,895–4,804 ms; HTTP 503 or timeout |
| Native summary stage, wall time | 5,949 / 3,790 / 4,485 ms | Removed from Terminal |
| HTTP calls per default mixed request, current five Native rows | 7 | 2 |
| Direct Discovery `/markets`, V2 / V4, three rows | 758 / 558 ms | Unchanged upstream path |
| Discovery `/home`, V2 / V4, three rows | 738 / 2,127 ms | Targeted V2 893 ms; targeted V4 failed at 4,041 ms |
| Discovery `/home`, all venues, 10 / 20 / 25 rows | 3,973 / 4,111 / 4,493 ms, all failed | Upstream blocker remains |
| Small jointly ranked volume page | Not sampled | 5 Native + 3 Discovery in 5,348 ms |
| Production HTTP mixed / reload | Not sampled | 4,815 / 4,603 ms, Native-only partial |

The measurements are separate live samples, not an identical database replay. Pool inventory, upstream load and network latency can change between samples. Smaller direct reads do not exercise `/home`'s per-pair pool counts and representative ranking. V4 also has additional representative selection work. Its later failure confirms that a successful small sample is not a reliability certificate.

## Fix

| File / function | Change |
|---|---|
| `lib/home/remote-markets.ts` — `nativeCatalog`, `listRemoteHomeMarkets`, `inFlight`, `validDiscoveryRow` | One Native catalog deadline; parallel first All-page source reads; exact native-prefix concatenation; source-local failures; pending-only request sharing; source identity / duplicate / continuation validation; no per-market Native enrichment. |
| `lib/native-api.ts` — `readNativeJson` | Optional parent abort signal, composed with the existing per-call timeout; existing callers and hosted refusal stay intact. |
| `app/api/terminal/markets/route.ts` — `GET` | Explicit Node runtime, 15-second route allowance, and `Cache-Control: no-store` on success and unexpected failure. |
| `lib/home/markets.ts` — result type | Optional `rankingError` distinguishes unavailable ranking from an unavailable source. |
| `hooks/use-api.ts` — `useTerminalMarkets` | Explicit no-store browser fetch, cancellation, no automatic retry loop; existing 15-second polling retained. |
| `components/terminal/terminal-board.tsx` | Honest source-outage empty state; failed-refresh notice for retained prior responses; ranking warning; Previous remains reachable on failed later pages. |
| Validation scripts and `package.json` | Regression coverage and a reproducible read-only timing probe. |

### Exact timeout, concurrency and retry policy

- Native catalog: **4,500 ms total**, across all pages and response bodies. Four pages / 200 rows maximum. Overflow, duplicates, incomplete enumeration or inconsistent counts fail that source explicitly. The per-call Native deadline also remains 4,500 ms.
- Discovery: **4,800 ms per source read**, including response body. One Discovery HTTP request per Terminal request; zero automatic upstream retries.
- First All page: Native and Discovery start concurrently; source waiting is bounded by the larger deadline, approximately 4.8 seconds plus framework overhead.
- Later All pages need the Native count to translate the global offset; other ranked boards need Native ranking operands. They retain that necessary dependency, with at most **4.5 + 4.8 = 9.3 seconds** of source budgets. The route declares **15 seconds** for framework and response overhead. No hosted execution-limit acceptance is claimed before deployment.
- Identical pending reads share one promise per server instance. The map holds at most 64 pending keys and removes successes and failures immediately on settlement. It is not a completed-response cache and does not coalesce across Vercel instances.
- No speculative second Discovery request, retry storm, stale success cache, failure cache or new persistent cache was added. Each reload after settlement reads the source again.
- Native summaries: **zero extra requests in Terminal**. The existing V1 home behavior is unchanged.

## Federation Semantics

| State | Behavior |
|---|---|
| Both healthy | Default All preserves the existing Native-first order and Discovery's authoritative relative order. Other boards preserve Discovery's federated ranking and hydrate Native rows from the same catalog response. Normal offset pagination continues. |
| Native only | Return Native rows, set `discoveryError`, keep total count unknown; preserve pagination within the available Native catalog. |
| Discovery only | Return Discovery rows, set `nativeError`, keep combined total unknown; Discovery continuation remains usable. |
| Both unavailable | Return no rows with both source errors and unknown total. UI displays Unavailable, not “No markets yet.” |
| Native rank operands unavailable on a ranked board | Still read Discovery; preserve available source rows with an explicit `rankingError`. No unavailable metric becomes zero. Global continuation is withheld because a comparable global rank cannot be established. The All board can still combine the independent streams. |

Offset pages are stable for unchanged source data. Changes to live catalogs or a source recovering between pages can change ranks and offsets; no cross-source atomic snapshot or durable cursor is claimed. The existing 200-Native-row federation ceiling remains explicit, not a whole-chain coverage claim.

## Native Consistency

The baseline Native home response had null change/freshness fields and absent status. Terminal then made five later detail reads; one baseline request saw four detail HTTP 503s, and subsequent requests saw successful summaries. The PostgreSQL log confirms a Native historical-price query timeout during this stage. This establishes a real, timing-dependent enrichment failure rather than a guessed stale-cache cause.

Terminal now returns one catalog's fields without mixing in later summaries. Missing status stays absent; null change and `metricsAsOf` stay null. Real zero values remain zero. In the targeted live native-only and mixed-volume samples, **all five Native rows matched field-for-field by canonical ID**; ordering differed appropriately by board. Twenty identical fixture snapshots also produced identical results. Independent future source reads may legitimately change; freshness has not been invented.

## Reliability Test

Twenty sequential local candidate requests used the real deployed APIs, without retries or omitted attempts. All returned HTTP 200 with the five real Native rows and an explicit Discovery error. This proves the isolation invariant; it does **not** prove dependable full mixed discovery.

| Metric | Result |
|---|---:|
| repeated mixed requests | 20 |
| full successes | 0 |
| partial Native-only | 20 |
| partial Discovery-only | 0 |
| total failures with no surviving rows | 0 |
| full-availability failures | 20 |
| p50 latency | 4,200.5 ms |
| p95 latency, nearest rank | 4,806 ms |
| max latency | 4,909 ms |
| Native rows retained | 5/5 on every attempt |
| upstream calls per request | 2 on every attempt |

[All 20 attempts](evidence/federation-reliability/all-attempts.json) include status, total latency, Native/Discovery outcomes and counts, partial/full state, individual call start/completion times and returned identities. [Summary](evidence/federation-reliability/reliability-summary.json).

## Tests

LIVE below means a local candidate calling the named deployed APIs with current real data; it is **not** replacement-Preview or browser-flow acceptance. Synthetic failures are FIXTURE, never LIVE.

| Test | Classification | Result |
|---|---|---|
| native-only | LIVE | PASS: five exact 46630 rows; production HTTP returned five in 1,815 ms. |
| discovery-only | LIVE | PARTIAL: small reads succeed, but both V2 and V4 failed in later samples. |
| mixed feed | LIVE | Isolation PASS, full default-page availability FAIL: 20/20 Native-only. Separate small volume page returned 5 + 3. |
| V2 | LIVE | Three-row pages 0 and 3 passed (893 / 2,899 ms), no duplicate IDs; later production smoke failed at 3,895 ms. |
| V4 | LIVE | Baseline three-row page passed; targeted first page failed; targeted second page passed (951 ms). |
| pagination | LIVE | Native 3 + 2 and V2 3 + 3 returned exact, disjoint IDs; full mixed pagination remains unaccepted live. |
| pagination | FIXTURE | PASS: 0 / 5 / 25 / 51 / 200 Native rows plus 80 Discovery rows; complete traversal with no skipped or duplicate rows. |
| repeated reload | LIVE | Isolation PASS across 20 requests; full mixed availability FAIL. Production reload retained Native too. |
| repeated reload / coalescing | FIXTURE | PASS: eight concurrent reloads use two upstream calls; settled failures recover immediately on the next request. |
| slow Native | FIXTURE | PASS: 4.5-second deadline, Discovery preserved. |
| slow Discovery | FIXTURE | PASS: 4.8-second deadline, Native preserved. |
| response-body stall / timeout race | FIXTURE | PASS for both sources; receiving headers does not end the deadline. |
| source failure isolation / both healthy / both unavailable | FIXTURE | PASS: HTTP, network, malformed data, soft errors, timeout, duplicates and pagination failures remain explicit. |
| canonical identity | FIXTURE | PASS: 46630 Native / 4663 Discovery, exact links, source fields and V2/V4 ID lengths; invalid identities rejected per source. |
| canonical identity / Native consistency | LIVE | PASS in returned real rows; all five Native rows matched by ID between targeted reads. |
| hosted DB refusal | FIXTURE | PASS: hosted and remote-local Prisma reads refused; absent/invalid API config never falls through to DB. |
| secret exposure | STATIC / CODE REVIEW | PASS: actual three bearers and credential markers absent from 517 browser JavaScript files; public response assertions passed. |
| production build | STATIC / CODE REVIEW | PASS: clean `pnpm exec next build --webpack`, 176.31 s, exit 0, hosted guards on, no DB URLs, no migrations. |
| Native V1 regression | FIXTURE | PASS; V1 source/enrichment code unchanged. |
| typecheck / scoped lint / diff check / scope review | STATIC / CODE REVIEW | PASS. |
| empty, stale-response and ranking UI handling | STATIC / CODE REVIEW | Correct branches reviewed; replacement hosted browser flow still untested. |

Validation artifacts: [13 federation fixture groups](evidence/federation-reliability/fixtures.log), [14 Native transport groups](evidence/federation-reliability/native-transport-fixtures.log), [V1 regression](evidence/federation-reliability/native-v1-regression.log), [build](evidence/federation-reliability/build-result.json), [browser bundle scan](evidence/federation-reliability/client-bundle-scan.json).

The build emitted dependency warnings and a nonfatal webpack cache ENOSPC warning, then completed compilation, type checking, page generation and tracing successfully. The output was exercised by the local production HTTP smoke.

### Live-vs-fixture summary and failed attempts

- Post-change LIVE availability checks: **8 fully successful, 24 partial/unavailable**, across 20 repeated requests, eight targeted cases and four corrected production HTTP cases. The 20 repeated isolation assertions passed independently of those full-availability failures.
- HISTORICAL REPLAY: **0 passed, 0 failed**; no replay performed.
- FIXTURE: **28 groups passed, 0 failed** in the final runs (13 federation + 14 Native transport + 1 Native V1).
- STATIC / CODE REVIEW: **10 checks passed, 0 failed** (three script boundary checks, typecheck, lint, build, bundle scan, diff check, safety/scope review and UI state review).
- Additional baseline evidence: **12 attempts, six successful and six failed**. These are comparison data, not candidate acceptance.
- Initial local `next start` HTTP harness: Native-only and two mixed requests hit the existing Native hostname refusal because Next constructed `request.url` from its localhost listen address. V2 succeeded. All four responses are preserved under `initial-localhost-production-smoke`; the corrected local harness modeled the HTTPS Preview origin through Next's server options. Production host validation/configuration was not weakened.
- Initial execution setup also encountered sandbox-denied network access and a missing timing-output argument; no source-success claim is based on these setup attempts. The permission-approved probe was then run with a valid output path.
- One fixture assertion initially assumed Native row order was unchanged after nulling its trade count; it was corrected to compare the row by ID. The final run passed. No source metric was changed to make that assertion pass.

## North Star Traceability

Requirements touched: **Terminal Experience → Homepage and discovery**, **Canonical identity**, **Freshness, completeness, and provenance**, **Non-Negotiables 2, 4, 9, 13 and 19**, and **P0 → Terminal homepage and discovery / Safety and continuity**.

Improved acceptance portions: **FLOW A — Market monitoring**, specifically reaching an exact market; **FLOW J — Wrong-chain / safety**, preserving the two networks and API-only boundary; **FLOW L — Outage, restart, and correction**, specifically honest source outage and recovery reads. Persistent Agent monitoring, notification handoff, restart/reorg recovery and the remainder of those flows are not newly accepted by this task.

## Trader Usability

**Material improvement: PARTIAL. Status: PARTIALLY USABLE.** A healthy Native list survives Discovery failure with less waiting, and an unavailable source no longer looks like an empty universe. **Terminal discovery is not yet dependable enough for full hosted acceptance.**

1. Reachable through product UI: the existing Terminal uses this endpoint; the repair awaits a replacement Preview deployment.
2. Understandable without internal tools: source errors, unavailable/partial history, retained-response and ranking notices are shown in normal UI. These changes have code review, not new hosted browser acceptance.
3. Real identity and data: yes for returned live rows; exact network and market IDs are preserved.
4. Context through the full flow: row links and offsets preserved within healthy source/ranking conditions; a complete monitoring flow is not tested here.
5. Close/reopen: the server stores no completed feed/error cache; repeated API reads were tested. Browser close/reopen on a replacement deployment remains outstanding. Agent persistence is outside scope.
6. Stale/unavailable/partial visibility: source errors and failed refreshes are explicit; unknown source freshness remains unknown.
7. Recoverable failures: the next settled read retries sources normally, and Previous remains available on later failed pages. Persistent upstream count-query failures still prevent recovery to full discovery.

### Real-data proof

Native count was five on chain 46630, including `pairfi:0x3cb078a26441279b2b869e4273312e0e0ce13a79448683024af4f07f374a8092`. The successful mixed-volume sample also included chain 4663 market `discovery:4663:uniswap-v2:0x0001024154c1d2511d2b5f159d338e689f2b6676` and two other exact V2 identities recorded in the evidence. All five Native IDs, measured fields, source timestamps or nulls, and every sampled external identity are retained in `all-attempts.json`. There were no transactions, writes, fabricated returns or zero-filled missing metrics.

### Coverage / freshness proof

Native enumeration: five scoped rows. Discovery canonical denominator: **UNKNOWN**, with null counts retained. Known source protocols in this task: PairFi Native, Uniswap V2 and Uniswap V4 on their separate networks. Global detected/supported protocol inventory and unknown candidates were not certified.

Chain head, safe/finalized head, contiguous indexed head, lag in blocks/seconds, earliest covered block, unresolved block gaps, current/stale/unavailable/unsupported market totals, latest complete sweep, sweep total, successful evaluations, stale/unavailable/unsupported/filtered/pending dispositions: **UNKNOWN / not collected in this focused transport repair**. No coverage percentage or whole-chain claim is made. Native `metricsAsOf` remains null. Discovery window timestamps are preserved without treating them as proof of current contiguous ingestion.

## Remaining Missing

- **BLOCKER:** deployed Discovery `/home` pool counting still times out; V2/V4 reliability varies and the default 25-row mixed page was never fully available in the 20-request run. Repair and validate that service separately under authorization; no indexer rewrite is justified by the evidence collected here.
- **BLOCKER:** replacement Preview deployment and focused hosted browser/reload acceptance remain outstanding. Full North Star acceptance was explicitly not run.
- **BLOCKER for Ask-AI, separate task:** `/api/intel/ask/[chainId]/[address]` directly calls `loadDyorBundle()` → Prisma, bypassing a hosted API transport. It was documented and left unchanged.
- **REQUIRED:** source freshness/watermark certification, historical coverage and denominators, missing Native summary fields, and globally comparable ranks when Native rank operands are unavailable. No timestamps were invented and no healthy status was substituted for unavailable data.
- **REQUIRED:** independently certified cross-source pagination/snapshot semantics if stable navigation across live catalog changes is required; the existing bounded Native federation ceiling remains.
- **LATER, outside this repair:** Universal Indexer, whole-chain proof, complete wallet/social evidence, full monitoring/notification/restart/reorg flows, and other unaccepted North Star obligations. No work on those systems was started.

## Safety / Regression Result

PairFi V1, Production, `main`, Oracle services/configuration, AWS services/configuration, Vercel environment variables, bearers, contracts and database architecture were not modified. Oracle logs and existing service configuration were read only. Auto-deploy remains disabled for `integration/pairfi-terminal-next` in `vercel.json`. No deployment command or blockchain transaction ran.

Launch, Buy/Sell, graduation, Pair Builder, Portfolio, Privy/auth, owner isolation and transaction execution are unchanged; the Native V1 regression test passed. The optional transport signal preserves existing callers' deadline. Chain identity and database refusal were explicitly tested. No migration command was run.

## Product Contract Questions

1. Does this materially improve the trader experience? **PARTIAL:** surviving markets remain available with truthful errors and lower failure latency; full mixed discovery is still blocked.
2. Which flow improved? The discovery entry to **A**, identity/safety in **J**, and source-outage behavior in **L**.
3. What is missing? Reliable deployed Discovery reads, replacement Preview acceptance, freshness/coverage certification, and the rest of each full flow.
4. Trader usable or technically implemented? **PARTIALLY USABLE**, with this repair locally validated and integrated, not live accepted in a new deployment.
5. Real-data proof? Five exact Native markets retained in 20/20 requests; a real 5 + 3 ranked page; measured upstream SQL failures and per-call timings.
6. Validation split? Real deployed API reads via local candidate, 28 passing fixture groups, 10 static/code-review checks, zero historical replay; no new hosted trader-flow acceptance.

## Git

- Fix branch: `fix/terminal-federation-reliability`.
- Implementation commit: `e92469ab0702167f68f78c3557e045cdb62765e3`.
- Integration: conflict-free fast-forward of the fix into `integration/pairfi-terminal-next`, followed by this report commit.
- Exact resulting integration HEAD and push verification are recorded in the completion message; the report's own commit cannot contain its own hash.
- Deployed: **NO**.

## Final Status

**INTEGRATED — focused source-isolation repair; full upstream Discovery reliability unresolved.**

**READY FOR FEDERATION REPLACEMENT PREVIEW DEPLOY: NO**

STOP. DO NOT DEPLOY.
