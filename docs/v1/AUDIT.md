# PairFi V1 simplification audit

Base: `codex/market-terminal`, remotely verified `f4e711662a99c0c9a71903185fae29b8c745303b` on 2026-09-25. New isolated branch/worktree: `codex/v1-simple-ui`.

Inspected the exact starting Preview before code edits: https://pairfi-kht9pv6yq-me-deb8.vercel.app/

## Reproduced findings

| Priority | Evidence | Correction / status |
| --- | --- | --- |
| P1 | Launch displayed “No ACTIVE quote assets are registered yet.” | Both WETH and USDG independently read ACTIVE / HEALTHY from the existing native 46630 registry. Explicit native RPC configuration and truthful request-error handling; no frontend quote fixtures. |
| P1 | After public Preview configuration, browser-side fee reads worked but hosted registry still failed. The built `/api/assets` file trace contained no deployment JSON, although the server reader requires that dynamically resolved file. | Explicitly include the existing authoritative 46630 deployment artifacts in Next server traces. No contract or artifact contents changed. |
| P1 | PairFi board and search reported native source unavailable. | Bounded direct read of the existing native Preview database failed with PostgreSQL code 53000, Neon quota exceeded. Requires account quota restoration or another authoritative source. No database data, billing, or schema changed. |
| P1 | Homepage pool count query took 3,054 ms by itself. EXPLAIN ANALYZE showed a BitmapAnd repeatedly scanning ~115,165 quote-index entries per page row. Previous agent recorded an 8-second timeout. | Narrow count and canonical headline lookups by base token behind a SQL optimization boundary. No new index or database write. |
| P2 | Homepage had six primary filters, duplicated venue controls, category/narrative links, example pairs and six extra market sections. | Five primary filters, secondary venue selector, one paginated feed. Removed all additional homepage catalog/stat requests. |
| P2 | Header/footer/mobile exposed Pairs, Analytics and other secondary products; Docs absent from mobile bar. | Markets, Launch, Portfolio, Docs, existing wallet action; mobile Account leads to current Portfolio wallet state. Auth implementation untouched. |
| P2 | Detail first viewport showed pool identifiers plus ten metrics. | Four headline stats; Overview / Token / Pool / Other Pools; existing chart retained. |
| P2 | Launch showed a five-stage explanation and four actual form steps, protocol details and an extra preview column. | Token / Pair / Review, fixed current supply, optional metadata behind disclosure, four pair summary fields, review fees and wallet. |
| P2 | Docs were a long technical article with old launch steps, unsupported live quote examples and internal architecture notes. | Thirteen concise user sections, current contract fee reads, live registry quotes, explicit native/external and testnet/mainnet separation, desktop sidebar and mobile disclosure. |
| P2 | Failed quote requests appeared empty; failed native detail appeared “not found”; failed portfolio stayed loading. | Separate unavailable and empty states, retry where applicable, generic API failure message. |

Initial browser checks: homepage, primary/mobile navigation, global search, Launch, disconnected Portfolio, Docs, V4 WETH/USDG and V2 CAT/WETH detail navigation. V4 chart and recent trades rendered. Native detail could not be opened from the unavailable catalog. Browser console tool returned no errors for the initial hosted samples; direct unauthenticated HTTP probes hit existing Vercel SSO protection (302). Do not mistake those redirects for application API errors. 390×844 and 430×932 responsive references inspected.

## Query design

Pair identity and grouping remain address-based, with separate native/external chains. A stable pair ranking record is chosen before pagination using indexed predicates. Only the returned page's peer sets are then considered for the headline pool: reliable USD liquidity, complete recent quote-volume window, last activity, trades, deterministic pool ID. Quote units are comparable within a pair. Unavailable/incomplete volume never gets fabricated into a complete metric. New ranks by pair creation independently of headline pool selection.

Count queries no longer combine the small base-token index with the huge popular-quote bitmap for each row. Rankings and pagination remain in PostgreSQL. Full records are hydrated only for the returned page; the native federation has at most 200 lightweight rank records and fails explicitly above that existing limit.

Read-only Oracle benchmark after the final query change: All 2,217 ms, Trending 180 ms, New 1,427 ms, Volume 679 ms. These are one-run API-local measurements, not hosted latency guarantees. An earlier proposed canonical filter timed out and was replaced before deployment. Additional acceptance results belong in the final report.

## Acceptance evidence

- Final read-only Oracle acceptance: two 25-row pages for All, Trending, New, Volume and Liquidity; no duplicate address-based pairs. Slowest page in that acceptance run: 1,596 ms. V4 and V2 detail, latest 25 swaps, 5m/1h/1d candles (maximum 400 each), token and pair search all passed. Peak process RSS: 75.74 MiB. No writes or schema changes.
- Local production-build browser: live 46630 registry returned WETH and USDG; WETH selection reached Review. Current fee reads displayed launch free plus gas, curve fee 1.25%, creator 0.30%, protocol 0.95%, secondary-pair activation $1 equivalent. No wallet connected and no transaction submitted.
- Local mobile browser: 390×844 Docs disclosure and V4/V2 detail tabs; 430×932 homepage and V2 chart. Document scroll width equalled client width in measured states. Global mobile navigation includes Markets, Launch, Portfolio, Docs and Account. Disconnected Portfolio retains the existing Connect Wallet action.
- V4 and V2 candlesticks, volume and recent trades rendered using the original TradingView integration. Pool IDs, manager, hooks and tick spacing are in Pool. Browser error/warning log samples were empty.
- Final browser pass reproduced a mobile menu remaining open after navigation and repeated unavailable wording in an empty catalog. The menu now closes on a navigation link or search result; empty catalogs show a single failure state. Both WETH and USDG reached Review without a transaction.
- Typecheck passed. Lint passed with two pre-existing unused-variable warnings in `scripts/testnet-trading-proof.ts`. Market-terminal, home-markets and V1 focused checks passed. Migration-free webpack build passed using locally cached copies of the existing Geist font assets because the sandbox could not resolve Google Fonts; application font configuration was unchanged.
- The existing shared API health endpoint and authenticated small market page returned HTTP 200 through the Cloudflare HTTPS tunnel. Shared API logs also showed an intermittent `/home` 503 (3,930 ms), so hosted reliability is not claimed resolved before the new bundle is applied.

## Pending hosted work

1. Native catalog/detail/Buy-Sell acceptance is blocked by the authoritative Neon project's quota (SQLSTATE 53000). The existing registry itself works on-chain. Quota restoration or another existing authoritative native source requires user input; no data/billing/schema changes were attempted.
2. The tested discovery query bundle has not replaced the shared API. Applying it requires a brief restart of `pairfi-discovery-api.service`; an explicit exception was requested because the task says not to disturb shared infrastructure.
3. Copying the existing DATABASE_URL and API-token credentials to new-branch settings in the same Vercel project was rejected by automatic approval review. Explicit approval was requested. A safer subset of 24 non-secret public/network settings was subsequently applied successfully; the two credential settings remain untouched. The initial inherited-config build failed because RPC/chain settings were empty. Final hosted acceptance remains pending.

Local browser checks are not a substitute for acceptance of the final hosted URL. Do not mark native availability, hosted performance, or Track 2 readiness as passed while these blockers remain.

## Isolation

No wallet/provider/auth implementation, contract, worker, Neon data, Railway, Production or main-branch changes. No transactions submitted. No hosted migrations. Oracle profiling used temporary scripts, one read-only connection, a 3.5-second SQL timeout and a 64 MiB Node heap. Existing live worker remained PID 75057 with zero restarts during the read-only checks. Preview API update must respect the user's instruction not to disturb shared infrastructure.


## Contextual creator tools — follow-up

The public primary navigation remains Markets, Launch, Portfolio and Docs. Portfolio independently checks the connected on-chain wallet's existing creator endpoint and shows My Launches / Creator Dashboard only when that matching wallet has launched tokens. Creator access survives a separate positions/P&L request failure. No creator entries appear for disconnected, empty, unavailable or mismatched-wallet responses. Token pages restrict creator dashboard and secondary-pair controls to the token's connected creator wallet; external discovery tokens do not expose native secondary-pair controls.

The existing dashboard, backend and `claimCreatorFees` contract call remain. The dashboard distinguishes loading, unavailable and empty states; shows wallet identity, token and pair-curve contract links, primary/secondary status, V2/V4 graduation and curve progress; and links to the existing secondary-pair panel after primary graduation. Fee balances stay separate by quote asset, read the configured native chain, disable claims while unavailable/zero/busy, and refresh after confirmation. Child transaction state remounts when the wallet changes. No Google/Apple/email identity is used as creator ownership. Auth/provider implementation and contracts are unchanged.

`node scripts/validate-creator-ux.mjs` renders the actual pages with isolated wallet/API/RPC boundaries. It covers disconnected/loading/error/empty states, case-insensitive wallet matching, wallet changes, contextual access during portfolio failure, token-owner visibility, unsupported external tokens, quote decimals, zero/unavailable/busy claim controls, the unchanged claim method and post-confirmation refresh, secondary-pair eligibility, graduation and contract links. Test fixtures never connect to a wallet, RPC or database. Live populated-creator acceptance still depends on resolving the previously recorded native database/Preview configuration blockers. No real transaction was attempted.
