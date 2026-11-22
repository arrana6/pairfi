# Layer 2 extension points (IntelligenceSlot + MarketRef)

Layer 1 owns Discovery market pages, screener chrome, and the terminal metrics contract (`windows` / `freshness`).
Layer 2 (agents and intelligence) **attaches** to a market; it does not redefine market identity and does not open the Discovery database.

This document is the contract for mounting Ask PairFi, New Launch Hunter, Momentum Scout, Whale Watcher, RWA Scout, Pair Hunter, and custom agents onto a Layer 1 market surface.

---

## 1. Stable identity: `MarketRef`

Module: `lib/terminal/market-ref.ts` (pure — no React, no I/O, no DB).

```ts
type MarketRef = {
  chainId: number;      // Discovery = 4663
  venueId: string;      // e.g. uniswap-v2 | uniswap-v4
  poolId: string;       // 0x + 40 hex (V2) or 0x + 64 hex (V4)
  poolManager?: string; // informational only (V4)
  marketKey: string;    // `${chainId}:${venueId}:${poolId}`
};
```

Rules:

| Rule | Detail |
| --- | --- |
| Key | `marketKey = chainId:venueId:poolId` only. **Never** put `poolManager` in the key or URL. |
| URL | Exact `/discovery/markets/{chainId}/{venueId}/{poolId}` via `discoveryMarketHref` / `marketLinks`. |
| 4663 ≠ native | Discovery markets must **never** link to `/pairs/:id`, `/tokens/:address`, or other native-only 46630 routes. |
| Validation | Use `marketRefFrom` / `parseMarketKey`. Malformed `poolId` → `null` (never emit a href). |
| Data access | Agents read Discovery through `/api/discovery/...` and `hooks/use-api.ts` only. |

Helpers: `marketRefFrom`, `parseMarketKey`, `discoveryMarketHref`, `discoveryMarketHrefFrom`, `marketLinks`, `marketHrefFromIdentity`, `isDiscoveryMarketRef`, `isDiscoveryMarketHref`, `isNativeOnlyPath`.

Private agent result handoffs (`resultHandoff` in `lib/agents/definitions/private-results.ts`) resolve Discovery market keys to the same Discovery href.

---

## 2. Mount point: `IntelligenceSlot`

Module: `components/terminal/intelligence-slot.tsx`.

Landmark props (stable):

| Prop | Purpose |
| --- | --- |
| `market: MarketRef` | Exact market the page is showing (`data-market-key`, chain/venue/pool attrs). |
| `windows?: DiscoveryTerminalWindows` | Same closed `m5` / `h1` windows the page displays. |
| `freshness?: DiscoveryFreshness` | Same freshness the page displays. |
| `children?` | Layer 2 UI. Empty children still reserve the landmark. |

DOM contract:

- `id="market-intelligence"` (`INTELLIGENCE_SLOT_ID`)
- `aria-label="Market intelligence"`
- `data-slot="market-intelligence"`
- `data-windows` / `data-freshness` = `"present"` \| `"absent"`

Layer 1 mounts the slot once (via `MarketCommandCenter`). Layer 2 fills `children` later without changing the page shell.

---

## 3. Command-center handoff (already wired)

`components/terminal/market-command.tsx`:

1. Builds / normalises a `MarketRef` from `attachment` or `discovery`.
2. Forces Discovery `marketHref` through `marketLinks` / `discoveryMarketHref` (kills native-only paths for 4663).
3. Wraps Ask / Why Now / Watch (`MarketExperience`) inside `IntelligenceSlot`.
4. Forwards optional `windows` / `freshness` into the slot for agents.

Reuse — do not fork:

- **Ask PairFi** — `AskPanel` inside `MarketExperience` (uses `AskMarket` + `marketHref`).
- **Why Now** — `WhyNowPanel` (intelligence API; pass `venueId` + `poolId`).
- **Watch** — `MarketWatchPanel` + `marketScope` / `AttachedScope` from `lib/terminal/market-scope.ts`.
- **Intel types** — `lib/intel/terminal/*` (`MarketIntelligence`, windows, freshness) for computation; Layer 1 terminal metrics remain `lib/discovery/terminal-metrics.ts`.

Helper: `discoveryMarketAttachment(...)` builds a validated Discovery `MarketAttachment`.

---

## 4. Per-agent extension points

All agents below consume `MarketRef` (+ optional `windows` / `freshness`) from `IntelligenceSlot` props or an equivalent attachment. None open Prisma Discovery clients.

### Ask PairFi

- **Mount:** child of `IntelligenceSlot` (already via `MarketExperience` → `AskPanel`).
- **Input:** `AskMarket` built from `MarketRef` + base/quote addresses + Discovery `marketHref`.
- **Reads:** `/api/intel/ask|dyor/...` only.
- **Watch bridge:** `watchFromAsk` → `MarketScope` with Discovery `href`.

### New Launch Hunter (NLH)

- **Mount:** `HunterPanels` under `IntelligenceSlot` (via `MarketExperience`) + Agentic Terminal `/agents` Watchers & Hunters cards → `/agents/create?template=new-launch-hunter`.
- **Input:** `MarketRef` for a young Discovery market; use `windows.m5` / `freshness` for “just indexed” context.
- **Reads:** Discovery list/detail API (`sort=new` / young-market windows). Never native launch pages for 4663 pools.
- **Outbound links:** `discoveryMarketHref(ref)` only.

### Momentum Scout

- **Mount:** `HunterPanels` card inside `IntelligenceSlot` children; create deep-link `template=momentum-scout`.
- **Input:** `MarketRef` + Layer 1 `windows` (price/volume change) and/or `lib/intel/terminal` window comparisons.
- **Reads:** Discovery candles/swaps API or intelligence HTTP — not Discovery DB.
- **Handoff:** suggestion `marketHref` must be Discovery path (`resultHandoff` / `marketHrefFromIdentity`).

### Whale Watcher

- **Mount:** `HunterPanels` + create `template=whale-watcher`; wallet deep-links via `discoveryAssetGraphHref(base)` when used from results.
- **Input:** `MarketRef` + asset address; reuse `walletSignals` from intel types when present.
- **Reads:** observation / intelligence APIs. V4 shared PoolManager is **not** a wallet identity — use `poolId`, treat `poolManager` as informational only.

### RWA Scout

- **Mount:** `HunterPanels` + create `template=rwa-scout`.
- **Input:** `MarketRef` + token metadata from Discovery asset API.
- **Reads:** Discovery asset + market APIs. Link every cited market with `discoveryMarketHref`.

### Pair Hunter

- **Mount:** `HunterPanels` + create `template=pair-hunter`; Agentic Terminal hunters section.
- **Input:** base/quote + candidate `MarketRef`s from Discovery search/list.
- **Outbound:** exact Discovery market URLs; never rewrite a 4663 pool to `/pairs/:id`.

**Shared UI module:** `components/terminal/hunter-panels.tsx` (`data-hunter-panels`). Workspace mounts a **single** `IntelligenceSlot` via `MarketCommandCenter` (no empty duplicate landmark).

### Custom agents

1. Accept `MarketRef` (and optional `windows` / `freshness`) as constructor / run input.
2. Persist `marketKey` (not PoolManager, not a native pair id) when attaching to a Discovery market.
3. Emit result links through `discoveryMarketHref` / `marketHrefFromIdentity` / `resultHandoff`.
4. Render UI by passing nodes as `IntelligenceSlot` `children`, or link to `#market-intelligence`.
5. Read market data only through Discovery / intelligence HTTP boundaries.

---

## 5. Database boundary (mandatory)

| Store | Client | Layer 2 |
| --- | --- | --- |
| Discovery (`pairfi_discovery`) | `@/lib/discovery/db` (indexer/writers); hosted via Discovery API | **Do not open.** Use `/api/discovery/...`. |
| Native (`pairfi_native_*`) | `@/lib/db` | Native pair pages / 46630 only. |
| Agents | `@/lib/agents/db` | Agent definitions, runs, suggestions — not Discovery tables. |

Local note: `queries-local.ts` catalog reads use `@/lib/discovery/db` (`pairfi_discovery`). Native `token` / `protocolState` rows in that file stay on `@/lib/db`. Layer 2 must still treat the Discovery API as the only integration surface and must not open Discovery Prisma.

---

## 6. Checklist before shipping a Layer 2 module

- [ ] Identity comes from `marketRefFrom` / `parseMarketKey` (malformed → no link).
- [ ] Every Discovery CTA uses `/discovery/markets/{chainId}/{venueId}/{poolId}`.
- [ ] No 4663 href contains `/pairs/`, `/tokens/`, or other native-only paths.
- [ ] `poolManager` never appears in `marketKey` or URL.
- [ ] UI mounts under `IntelligenceSlot` (or links to it) with the same `windows` / `freshness` the page shows when available.
- [ ] No import of Discovery Prisma / `lib/discovery/db` from agent runtime.
- [ ] `scripts/validate-layer1-layer2-ready.ts` passes.
