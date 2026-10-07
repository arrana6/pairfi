import { loadObservationCatalog } from "@/lib/agents/observations/catalog";
import { createObservationApi, type PairFiMarketState, type TransferActivity } from "@/lib/agents/observations/service";
import type { AssetObservation, PoolObservation, WalletSignalRecord } from "@/lib/agents/observations/types";
import type { ChainObservation, ObservationProvider, ObservationQuery } from "@/lib/agents/strategy/observations";
import type { StrategyAssetType } from "@/lib/agents/strategy/types";

type ObservationApi = ReturnType<typeof createObservationApi>;

/**
 * Strategy-facing adapter over the normalized observation API.
 * It does not read discovery tables or submit transactions.
 */
export function createRobinhoodObservationProvider(api: ObservationApi = createObservationApi(loadObservationCatalog)): ObservationProvider {
  return {
    id: "robinhood-observation-provider",
    async load(query) {
      const assets = await api.listCandidateAssets({ limit: query.limit });
      const observations: ChainObservation[] = [];
      for (const asset of assets) {
        const observation = await toChainObservation(api, asset, query);
        if (!observation) continue;
        if (observation.universe !== query.universe) continue;
        if (!query.assetTypes.includes(observation.assetType)) continue;
        if (query.maxAgeHours != null && observation.ageHours != null && observation.ageHours > query.maxAgeHours) continue;
        observations.push(observation);
      }
      return { observations: observations.slice(0, query.limit), reason: observations.length ? null : "No Robinhood Chain candidates were observed for this strategy." };
    },
  };
}

async function toChainObservation(api: ObservationApi, asset: AssetObservation, query: ObservationQuery): Promise<ChainObservation | null> {
  const now = new Date(query.now);
  const [detail, pools, wallets, holders, transfers, market] = await Promise.all([
    api.getAssetObservation(asset.token, { chainId: asset.chainId }),
    api.getPoolObservations({ chainId: asset.chainId, token: asset.token }),
    api.getWalletObservations(asset.token, { chainId: asset.chainId }),
    api.getHolderTrend(asset.token, { chainId: asset.chainId }),
    api.getTransferActivity(asset.token, { chainId: asset.chainId }),
    api.getPairFiMarketState(asset.token),
  ]);
  const current = detail ?? asset;
  const related = pools.filter((pool) => pool.baseToken === current.token || pool.quoteToken === current.token);
  const quote = related.find((pool) => pool.baseToken === current.token) ?? related[0] ?? null;
  const walletKnown = transfers.completeness !== "unavailable" || wallets.length > 0;
  return {
    id: `${current.chainId}:${current.token}`,
    chainId: current.chainId,
    universe: "ROBINHOOD_CHAIN",
    subjectKind: "TOKEN",
    subjectRef: current.token,
    symbol: current.symbol ?? "",
    name: current.name ?? "",
    assetType: assetTypeFor(current),
    observedAt: current.observedAt,
    source: current.sourceType,
    ageHours: ageHours(current.firstSeenAt, now),
    liquidityUsd: finiteNumber(current.liquidityUsd),
    volumeUsd: finiteNumber(current.volumeUsd),
    volumeGrowthPct: null,
    holderCount: holders.holderCount,
    holderGrowthPct: holders.growthPercent,
    transferCount: transfers.transferCount,
    transferVelocity: null,
    buyCount: counts(related, "buyCount"),
    sellCount: counts(related, "sellCount"),
    whaleAccumulationWallets: walletKnown ? uniqueWallets(wallets, "ACCUMULATING") : null,
    whaleDistributionWallets: walletKnown ? uniqueWallets(wallets, "DISTRIBUTING") : null,
    walletActivitySpike: walletKnown ? wallets.some((row) => row.classification === "HIGH_ACTIVITY") : null,
    listedOnPairFi: market.listed,
    quoteAsset: quote?.quoteToken ?? null,
    quoteSymbol: quote?.quoteSymbol ?? null,
    creator: addressMetadata(related, "creator"),
    poolAddress: quote?.poolAddress ?? null,
    evidence: evidenceFor(current, transfers, market),
  };
}

function evidenceFor(asset: AssetObservation, transfers: TransferActivity, market: PairFiMarketState): Record<string, unknown> {
  return {
    holderCoverage: "partial",
    walletCoverage: "partial",
    transferCoverage: transfers.completeness,
    pairFiListed: market.listed,
    pairFiStatus: market.status,
    sourceType: asset.sourceType,
    sources: asset.sources,
  };
}

function assetTypeFor(asset: AssetObservation): StrategyAssetType {
  const category = (asset.category ?? "").toLowerCase();
  if (category.includes("stock")) return "STOCK_TOKEN";
  if (category.includes("rwa") || category.includes("tokenized")) return "RWA";
  return "TOKEN";
}

function uniqueWallets(rows: WalletSignalRecord[], classification: WalletSignalRecord["classification"]): number {
  return new Set(rows.filter((row) => row.classification === classification).map((row) => row.wallet)).size;
}

function counts(pools: PoolObservation[], key: "buyCount" | "sellCount"): number | null {
  if (pools.length === 0) return null;
  const values = pools.map((pool) => pool.metadata[key]);
  if (values.some((value) => typeof value !== "number" || !Number.isFinite(value))) return null;
  return values.reduce<number>((sum, value) => sum + (value as number), 0);
}

function addressMetadata(pools: PoolObservation[], key: string): string | null {
  for (const pool of pools) {
    const value = pool.metadata[key];
    if (typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value)) return value.toLowerCase();
  }
  return null;
}

function finiteNumber(value: string | null): number | null {
  if (value == null || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function ageHours(firstSeenAt: string | null, now: Date): number | null {
  if (!firstSeenAt) return null;
  const at = Date.parse(firstSeenAt);
  if (!Number.isFinite(at)) return null;
  const hours = (now.getTime() - at) / 3_600_000;
  return hours >= 0 ? hours : null;
}
