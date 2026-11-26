"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { MARKET_SOURCES, activeMarketSource, type MarketSource } from "./market-source";

export type MarketSourceSwitchProps = {
  /** Force the active source (tests, previews). Default: derived from the current pathname via activeMarketSource() (which wraps marketSourceFor()). */
  active?: MarketSource;
  /** "segmented": compact two-segment control for the header. "stacked": two rows with a description, for menus. */
  variant?: "segmented" | "stacked";
  /** Segmented variant only. "always" shows each chain id; "wide" shows them from 80rem up (tight headers). Default "always". */
  chainIds?: "always" | "wide";
  /** Runs after a segment is activated, for example to close the mobile menu. */
  onNavigate?: () => void;
  className?: string;
};

/**
 * Market source selector: Terminal (Robinhood Chain 4663, read-only) or Native (PairFi, 46630).
 *
 * NAVIGATION ONLY. It renders two plain links. It never touches wallet, wagmi or chain configuration, and it adds no
 * trading affordance. The two chains are never shown mixed: each segment names its own chain id.
 * All hrefs come from ./market-source (single source of truth).
 */
export function MarketSourceSwitch({ active, variant = "segmented", chainIds = "always", onNavigate, className }: MarketSourceSwitchProps) {
  const pathname = usePathname();
  // Pathname can differ between the server shell and the first client render.
  // Leave both links inactive until mount so aria-current cannot hydrate-mismatch.
  const [sourceReady, setSourceReady] = useState(false);
  useEffect(() => {
    setSourceReady(true);
  }, []);
  const current = active ?? (sourceReady ? activeMarketSource(pathname) : null);
  const stacked = variant === "stacked";

  return (
    <nav
      aria-label="Market source"
      className={cn("pf-terminal pf-source", stacked && "pf-source-stacked", className)}
      data-variant={variant}
      data-chain-ids={stacked ? "always" : chainIds}
    >
      {MARKET_SOURCES.map((source) => {
        const isActive = source.id === current;
        return (
          <Link
            key={source.id}
            href={source.href}
            prefetch={false}
            aria-current={isActive ? "true" : undefined}
            data-active={isActive ? "" : undefined}
            data-source={source.id}
            className="pf-source-link"
            onClick={onNavigate}
          >
            <span className="pf-source-label">{source.label}</span>
            <span className="pf-source-chain">{source.chainId}</span>
            {stacked ? <span className="pf-source-desc">{source.description}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}
