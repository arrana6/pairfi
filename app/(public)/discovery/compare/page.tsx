"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { MarketCompare } from "@/components/terminal/market-compare";
import { LoadingRows, TerminalSurface } from "@/components/terminal-ui";
import { parseCompareKeys } from "@/lib/terminal/compare";

export default function DiscoveryComparePage() {
  return (
    <Suspense
      fallback={
        <TerminalSurface className="mx-auto w-full max-w-[var(--pf-shell-max,1400px)] px-3 py-4 md:px-4">
          <LoadingRows rows={6} label="Loading comparison" caption="Loading. No comparison figures are filled in while this waits." />
        </TerminalSurface>
      }
    >
      <CompareRoute />
    </Suspense>
  );
}

function CompareRoute() {
  const sp = useSearchParams();
  const keys = parseCompareKeys(sp.get("keys") ?? sp.get("markets"));
  return <MarketCompare keys={keys} />;
}
