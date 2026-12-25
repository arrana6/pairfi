/**
 * Pinax Substreams fixture adapter.
 * Reuses the shared Substreams contract. No CLI, stream, or sink is started.
 * Robinhood Sepolia Substreams is unavailable and is refused.
 */
import { normalizeSubstreamsWindow, refuseUnauthorizedSubstreamsActivation, type GraphSubstreamsBlockFixture } from "./graph-substreams";
import { DiscoveryIngestError, type NormalizedBlockRecord } from "../types";

export function refusePinaxSepoliaSubstreams(): never {
  throw new DiscoveryIngestError(
    "capability-unavailable",
    "Pinax Robinhood Sepolia Substreams is unavailable. Discovery ingest stays on chain 4663.",
  );
}

export function normalizePinaxSubstreamsWindow(input: {
  chainId?: number;
  blocks: GraphSubstreamsBlockFixture[];
  deliveryId: string;
  observedAt: string;
  liveStream?: boolean;
  network?: "robinhood-mainnet" | "robinhood-sepolia";
}): NormalizedBlockRecord[] {
  if (input.network === "robinhood-sepolia") refusePinaxSepoliaSubstreams();
  if (input.liveStream) refuseUnauthorizedSubstreamsActivation("Pinax live stream");
  return normalizeSubstreamsWindow({ ...input, source: "pinax-substreams" });
}
