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
import { buildMarketIntelligence } from "@/lib/intel/terminal/compute";
import type { AssetIntelligence, IntelligenceHistoryLoader } from "@/lib/intel/terminal/types";

export type ObservationLoader = (input: ObservationLoadInput) => Promise<ObservationCatalog>;

/**
 * Normalized observation queries.
 * Callers do not choose DEXOMO, discovery, or the transfer index.
 */
export function createObservationApi(loader: ObservationLoader, now = () => new Date(), historyLoader?: IntelligenceHistoryLoader) {
  return {
    async getMarketIntelligence(token: string, input: ObservationLoadInput & { marketLimit?: number; asOf?: string; poolId?: string; venue?: string } = {}): Promise<AssetIntelligence> {
      const catalog = await loader({ ...input, token });
      const at = input.asOf ? new Date(input.asOf) : now();
      const chainId = input.chainId ?? catalog.discoveryChainId;
      const asset = observeAssets(catalog, at, { chainId, token, limit: 1 })[0];
      const pools = observePools(catalog, at, { chainId, token, limit: 100 })
        .filter(pool => (!input.poolId || pool.poolId === input.poolId.toLowerCase()) && (!input.venue || pool.venue === input.venue))
        .sort((a, b) => Number(b.baseToken === token.toLowerCase()) - Number(a.baseToken === token.toLowerCase()) || Number(b.liquidityUsd ?? -1) - Number(a.liquidityUsd ?? -1) || a.poolId.localeCompare(b.poolId));
      const cap = Math.min(3, Math.max(1, input.marketLimit ?? 3));
      const selected = [...new Map(pools.map(pool => [`${pool.chainId}:${pool.venue}:${pool.poolId}`, pool])).values()];
      const markets = asset ? await Promise.all(selected.slice(0, cap).map(async pool => {
        const history = await historyLoader?.(pool, at, input.previewHost).catch(error => { if (input.marketSourcePolicy === "api-only") throw error; return undefined; });
        return buildMarketIntelligence({ asset, pool, catalog, now: at, history: history ?? { candles: [], snapshots: [], trades: [], tradeCoverage: null, limitations: ["History unavailable."] } });
      })) : [];
      const marketsTruncated = selected.length > cap || pools.length === 100;
      return { schemaVersion: "1", chainId, asset: token.toLowerCase(), generatedAt: at.toISOString(), markets, marketsTruncated,
        availability: markets.length === 0 ? "unavailable" : marketsTruncated || markets.some(row => row.availability !== "available") ? "partial" : "available",
        sourceAvailability: catalog.availability };
    },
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
      if (stored.length) return stored.filter((r) => Date.parse(r.observedAt) >= now().getTime() - 24 * 60 * 60_000 && Date.parse(r.observedAt) <= now().getTime());
      if (catalog.availability.transfers !== "available") return [];
      return deriveWalletSignals({
        transfers: catalog.transfers.filter((row) => row.chainId === chainId && row.tokenAddress.toLowerCase() === token.toLowerCase()),
        now: now(),
        decimals: null,
        historyComplete: catalog.transferCoverage?.historyComplete ?? false,
        truncated: catalog.transferCoverage?.truncated,
      });
    },
    async getHolderTrend(token: string, input: ObservationLoadInput = {}): Promise<HolderTrend> {
      const catalog = await loader({ ...input, token });
      const chainId = input.chainId ?? catalog.discoveryChainId;
      return holderTrend({ chainId, token, snapshots: catalog.holderSnapshots });
    },
    async getTransferActivity(token: string, input: ObservationLoadInput = {}): Promise<TransferActivity> {
      const catalog = await loader({ ...input, token });
      const chainId = input.chainId ?? catalog.discoveryChainId;
      const available = catalog.availability.transfers === "available";
      const asset = observeAssets(catalog, now(), { chainId, token, limit: 1 })[0] ?? null;
      return {
        chainId,
        token: token.toLowerCase(),
        transferCount: available ? asset?.transferCount ?? null : null,
        completeness: !available ? "unavailable" : catalog.transferCoverage?.windowComplete ? "complete" : "partial",
        coverage: catalog.transferCoverage,
      };
    },
    async getPairFiMarketState(token: string, input: ObservationLoadInput = {}): Promise<PairFiMarketState> {
      const catalog = await loader({ ...input, token });
      const normalized = token.toLowerCase();
      const pools = observePools(catalog, now(), { token: normalized });
      const native = pools.filter(
        (pool) => pool.sourceType === "PAIRFI_NATIVE" && (pool.baseToken === normalized || pool.quoteToken === normalized),
      );
      const statusValue = native[0]?.metadata.status;
      const listed = native.length > 0 ? true : catalog.availability.native === "available" ? false : null;
      return {
        token: normalized,
        listed,
        status: typeof statusValue === "string" ? statusValue : null,
      };
    },
  };
}

export type TransferActivity = {
  chainId: number;
  token: string;
  transferCount: number | null;
  completeness: "complete" | "partial" | "unavailable";
  coverage?: ObservationCatalog["transferCoverage"];
};

export type PairFiMarketState = {
  token: string;
  listed: boolean | null;
  status: string | null;
};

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
