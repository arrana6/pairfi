"use client";

import { Suspense, use } from "react";
import { PairGraphExplorer } from "@/components/discovery/pair-graph-explorer";

export default function DiscoveryPairGraphPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = use(params);
  return (
    <Suspense>
      <PairGraphExplorer address={address} routeBase="discovery" backHref={`/discovery/assets/${address}`} />
    </Suspense>
  );
}
