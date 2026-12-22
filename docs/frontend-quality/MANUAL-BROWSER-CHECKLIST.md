# Manual browser checklist

Browser automation was not used. Open the local app and check these items by hand.

Suggested local URL after `pnpm dev`: [http://127.0.0.1:4173](http://127.0.0.1:4173) or the preview URL printed by the dev script. Direct Next: [http://127.0.0.1:4174](http://127.0.0.1:4174).

Use phone (~375px), tablet (~768px), and desktop (~1280px) widths.

## Shell

- [ ] Skip to content appears on keyboard focus and lands on `#content`.
- [ ] Header shows DEXOMO lockup, Terminal / Agents / Markets / Launchpad / Portfolio / More.
- [ ] Discovery-only banner appears on `/` and `/discovery`.
- [ ] Phone tab bar has five items and 44px targets. More stays in the menu.
- [ ] Footer coverage sentence is visible above the phone tab bar.

## Search

- [ ] `/` focuses header search on tablet/desktop.
- [ ] Phone search is available in the menu.
- [ ] Dropdown sits fully below the field and does not cover the input.
- [ ] Arrow keys move the active result. Enter opens it. Escape closes.
- [ ] Contract-address query keeps identity copy and does not claim verified liquidity.
- [ ] Missing prices show as `—`, present prices are labeled indexed / unverified.
- [ ] Browser tab titles change on `/portfolio`, `/discovery`, `/markets`, `/pairs`, and a pair or token page.

## Terminal and Discovery

- [ ] `/` boards load, empty, unavailable, and fallback states without placeholder prices.
- [ ] Gainers/Losers do not present recency rows as a ranking.
- [ ] Homepage capability strip: Watchlist opens `/discovery/watchlist`, Launchpad opens `/launchpad`.
- [ ] `/discovery` screener filters, compare picks, and watchlist stars work.
- [ ] Watchlist filter matches a saved pair symbol after the row loads.
- [ ] Disabled Previous/Next on the homepage board cannot be activated from the keyboard.

## Native, wallet, agents

- [ ] `/markets` keeps 4663 and 46630 directories separate.
- [ ] A Discovery row with a quote price and no USD price says USD is unavailable.
- [ ] Pair page trading controls stay locked or disabled according to existing eligibility. No new execute path.
- [ ] Empty trading amounts do not show `$0.00` as a quote.
- [ ] Pair page and `/markets` say pair-page writes stay off in this shell.
- [ ] Signed-out `/transactions` asks to sign in. A connected wallet that is not the selected session account shows Choose wallet.
- [ ] If a pair trades refresh fails after a successful load, the last received trades stay visible and are labeled as a failed refresh.
- [ ] Portfolio signed-out state asks for sign-in. Signed-in missing figures stay unavailable.
- [ ] `/agents/trade-copilot` and `/agents/autonomous-trader` remain non-executing.
- [ ] `/launchpad` Deploy stays disabled.

## Errors and recovery

- [ ] Unknown URL shows DEXOMO not-found with header, footer, and a Terminal link.
- [ ] Forced error UI offers Try again and does not invent market figures.
- [ ] Discovery asset load failure offers Retry. A missing indexed asset says it was not found, without Retry as if the index were down.
- [ ] Skip to content moves focus into `#content`.
- [ ] Browse all pools from a Discovery market opens `/discovery` with the pair filter applied.

## Accessibility

- [ ] Visible focus on nav, search, footer links, and watchlist actions.
- [ ] Search results are announced as a list of options. Status and contract identity copy sit outside that list.
- [ ] Header search shows a visible keyboard focus ring. Arrow keys move the active option; Tab does not walk each result.
- [ ] Homepage board tabs and venue chips show a visible keyboard focus ring.
- [ ] Root error page, if forced, still shows header, footer, and Try again.
- [ ] Reject proposal, if opened, stays in a modal until Cancel or Escape.
- [ ] Signed-out `/agents/notifications`, `/agents/create`, and an agent history URL still show a page heading above the sign-in panel.
- [ ] Token, quote-asset, pair, Discovery asset, and Discovery market loading or missing states still have a page heading.
- [ ] Pair-page slippage presets and custom slippage show a visible keyboard focus ring. Trading stays locked.
- [ ] `/discovery` search and filter fields show the Layer 1 keyboard focus outline.
- [ ] Signed-out `/creator` asks to sign in. Retry on creator, tokens, and quote-asset errors shows a visible focus ring.
- [ ] Intelligence tabs and Market history tabs move focus with arrow keys.
- [ ] Native `/compare` load failure offers Retry. Remove names the market.
- [ ] Discovery asset, screener, and watchlist USD figures are labeled indexed / unverified.
- [ ] A connected wallet that is not the selected session account sees Choose wallet on `/portfolio` and `/transactions`.
- [ ] Discovery asset page uses hairline rows. Quote prices without USD still say USD is unavailable.
- [ ] Compare, watchlist, and homepage search show a visible keyboard focus ring.
- [ ] Discovery market history tabs and Intelligence tabs move with arrow keys.
- [ ] On a phone, opening Intelligence traps focus until Escape or Close, then returns focus.
- [ ] Reduced-motion preference does not leave essential state unlabeled.
