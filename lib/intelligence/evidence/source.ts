import type { IntelligenceSource } from "./types";

export async function resolveIntelligenceSource(): Promise<IntelligenceSource> {
  if (process.env.PAIRFI_INTELLIGENCE_DISCOVERY === "readonly") {
    const live = await import("./discovery-live");
    return live.liveDiscoverySource();
  }
  return {
    async getBundle() {
      throw new Error(
        "Discovery evidence reader is not configured. Set PAIRFI_INTELLIGENCE_DISCOVERY=readonly and DISCOVERY_DATABASE_URL to a local read-only Discovery database (pairfi, pairfi_discovery, or pairfi_discovery_fixture). The evidence engine does not write Discovery rows.",
      );
    },
  };
}
