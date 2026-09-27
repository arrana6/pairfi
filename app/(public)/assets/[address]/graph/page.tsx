"use client";

import { Suspense, use } from "react";
import { PairGraphExplorer } from "@/components/discovery/pair-graph-explorer";

export default function AssetPairGraphPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = use(params);
  return (
    <Suspense>
      <PairGraphExplorer address={address} routeBase="assets" backHref={`/assets/${address}`} />
    </Suspense>
  );
}
