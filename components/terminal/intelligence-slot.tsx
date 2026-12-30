import type { ReactNode } from "react";
import type { DiscoveryFreshness, DiscoveryTerminalWindows } from "@/lib/discovery/terminal-metrics";
import type { MarketRef } from "@/lib/terminal/market-ref";

/**
 * The reserved region of a Layer 1 market page where Layer 2 (Ask DEXOMO, New Launch Hunter, Momentum Scout,
 * Whale Watcher, RWA Scout, Pair Hunter and custom agents) attaches. Layer 1 mounts it once, passes the market
 * identity plus the same `windows` / `freshness` the page itself shows, and never fills it with its own
 * analysis. Layer 2 reads any further data through the Discovery API boundary, never the Discovery database.
 *
 * This is a landmark with a stable contract: the market page can mount it today, and intelligence modules can
 * render into it later through `children` without the page changing.
 *
 * Mounting Layer 2 later
 * ----------------------
 * Pass agent / panel trees as `children`. Keep `market`, `windows`, and `freshness` as the props the page
 * already has — do not open Discovery DB from children. Prefer composing existing panels (Ask, Why Now, Watch)
 * inside the slot rather than inventing a parallel market identity. See
 * `docs/market-terminal/LAYER2_EXTENSION_POINTS.md`.
 */
export const INTELLIGENCE_SLOT_ID = "market-intelligence";
export const INTELLIGENCE_SLOT_LABEL = "Market intelligence";

export type IntelligenceSlotProps = {
  /** Validated Discovery (or attached) market identity. `marketKey` is the stable join key for agents. */
  market: MarketRef;
  /** The market's closed 5m / 1h windows exactly as the page shows them. Absent when the data service did not send them. */
  windows?: DiscoveryTerminalWindows;
  /** Stream / cursor freshness exactly as the page shows it. Absent when the data service did not send it. */
  freshness?: DiscoveryFreshness;
  /**
   * Layer 2 content (Ask DEXOMO, scout summaries, custom agent panels). Nothing is rendered inside the
   * landmark when this is empty — the slot still reserves the region and exposes data-* hooks.
   */
  children?: ReactNode;
  className?: string;
};

export function IntelligenceSlot({ market, windows, freshness, children, className }: IntelligenceSlotProps) {
  return (
    <section
      id={INTELLIGENCE_SLOT_ID}
      aria-label={INTELLIGENCE_SLOT_LABEL}
      data-slot="market-intelligence"
      data-market-key={market.marketKey}
      data-chain-id={String(market.chainId)}
      data-venue-id={market.venueId}
      data-pool-id={market.poolId}
      data-pool-manager={market.poolManager ?? ""}
      data-windows={windows ? "present" : "absent"}
      data-freshness={freshness ? "present" : "absent"}
      className={className}
    >
      {children}
    </section>
  );
}
