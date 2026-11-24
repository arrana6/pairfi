"use client";

import { useSearchParams } from "next/navigation";
import { DiscoveryMarketChart } from "@/components/discovery/discovery-chart";
import { AiInvestigationChrome } from "@/components/terminal/ai-investigation-panel";
import { investigationWindowForChart } from "@/lib/terminal/ai-investigation";

/** Chart, interval controls, and the AI action stay on one row. The report sits under the chart. */
export function MarketChartInvestigation({
  chainId,
  venueId,
  poolId,
  quoteSymbol,
  pairLabel,
}: {
  chainId: string;
  venueId: string;
  poolId: string;
  quoteSymbol: string;
  pairLabel: string;
}) {
  const windowChoice = investigationWindowForChart(useSearchParams().get("tf"));
  const numericChain = Number(chainId);
  return (
    <AiInvestigationChrome
      chainId={Number.isInteger(numericChain) ? numericChain : 0}
      venueId={venueId}
      poolId={poolId}
      pairLabel={pairLabel}
      windowChoice={windowChoice}
    >
      {({ button, panel }) => (
        <div className="flex min-w-0 flex-col gap-3">
          <DiscoveryMarketChart
            chainId={chainId}
            venueId={venueId}
            poolId={poolId}
            quoteSymbol={quoteSymbol}
            toolbarEnd={button}
          />
          {panel}
        </div>
      )}
    </AiInvestigationChrome>
  );
}
