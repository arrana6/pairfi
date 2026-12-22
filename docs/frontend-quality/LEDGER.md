# DEXOMO frontend quality ledger

Branch: `feat/dexomo-frontend-quality`
Baseline: `c215881f93b30f25c8984fcbf6cd8278c6b1d85e`

Status values: `open`, `in_progress`, `completed`, `blocked`, `needs_review`.

## Completed

| ID | Issue | Routes / components | Priority | Validation | Depends on |
|---|---|---|---|---|---|
| FQ-00 | Isolated worktree from accepted search release | repo | P0 | `git rev-parse HEAD` equals baseline at branch creation | none |
| FQ-01 | Search dropdown overlap, width, focus, combobox semantics, indexed price label | `components/global-search.tsx`, `components/site-header.tsx` | P0 | `validate-dapp-contract-search`, `validate-terminal-search-compare`, `validate-home-markets-v1` | none |
| FQ-02 | Error recovery uses Next 16 `retry`; hide raw error messages; DEXOMO chrome; public and root 404; `global-error` | `app/error.tsx`, `app/(public)/error.tsx`, `app/not-found.tsx`, `app/(public)/not-found.tsx`, `app/global-error.tsx` | P0 | typecheck, `pnpm build:safe` | none |
| FQ-03 | Homepage capability links and watchlist copy | `components/home/terminal-header.tsx` | P1 | `validate-monochrome-home-fixes` | none |
| FQ-04 | Watchlist symbol filter | `app/(public)/discovery/watchlist/page.tsx` | P1 | source review; hidden rows stay mounted so labels can load | none |
| FQ-05 | Disabled pagination still keyboard-activable | `components/terminal/terminal-board.tsx` | P1 | `validate-monochrome-home-fixes` | none |
| FQ-06 | Data-honesty copy on portfolio, wallet, trading empty USD, unlabeled quote prices | portfolio, wallet button, trading panel presentation, discovery asset, token discovered markets, pair graph list | P1 | hosted trading lock validators; handlers unchanged | Agent 2 for any later execution work |
| FQ-07 | Logo name, footer type/focus, public overflow clipping | logo, footer, public layout | P2 | `validate-layer1-ui-primitives` | none |
| FQ-08 | Terminal board token hits and Discovery asset load-error vs not-found | `components/terminal/terminal-board.tsx`, discovery asset page | P1 | search validators | none |
| FQ-09 | Agents Open Terminal, docs Terminal href, section-nav unavailable labels, notifications disabled while a mark-read save is pending, position sign-in copy | agents directory, public docs, section nav, notifications, your-position | P2 | `validate-native-v1-core`, `validate-v1-simple`, `validate-shell-nav` | none |
| FQ-10 | Missing document titles on client routes; Discovery loading copy | route layouts and selected server pages | P2 | typecheck, `pnpm build:safe` | none |
| FQ-11 | Discovery/native 404s shown as load failures; tokens/assets empty-on-error | discovery asset/market, tokens, quote asset | P0 | typecheck, `validate-layer1-market-detail` | none |
| FQ-12 | Search keyboard order, skip-link focus, browse-all-pools href, PAIRFI status docs, missing lifecycle zeros, docs/launch honesty | search, layout, market workspace, docs, analytics, launch, compare | P1 | search validators, `validate-native-v1-core`, `validate-pair-graph` | none |
| FQ-13 | Pair board URL params, filter debounce, discovery price labels, pair-page write copy, screener touch targets, history tab keyboard | pairs, market filters, token detail, pair page, screener, market workspace | P1 | typecheck, Layer 1 screener, pair layout, native V1 | none |
| FQ-14 | Transactions sign-in copy, wallet mismatch label, pair/markets write honesty, last-received trades on refresh failure, agent tab panels, mobile Intelligence dialog focus | transactions, wallet button, markets, pair page, trading panel presentation, token agents, market workspace | P1 | typecheck, hosted trading lock, pair layout, native V1 | Agent 2 for any later execution work |
| FQ-15 | Restore Layer 1 focus rings, Discovery asset hairlines, and Discovery intelligence panel chrome | compare, watchlist, homepage search, discovery asset, Why Now, Ask, Pool Watcher, hunters | P2 | typecheck, pair-graph, layer1 market detail | none |
| FQ-16 | Keep search status copy outside the results listbox; align position balance with the selected wallet | global search, your-position, watchlist filter | P2 | typecheck, contract search, terminal search | none |
| FQ-17 | Combobox listbox ownership, homepage board focus rings, root error chrome, reject-dialog overlay, create-agent H1, Sign In touch target | search, terminal board, root error, proposal review, create agent, wallet button | P2 | typecheck, contract search, pair-graph, agents-human-review, `pnpm build:safe` | Agent 2 for later review-flow changes |
| FQ-18 | Page headings on signed-out agent and load/error states; nested proposal main; slippage and quote-asset focus | notifications, agent history/edit/result, token, quote asset, pair, Discovery asset/market, proposal page, trading panel presentation, asset selector | P2 | typecheck, pair layout, hosted trading lock, native V1, layer1 market detail | Agent 2 for later trading-panel execution work |
| FQ-19 | Restore Layer 1 screener focus outlines; Retry focus; creator sign-in copy | discovery screener, creator, tokens, token detail, quote asset | P2 | typecheck, layer1 screener, native V1 | none |
| FQ-20 | Tab focus follow, compare retry, indexed price labels, wallet-mismatch copy, remaining recovery and labels | intelligence tabs, market history, compare, categories, portfolio, transactions, creator, screener, watchlist, Discovery asset, graph/passport chrome | P1 | typecheck, layer1 screener, pair-graph, pair-passport, terminal search compare, tx history UI | Agent 2 for later wallet signing work |

## Blocked

| ID | Issue | Why blocked | Owner |
|---|---|---|---|
| FQ-B1 | Live contract-address lookup activation | Hosted Redis suitability and live budget remain unapproved | Agent 1 / operator |
| FQ-B2 | Verified live prices, volume, liquidity | Indexer and provenance completeness | Agent 1 |
| FQ-B3 | Enable trading, autopilot, or agent execution | Execution, consent, and safety are out of scope | Agent 2 |
| FQ-B4 | Native 46630 live portfolio and pair figures | Depends on configured native data | existing backend |

## Approval required

| ID | Decision | Why |
|---|---|---|
| FQ-A1 | Any branding, IA, or homepage structure change beyond copy/link honesty | Material product direction |
| FQ-A2 | Restyle native 46630 pages onto Layer 1 tokens | Design-direction change |
| FQ-A3 | Browser visual sign-off | Browser automation is not authorized; operator uses the manual checklist |
| FQ-A4 | Set `metadataBase` to a public origin | Planned DEXOMO hosts must not be used until the domain is owned and configured |
| FQ-A5 | Whether Terminal `/` should stay chainwide or pin to 4663 | Accepted `/api/terminal/markets` is a chainwide native + Discovery board; the header banner still says Discovery only. Changing either is product direction. |
| FQ-A6 | Rename Agents section `Auto Pilot` to `Autonomous Trader` | `validate-shell-nav` locks the current label |
| FQ-A7 | Replace leftover `app/icon.png` color mark with the accepted mono DEXOMO icon | Metadata already points at `/favicon.ico` and `/dexomo-icon-mono.png`; swapping the file-convention icon is a branding asset change |

## Remaining after this pass

- Manual browser checklist at phone, tablet, and desktop widths.
- Native markets/portfolio/pair visual consistency, if operator later approves Layer 1 adoption on 46630 surfaces.
- Shared trading-panel layout polish that does not touch handlers, after Agent 2 integration notes.
- Native trade freshness classification waits on a public-data contract for `/api/pairs/:id/trades`. Until then the pair page keeps the last received list and labels a failed refresh.
- Full-repo `pnpm lint` still reports pre-existing baseline errors in files this session does not own.
