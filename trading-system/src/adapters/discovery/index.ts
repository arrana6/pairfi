import type { ExecutionFlags } from "../../config.ts";
import type { Store } from "../../db/store.ts";
import { FixtureDiscoveryClient } from "./fixture.ts";
import { HttpDiscoveryClient } from "./http.ts";
import type { DiscoveryClient } from "./types.ts";

export function createDiscovery(flags: ExecutionFlags, store: Store): DiscoveryClient {
  if (flags.discoverySource === "http") {
    if (!flags.discoveryBaseUrl) {
      throw new Error("PAIRFI_TS_DISCOVERY_SOURCE=http requires PAIRFI_TS_DISCOVERY_BASE_URL");
    }
    return new HttpDiscoveryClient(flags.discoveryBaseUrl);
  }
  return new FixtureDiscoveryClient(store);
}

export type { DiscoveryClient, DiscoveryMarket } from "./types.ts";
