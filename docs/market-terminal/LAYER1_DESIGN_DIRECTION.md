# PairFi Layer 1: design direction

**Identity.** A working instrument, not a dashboard. Dark, flat, dense: tonal surfaces and hairlines instead of cards, mono tabular numbers, one cool accent. Unknown is shown as a muted dash with a reason, never as `0`. Layer 1 is the read-only Robinhood Chain (4663) terminal plus the shared header and footer. Native PairFi pages (46630) keep their look and opt in only by using `.pf-terminal`. The two chains never mix on one surface; the market-source selector is navigation only.

## Color (tokens under `.pf-terminal`, utilities `bg-pf-*`, `text-pf-*`, `border-pf-*`)
| Role | Token | Notes (contrast on ink-0 / lightest surface ink-3) |
|---|---|---|
| Surfaces | `ink-0` = host `--background`, `ink-1`, `ink-2`, `ink-3` | steps of ~0.04 L; ink-0 is the page, so no seams |
| Hairlines | `line` 10%, `line-strong` 20% | the main structure; replaces borders-on-cards |
| Text 1 / 2 / 3 | `fg-1` `fg-2` `fg-3` | 18.5 / 11.6 / 7.6 on ink-0; 14.7 / 9.2 / 6.0 on ink-3 |
| Up / Down | `up` teal-aqua, `down` orange-red | 13.0 / 6.0; differ in hue and lightness (deuteranopia dE 21); sign + arrow always repeat it |
| Flat / Unavailable | `flat`, `na` | 9.4 / 6.5; `na` is for dashes, never for zeros |
| Accent | `accent` (+ `on-accent`) | 10.9; focus ring, active nav, links, fresh dot |
| Warning | `warn` | 11.4; stale data, testnet rail |

All text tokens are at least 4.5:1 on every surface (asserted by `scripts/validate-layer1-ui-primitives.ts`).

## Type, density, spacing, motion
- Fonts stay Geist (text) and Geist Mono (numbers). Numbers: `font-mono tabular-nums`. Scale: `pf-t-micro` 10/14 uppercase labels, `pf-t-xs` 11/16, `pf-t-sm` 12/16, `pf-t-base` 13/20 (tables, body), `pf-t-lg` 16/22 (metrics), `pf-t-xl` 20/26, `pf-t-2xl` 28/32. Use `pf-t-*`, not `text-xs/sm`: the `cn` helper reads an unknown `text-<size>` next to a text color as a color and drops it.
- Rows 34px (`compact`) or 44px (`comfortable`, touch). Cell padding 10px, panel gap 12px, header 52px (`--pf-header-h`), shell 1400px (`--pf-shell-max`). Radius 3px (`--pf-radius`). No shadows except tooltips.
- Motion: an 800ms update flash (opt-in `data-flash`), skeleton pulse, menu slide. All stop under `prefers-reduced-motion` (rule scoped to `.pf-terminal`).
- Focus: 2px accent outline on everything keyboard-reachable inside `.pf-terminal`. Tables are keyboard operable (one tab stop per row, Arrow/Home/End between rows).

## Mobile (360px up)
Header: mark-only logo, source switch, wallet, menu; bottom tab bar; search and full nav live in the menu. `DataTable` below 40rem of container width: sort chips replace the header; rows become two lines (primary + value, then labelled secondary cells). From 40rem columns collapse by `priority` (3 hides under 48rem, 4 under 56, 5 under 66, 6 under 76). `layout="scroll"` keeps all columns and adds a sticky first column.

## What is global and what is scoped
- **Global tokens changed: none.** Nothing above the Layer 1 block of `app/globals.css` was touched; `components/ui/*` is unchanged.
- Added globally but inert until used: `@theme inline` names `pf-*`, `@utility pf-t-*`, keyframes `pf-flash-up` and `pf-flash-down`, all selectors prefixed `pf-`.
- Scoped: `.pf-terminal` (tokens, focus ring, reduced motion); `.pf-chrome` (header and footer only): remaps `--border --input --popover --popover-foreground --muted --muted-foreground --radius` and flattens `Button` default/outline inside it. The portaled sign-in dialog and every native page keep the host look.

## Primitives (`import { ... } from "@/components/terminal-ui"`)
- `TerminalSurface`: page root, opens the token scope, paints no background. Every primitive also self-scopes.
- `DataTable`: controlled sort (`sort`, `onSortChange`, `aria-sort` only on sortable headers), `rowHref` / `onRowClick`, `priority`, `mobile` roles, `loading`, `empty`, `unavailable`, `stickyHeader`, `stickyFirstColumn`, `maxHeight`. It never sorts or fetches.
- `ChangeCell`: percent with sign and arrow; `null` is a dash with `reason`, a measured zero is flat `0.00%`.
- `MetricValue`, `StatStrip`: formatted value in mono; unavailable-aware; the strip is hairline-separated, not cards.
- `UnavailableValue`: dash, dotted underline, reason tooltip; accessible name "unavailable".
- `FreshnessPill`: `fresh | stale | unknown`, age, coverage `complete | partial | unavailable | unknown` (always about PairFi's indexed scope).
- `PanelHeader`, `Section`: title line with pair-rail mark, `description`, `actions` slot.
- `EmptyState`, `IndexingState` ("PairFi is still indexing ..."), `UnavailableState` (`role="alert"`, `retry` slot), `LoadingRows`: honest copy; none claims full-chain coverage or blames a local database.
- `MarketSourceSwitch` + `marketSourceFor()` / `activeMarketSource()` (`market-source.ts`, the only place the selector hrefs live; `TERMINAL_HOME_HREF` is flipped to `/` when the terminal becomes home).
- `TokenIcon`, `PairGlyph`: flat decorative marks; always print the symbol as text beside them.
