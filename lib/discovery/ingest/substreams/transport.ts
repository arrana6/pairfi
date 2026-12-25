/**
 * Provider-specific Substreams transport descriptors.
 *
 * Live sessions stay unauthorized. Credentials are never read from disk.
 * Graph and Pinax share the filtered package and differ only in endpoint,
 * auth handle, quota ledger, and network availability.
 */
import { refuseUnauthorizedSubstreamsActivation } from "../adapters/graph-substreams";
import { refusePinaxSepoliaSubstreams } from "../adapters/pinax-substreams";
import { DiscoveryIngestError, type IngestProviderId } from "../types";
import { SHARED_SUBSTREAMS_PACKAGE_ID } from "./package";

export type SubstreamsNetwork = "robinhood-mainnet" | "robinhood-sepolia";

export type SubstreamsTransportDescriptor = {
  provider: Extract<IngestProviderId, "graph-substreams" | "pinax-substreams">;
  packageId: string;
  network: SubstreamsNetwork;
  endpoint: string | null;
  endpointStatus: "documented" | "unestablished";
  authHandle: string;
  liveAuthorized: false;
};

export const GRAPH_SUBSTREAMS_AUTH_HANDLE = "GRAPH_SUBSTREAMS_API_TOKEN";
export const PINAX_SUBSTREAMS_AUTH_HANDLE = "PINAX_SUBSTREAMS_API_TOKEN";
export const PINAX_SUBSTREAMS_MAINNET_ENDPOINT = "https://robinhood.substreams.pinax.network:443";
export const GRAPH_SUBSTREAMS_MAINNET_ENDPOINT = "mainnet.robinhood.streamingfast.io:443";

export function describeGraphTransport(network: SubstreamsNetwork = "robinhood-mainnet"): SubstreamsTransportDescriptor {
  if (network === "robinhood-sepolia") {
    throw new DiscoveryIngestError(
      "capability-unavailable",
      "Graph Robinhood Sepolia Substreams is unavailable on documented listings. Discovery ingest stays on chain 4663.",
    );
  }
  return {
    provider: "graph-substreams",
    packageId: SHARED_SUBSTREAMS_PACKAGE_ID,
    network,
    endpoint: GRAPH_SUBSTREAMS_MAINNET_ENDPOINT,
    endpointStatus: "documented",
    authHandle: GRAPH_SUBSTREAMS_AUTH_HANDLE,
    liveAuthorized: false,
  };
}

export function describePinaxTransport(network: SubstreamsNetwork = "robinhood-mainnet"): SubstreamsTransportDescriptor {
  if (network === "robinhood-sepolia") refusePinaxSepoliaSubstreams();
  return {
    provider: "pinax-substreams",
    packageId: SHARED_SUBSTREAMS_PACKAGE_ID,
    network,
    endpoint: PINAX_SUBSTREAMS_MAINNET_ENDPOINT,
    endpointStatus: "documented",
    authHandle: PINAX_SUBSTREAMS_AUTH_HANDLE,
    liveAuthorized: false,
  };
}

export function refuseCredentialFileRead(path: string): never {
  throw new DiscoveryIngestError(
    "credential-read-refused",
    `Substreams credential retrieval from '${path}' is refused. Runtime injection requires a later approval.`,
  );
}

export function openLiveSubstreamsTransport(descriptor: SubstreamsTransportDescriptor): never {
  assertLiveTransportUnauthorized(descriptor);
  return refuseUnauthorizedSubstreamsActivation("live transport");
}

export function assertLiveTransportUnauthorized(descriptor: SubstreamsTransportDescriptor): void {
  if (descriptor.liveAuthorized !== false) {
    refuseUnauthorizedSubstreamsActivation("live transport");
  }
}
