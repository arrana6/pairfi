# DEXOMO frontend audit

Baseline: `feat/dexomo-search-ca-release` at `c215881f93b30f25c8984fcbf6cd8278c6b1d85e`.
Worktree: `/Users/arcrypto/Documents/Projects/pairfi-dexomo-frontend-quality`.
Branch: `feat/dexomo-frontend-quality`.

This audit covers the public DEXOMO shell. Admin, Discovery indexing, and trading execution stay outside this session.

## Baseline choice

`feat/dexomo-search-ca-release` already contains:

- `fix/dexomo-app-shell-nav` (`ac5e1d9`)
- `feat/dexomo-terminal-markets` (`b23537b`)
- gated Robinhood contract-address search (`3767374` through `c215881`)

`main` and `feat/terminal-product-shell` are older product shells. `feat/discovery-consolidation` and `feat/trading-safety-offline` belong to the other engineering sessions and were not used as the frontend baseline.

## Route inventory

Public routes under `app/(public)`:

| Route | Role |
|---|---|
| `/` | Terminal homepage: market boards and agent scanners |
| `/discovery` | Layer 1 Robinhood Chain 4663 screener |
| `/discovery/watchlist` | Browser-local Discovery watchlist |
| `/discovery/compare` | Discovery market comparison |
| `/discovery/assets/[address]` | Discovery token page |
| `/discovery/assets/[address]/graph` | Pair graph |
| `/discovery/markets/[chainId]/[venueId]/[poolId]` | Discovery market workspace |
| `/discovery/markets/.../passport` | Research passport |
| `/markets`, `/pairs`, `/pairs/[pairId]`, `/tokens`, `/tokens/[address]`, `/assets/[address]` | Native 46630 directory and pair/token pages |
| `/agents` and nested agent routes | Agents catalog, create, my agents, review |
| `/launchpad`, `/launch`, `/creator` | Launchpad preview and preserved native forms |
| `/portfolio`, `/transactions` | Wallet portfolio and activity |
| `/more`, `/docs` | Settings placeholders, docs, risk, network |
| `/analytics`, `/leaderboard`, `/narratives`, `/categories`, `/compare` | Preserved native research surfaces |

Layouts: root `app/layout.tsx`, public shell with header/footer/mobile tabs, admin shell. Error and loading files exist at root and public levels. `app/not-found.tsx` exists. No `global-error.tsx`.

## Genuine frontend defects

1. Header search dropdown is offset with `top-9` while the field is `h-11`, so the panel overlaps the input.
2. Header search is 8rem wide from the `sm` breakpoint, which is too narrow for a contract address.
3. Header search uses `outline-none` and has no combobox/listbox keyboard semantics.
4. Search result prices render without an indexed/unverified label.
5. Root and public error pages still use Next 15 `reset` instead of Next 16.3 `retry`. The root page also prints `error.message`.
6. Root error and not-found pages do not match the DEXOMO terminal chrome. Not-found omits the footer.
7. Logo accessible name is `Dexomo` rather than `DEXOMO`.
8. Homepage capability strip says watchlists are unavailable and sends Launchpad to `/markets`.
9. Watchlist filter placeholder says “Symbol or market key”, but the filter only matches the market key.
10. Homepage board pagination uses `pointer-events-none` links that remain keyboard-activable when disabled.
11. Portfolio copy says values reflect the latest available prices without stating that missing prices stay unavailable.
12. Wallet dialog describes the connected wallet as the “Active wallet for transactions” while trading remains locked on this shell.
13. Trading panel shows `$0.00` for empty pay/receive USD amounts.
14. Public `main` uses `overflow-x-hidden`, which can clip focus rings.
15. Footer links use host `text-sm` instead of the Layer 1 type scale and have no visible focus treatment.
16. Discovery asset load failures were presented as “not found”.
17. Homepage board search omitted Discovery token hits even when the index returned them.
18. Agents “Open Terminal” still pointed at `/discovery` after Terminal moved to `/`.
19. Several client routes inherited only the default DEXOMO title.
20. Discovery asset, token, and pair-graph rows could show a quote price with no USD-unavailable label.
21. Root layout failures had no DEXOMO `global-error` surface.
22. Signed-out transactions asked to connect a wallet while the header asks to sign in.
23. Native pair trades hid a previously received list when a later refresh failed.
24. Intelligence tabs lacked tabpanel pairing and arrow-key movement. The mobile Intelligence sheet was not a dialog with a focus trap.
25. Compare and watchlist inputs used `outline-none`, which hid the Layer 1 focus ring. Homepage search also hid focus.
26. Discovery asset pages and Discovery intelligence panels still used host cards beside Layer 1 workspace chrome.

## Honest incomplete states, not defects

- Discovery coverage, V3 absence, unverified liquidity, and missing rolling metrics are labeled unavailable.
- Trade Copilot and Autonomous Trader are catalogued as coming soon / coming later with `canExecute: false`.
- Launchpad deploy is disabled.
- More/settings and support are explicit empty or unavailable states.
- Pair-page writes stay locked through `pairSurfaceMayWrite`.
- Search CA lookup stays gated. This session does not change that contract.

## Backend or other-agent dependencies

| Item | Owner |
|---|---|
| Hosted Redis admission and live CA lookup activation | Agent 1 / operator |
| Historical indexing completeness, live prices, verified liquidity | Agent 1 |
| Trading execution, consent, wallet signing, autopilot | Agent 2 |
| Native 46630 live data availability | existing backend configuration |

## Design direction

Layer 1 (`docs/market-terminal/LAYER1_DESIGN_DIRECTION.md`) remains the source of truth for terminal chrome: dark, flat, dense, hairlines, mono numbers, unknown as a dash. Native 46630 pages keep their existing look. This session does not redesign branding or product structure.
