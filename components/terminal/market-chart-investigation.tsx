"use client";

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
  className,
}: {
  chainId: string;
  venueId: string;
  poolId: string;
  quoteSymbol: string;
  pairLabel: string;
  className?: string;
}) {
  return (
    <DiscoveryMarketChart
      chainId={chainId}
      venueId={venueId}
      poolId={poolId}
      quoteSymbol={quoteSymbol}
      className={className}
    />
  );
}
