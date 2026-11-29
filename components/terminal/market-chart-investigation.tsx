"use client";

import type { ReactNode } from "react";
import { DiscoveryMarketChart } from "@/components/discovery/discovery-chart";

/**
 * Chart and timeframe controls only.
 * Analyze with PairFi AI lives in the token agent rail so a tab change does not remount the chart.
 */
export function MarketChartInvestigation({
  chainId,
  venueId,
  poolId,
  quoteSymbol,
  usdLabel,
  nowMs,
  emptyDetail,
  className,
}: {
  chainId: string;
  venueId: string;
  poolId: string;
  quoteSymbol: string;
  pairLabel: string;
  usdLabel?: string;
  nowMs?: number;
  emptyDetail?: ReactNode;
  className?: string;
}) {
  return (
    <DiscoveryMarketChart
      chainId={chainId}
      venueId={venueId}
      poolId={poolId}
      quoteSymbol={quoteSymbol}
      usdLabel={usdLabel}
      nowMs={nowMs}
      emptyDetail={emptyDetail}
      className={className}
    />
  );
}
