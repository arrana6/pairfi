import { holderTrend } from "@/lib/agents/observations/holders";
import { observeAssets, observePools } from "@/lib/agents/observations/normalize";
import type {
  AssetObservation,
  HolderTrend,
  ObservationCatalog,
  ObservationLoadInput,
  PoolObservation,
  WalletSignalRecord,
} from "@/lib/agents/observations/types";
import { deriveWalletSignals } from "@/lib/agents/observations/wallet-signals";

export type ObservationLoader = (input: ObservationLoadInput) => Promise<ObservationCatalog>;

/**
 * Normalized observation queries.
 * Callers do not choose PairFi, discovery, or the transfer index.
 */
export function createObservationApi(loader: ObservationLoader, now = () => new Date()) {
  return {
    async listCandidateAssets(input: ObservationLoadInput = {}): Promise<AssetObservation[]> {
      const catalog = await loader(input);
      return observeAssets(catalog, now(), { chainId: input.chainId, limit: input.limit });
    },
    async getAssetObservation(token: string, input: ObservationLoadInput = {}): Promise<AssetObservation | null> {
      const catalog = await loader({ ...input, token });
      return observeAssets(catalog, now(), { chainId: input.chainId, token, limit: 1 })[0] ?? null;
    },
    async getPoolObservations(input: ObservationLoadInput = {}): Promise<PoolObservation[]> {
      const catalog = await loader(input);
      return observePools(catalog, now(), input);
    },
    async getWalletObservations(token: string, input: ObservationLoadInput = {}): Promise<WalletSignalRecord[]> {
      const catalog = await loader({ ...input, token });
      const chainId = input.chainId ?? catalog.discoveryChainId;
      const stored = catalog.walletObservations.filter((row) => row.chainId === chainId && row.tokenAddress.toLowerCase() === token.toLowerCase());
      if (stored.length) return stored;
      if (catalog.availability.transfers !== "available") return [];
      return deriveWalletSignals({
        transfers: catalog.transfers.filter((row) => row.chainId === chainId && row.tokenAddress.toLowerCase() === token.toLowerCase()),
        now: now(),
        decimals: null,
      });
    },
    async getHolderTrend(token: string, input: ObservationLoadInput = {}): Promise<HolderTrend> {
      const catalog = await loader({ ...input, token });
      const chainId = input.chainId ?? catalog.discoveryChainId;
      return holderTrend({ chainId, token, snapshots: catalog.holderSnapshots });
    },
  };
}

export function emptyObservationCatalog(now: Date, discoveryChainId: number, nativeChainId: number | null): ObservationCatalog {
  return {
    observedAt: now.toISOString(),
    discoveryChainId,
    nativeChainId,
    assets: [],
    pools: [],
    transfers: [],
    balances: [],
    walletObservations: [],
    holderSnapshots: [],
    availability: { discovery: "unavailable", native: "unavailable", transfers: "unavailable", snapshots: "unavailable" },
  };
}
