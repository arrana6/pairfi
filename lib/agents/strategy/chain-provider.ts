import { loadObservationCatalog, loadObservationDetails } from "@/lib/agents/observations/catalog";
import { agentDiscoveryHistoryMode, type DiscoveryMarketRead } from "@/lib/agents/observations/discovery-port";
import { isSameAsset, isSelfPair } from "@/lib/agents/asset-identity";
import { loadIntelligenceHistory } from "@/lib/intel/terminal/history";
import type { IntelligenceHistory } from "@/lib/intel/terminal/types";
import { createObservationApi, type PairFiMarketState, type TransferActivity } from "@/lib/agents/observations/service";
import type { AssetObservation, ObservationCatalog, PoolObservation, WalletSignalRecord } from "@/lib/agents/observations/types";
import { agentsPreviewHost } from "@/lib/agents/live/service";
import { matchesObservationQuery, type ChainObservation, type ObservationCoverage, type ObservationProvider, type ObservationQuery } from "@/lib/agents/strategy/observations";
import type { StrategyAssetType } from "@/lib/agents/strategy/types";
import { INTELLIGENCE_WINDOWS, type IntelligenceWindow } from "@/lib/intel/terminal/types";

type ObservationApi = ReturnType<typeof createObservationApi>;

/**
 * Strategy-facing adapter over the normalized observation API.
 * It does not read discovery tables or submit transactions.
 */
export function createRobinhoodObservationProvider(api?: ObservationApi, options?: { discoveryPort?: DiscoveryMarketRead }): ObservationProvider {
  return {
    id: "robinhood-observation-provider",
    async load(query) {
      const previewHost = agentsPreviewHost.getStore()?.trim() ?? "";
      let catalog: ObservationCatalog | null = null;
      const details = new Map<string, Promise<ObservationCatalog>>();
      const histories = new Map<string, Promise<IntelligenceHistory>>();
      const resolved = api ?? createObservationApi(async (input) => {
        if (!catalog) {
          catalog = await loadObservationCatalog({
            limit: input.limit ?? query.limit,
            previewHost: input.previewHost?.trim() || previewHost,
            chainId: input.chainId,
            ...(options?.discoveryPort ? { discoveryPort: options.discoveryPort } : {}),
          });
        }
        if (!input.token) return catalog;
        const chainId = input.chainId ?? catalog.discoveryChainId;
        const key = `${chainId}:${input.token.toLowerCase()}`;
        if (!details.has(key)) details.set(key, loadObservationDetails(catalog, chainId, input.token));
        return details.get(key)!;
      }, () => new Date(query.now), (pool, now, host) => {
        const key = `${pool.chainId}:${pool.venue}:${pool.poolId}`;
        if (!histories.has(key)) histories.set(key, loadIntelligenceHistory(pool, now, host || previewHost, { discovery: agentDiscoveryHistoryMode() }));
        return histories.get(key)!;
      });
      const assets = await resolved.listCandidateAssets({
        limit: query.limit,
        previewHost,
        ...(query.chainId != null ? { chainId: query.chainId } : {}),
        ...(query.asset ? { token: query.asset } : {}),
        ...(query.venueId ? { venue: query.venueId } : {}),
        ...(query.poolId ? { poolId: query.poolId } : {}),
      });
      const observations: ChainObservation[] = [];
      for (let offset = 0; offset < assets.length; offset += 4) {
        const batch = await Promise.all(assets.slice(offset, offset + 4).map(asset => toChainObservation(resolved, asset, query)));
        for (const observation of batch) {
          if (!observation) continue;
          if (!matchesObservationQuery(observation, query)) continue;
          observations.push(observation);
        }
      }
      const selected = observations.slice(0, query.limit);
      const coverage = catalog ? coverageFrom(catalog, await Promise.all(details.values())) : undefined;
      return { observations: selected, reason: emptyReason(selected.length, coverage), coverage };
    },
  };
}

function emptyReason(count: number, coverage: ObservationCoverage | undefined): string | null {
  if (count > 0) return null;
  if (coverage && !coverage.dataAvailable) return "No observation data was available.";
  if (coverage?.dataAvailable) return "Scanned observations did not match this strategy.";
  return "No Robinhood Chain candidates were observed for this strategy.";
}

function coverageFrom(catalog: ObservationCatalog, tokenCatalogs: ObservationCatalog[] = []): ObservationCoverage {
  const dataAvailable = catalog.availability.native === "available" || catalog.availability.discovery === "available";
  const assets = new Set(catalog.assets.map((asset) => `${asset.chainId}:${asset.token.toLowerCase()}`));
  const catalogs = [catalog, ...tokenCatalogs];
  const transfersAvailable = catalogs.some((item) => item.availability.transfers === "available");
  const sources = (["discovery", "native", "transfers", "snapshots"] as const).filter((source) => catalogs.some((item) => item.availability[source] === "available"));
  return {
    assets: dataAvailable ? assets.size : null,
    pools: dataAvailable ? catalog.pools.length : null,
    wallets: transfersAvailable ? new Set(catalogs.flatMap((item) => item.walletObservations.map((row) => `${row.chainId}:${row.wallet}`))).size : null,
    transfers: transfersAvailable ? new Set(catalogs.flatMap((item) => item.transfers.map((row) => `${row.chainId}:${row.txHash}:${row.logIndex}`))).size : null,
    sources: [...sources],
    dataAvailable,
  };
}

async function toChainObservation(api: ObservationApi, asset: AssetObservation, query: ObservationQuery): Promise<ChainObservation | null> {
  const now = new Date(query.now);
  const [detail, pools, wallets, holders, transfers, market, intelligence] = await Promise.all([
    api.getAssetObservation(asset.token, { chainId: asset.chainId }),
    api.getPoolObservations({
      chainId: asset.chainId,
      token: asset.token,
      ...(query.poolId ? { poolId: query.poolId } : {}),
      ...(query.venueId ? { venue: query.venueId } : {}),
    }),
    api.getWalletObservations(asset.token, { chainId: asset.chainId }),
    api.getHolderTrend(asset.token, { chainId: asset.chainId }),
    api.getTransferActivity(asset.token, { chainId: asset.chainId }),
    api.getPairFiMarketState(asset.token),
    api.getMarketIntelligence(asset.token, {
      chainId: asset.chainId,
      asOf: query.now,
      marketLimit: 1,
      ...(query.poolId ? { poolId: query.poolId } : {}),
      ...(query.venueId ? { venue: query.venueId } : {}),
    }),
  ]);
  const current = detail ?? asset;
  const isCurrent = (address: string, chainId: number) => isSameAsset(
    { chainId: current.chainId, address: current.token }, { chainId, address },
  );
  const related = pools.filter((pool) => isCurrent(pool.baseToken, pool.chainId) || isCurrent(pool.quoteToken, pool.chainId));
  const validPools = related.filter((pool) => !isSelfPair({ baseToken: pool.baseToken, quoteAsset: pool.quoteToken }, pool.chainId));
  // Both pool sides enter the asset catalog. A quote-side asset must use the
  // opposite token, never the pool's quote (which would be the asset itself).
  const scopedPool = query.poolId
    ? validPools.find((pool) => pool.poolId.toLowerCase() === query.poolId!.toLowerCase() && (!query.venueId || pool.venue === query.venueId))
    : null;
  const quote = scopedPool ?? validPools.find((pool) => isCurrent(pool.baseToken, pool.chainId)) ?? validPools[0] ?? null;
  if (related.length > 0 && !quote) return null;
  const baseSide = quote && isCurrent(quote.baseToken, quote.chainId);
  const walletKnown = transfers.completeness === "complete";
  const measuredWindow = intelligenceWindow(query.window);
  const windowedWallets = query.window === "1h" || query.window === "6h"
    ? wallets.filter((row) => row.window === (query.window === "1h" ? "agents:1h" : "agents:6h"))
    : wallets;
  const primary = intelligence.markets.find(row => row.market.assetSide === "base");
  const volumeGrowth = primary?.windows[measuredWindow].vsPrevious.volumeUsd.percent;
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
    volumeUsd: volumeGrowth?.availability === "available" ? finiteNumber(primary!.windows[measuredWindow].current.metrics.volumeUsd.value) : finiteNumber(current.volumeUsd),
    volumeGrowthPct: volumeGrowth?.availability === "available" ? finiteNumber(volumeGrowth.value) : null,
    holderCount: holders.holderCount,
    holderGrowthPct: holders.growthPercent,
    transferCount: transfers.transferCount,
    transferVelocity: null,
    buyCount: counts(related, "buyCount", current.token),
    sellCount: counts(related, "sellCount", current.token),
    whaleAccumulationWallets: walletKnown || uniqueWallets(windowedWallets, "ACCUMULATING") > 0 ? uniqueWallets(windowedWallets, "ACCUMULATING") : null,
    whaleDistributionWallets: walletKnown || uniqueWallets(windowedWallets, "DISTRIBUTING") > 0 ? uniqueWallets(windowedWallets, "DISTRIBUTING") : null,
    walletConvergence: windowedWallets.find((r) => r.classification === "WALLET_CONVERGENCE")?.evidence?.walletCount as number | undefined ?? (walletKnown ? 0 : null),
    walletActivitySpike: walletKnown ? windowedWallets.some((row) => row.classification === "HIGH_ACTIVITY") : null,
    listedOnPairFi: market.listed,
    quoteAsset: quote ? (baseSide ? quote.quoteToken : quote.baseToken) : null,
    quoteSymbol: quote ? (baseSide ? quote.quoteSymbol : quote.baseSymbol) : null,
    creator: addressMetadata(related, "creator"),
    poolAddress: quote?.poolAddress ?? null,
    venueId: quote?.venue ?? null,
    poolId: quote?.poolId ?? null,
    window: measuredWindow,
    evidence: {
      ...evidenceFor(current, transfers, market),
      intelligence,
      appliedScope: {
        chainId: query.chainId ?? current.chainId,
        venueId: query.venueId ?? quote?.venue ?? null,
        poolId: query.poolId ?? quote?.poolId ?? null,
        asset: query.asset ?? current.token,
        window: measuredWindow,
      },
      walletConvergence: windowedWallets.filter((r) => r.classification === "WALLET_CONVERGENCE" || r.classification === "MULTIPLE_NEW_POSITIONS").map((r) => r.evidence ?? {}),
      walletFlows: windowedWallets.map((r) => ({ wallet: r.wallet, classification: r.classification, window: r.window, ...r.evidence })),
    },
  };
}

function intelligenceWindow(value: string | null | undefined): IntelligenceWindow {
  if (value && value in INTELLIGENCE_WINDOWS) return value as IntelligenceWindow;
  return "24h";
}

function evidenceFor(asset: AssetObservation, transfers: TransferActivity, market: PairFiMarketState): Record<string, unknown> {
  return {
    holderCoverage: "partial",
    walletCoverage: transfers.completeness,
    transferWindow: transfers.coverage ?? null,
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

function counts(pools: PoolObservation[], key: "buyCount" | "sellCount", token: string): number | null {
  if (pools.length === 0) return null;
  const values = pools.map((pool) => pool.metadata[pool.baseToken === token ? key : key === "buyCount" ? "sellCount" : "buyCount"]);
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
