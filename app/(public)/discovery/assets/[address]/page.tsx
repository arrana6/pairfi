"use client";

import { use } from "react";
import { DiscoveryAssetWorkspace } from "@/components/terminal/discovery-asset-workspace";

/**
 * Discovery token detail (Next 16: `params` is a Promise).
 * Figures come from GET /api/discovery/assets/:address and, for the chart, the selected pool candle API.
 */
export default function DiscoveryAssetPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = use(params);
  return <DiscoveryAssetWorkspace address={address} />;
}
