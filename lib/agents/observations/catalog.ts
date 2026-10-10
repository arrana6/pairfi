import { agentsPreviewHost } from "@/lib/agents/live/service";
import type { NativeMarketFact } from "@/lib/agents/live/native-catalog";
import { assetsFromPools, poolFromDiscoveryMarket, poolsFromNativeMarkets } from "@/lib/agents/observations/normalize";
import { emptyObservationCatalog } from "@/lib/agents/observations/service";
import { OBSERVATION_SOURCE, WALLET_SIGNALS, type ObservationCatalog, type ObservationLoadInput, type WalletSignal } from "@/lib/agents/observations/types";
import { ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID } from "@/lib/chain/config";
import type { DiscoveryMarketView } from "@/lib/discovery/view";
import type { TokenTransferFact } from "@/lib/intel/types";

const TRANSFER_LIMIT = 1_000;

/**
 * Builds one catalog from PairFi native, Robinhood discovery, and the transfer index.
 * A missing source stays unavailable. This function does not send transactions.
 */
export async function loadObservationCatalog(input: ObservationLoadInput = {}): Promise<ObservationCatalog> {
  const now = new Date();
  const discoveryChainId = input.chainId ?? ROBINHOOD_CHAIN_ID;
  const catalog = emptyObservationCatalog(now, discoveryChainId, ROBINHOOD_TESTNET_CHAIN_ID);
  const [discovery, native] = await Promise.all([
    input.venue === "pairfi-native" ? Promise.resolve({ available: false, markets: [] }) : loadDiscovery(discoveryChainId, input.token, input.limit, input.poolId, input.venue),
    input.venue && input.venue !== "pairfi-native" ? Promise.resolve({ available: false, chainId: null, markets: [] }) : loadNative(input.previewHost?.trim() || agentsPreviewHost.getStore()?.trim() || "", input.poolId),
  ]);
  catalog.availability.discovery = discovery.available ? "available" : "unavailable";
  catalog.availability.native = native.available ? "available" : "unavailable";
  catalog.pools = [
    ...discovery.markets.map(poolFromDiscoveryMarket),
    ...(native.chainId == null ? [] : poolsFromNativeMarkets(native.markets, native.chainId)),
  ];
  catalog.assets = assetsFromPools(catalog.pools);
  if (input.token) {
    const transfers = await loadTransfers(discoveryChainId, input.token);
    catalog.availability.transfers = transfers.available ? "available" : "unavailable";
    catalog.transfers = transfers.transfers;
    catalog.balances = transfers.balances;
    catalog.walletObservations = transfers.walletObservations;
    catalog.holderSnapshots = transfers.holderSnapshots;
  }
  const snapshots = await loadStoredSnapshots(discoveryChainId, input.token);
  catalog.availability.snapshots = snapshots.available ? "available" : "unavailable";
  if (snapshots.pools.length && catalog.pools.length === 0) catalog.pools = snapshots.pools;
  return catalog;
}

/** Enrich a candidate catalog once per token without repeating discovery/native catalog requests. */
export async function loadObservationDetails(catalog: ObservationCatalog, chainId: number, token: string): Promise<ObservationCatalog> {
  const facts = await loadTransfers(chainId, token);
  return { ...catalog, transfers: facts.transfers, balances: facts.balances, walletObservations: facts.walletObservations, holderSnapshots: facts.holderSnapshots,
    availability: { ...catalog.availability, transfers: facts.available ? "available" : "unavailable" } };
}

async function loadDiscovery(chainId: number, token: string | undefined, limit: number | undefined, poolId?: string, venue?: string): Promise<{ available: boolean; markets: DiscoveryMarketView[] }> {
  try {
    const { listDiscoveryMarkets, getDiscoveryMarket } = await import("@/lib/discovery/queries");
    if (poolId && venue) {
      const detail = await getDiscoveryMarket(chainId, venue, poolId);
      return { available: true, markets: detail ? [detail.market] : [] };
    }
    const take = limit ?? 50;
    if (!token) {
      const page = await listDiscoveryMarkets({ chainId, limit: take });
      return { available: true, markets: page.markets };
    }
    const [base, quote] = await Promise.all([
      listDiscoveryMarkets({ chainId, base: token, limit: take }),
      listDiscoveryMarkets({ chainId, quote: token, limit: take }),
    ]);
    const seen = new Set<string>();
    const markets = [...base.markets, ...quote.markets].filter((market) => {
      if (seen.has(market.marketKey)) return false;
      seen.add(market.marketKey);
      return true;
    });
    return { available: true, markets };
  } catch {
    return { available: false, markets: [] };
  }
}

async function loadNative(previewHost: string, pairId?: string): Promise<{ available: boolean; chainId: number | null; markets: NativeMarketFact[] }> {
  try {
    const { loadNativeCatalog, loadNativeMarket } = await import("@/lib/agents/live/native-catalog");
    if (pairId) {
      const market = await loadNativeMarket(pairId, previewHost);
      return { available: market != null, chainId: market ? ROBINHOOD_TESTNET_CHAIN_ID : null, markets: market ? [market] : [] };
    }
    const native = await loadNativeCatalog(previewHost);
    return { available: native.available, chainId: native.available ? ROBINHOOD_TESTNET_CHAIN_ID : null, markets: native.pairs };
  } catch {
    return { available: false, chainId: null, markets: [] };
  }
}

async function loadTransfers(chainId: number, token: string): Promise<{
  available: boolean;
  transfers: TokenTransferFact[];
  balances: ObservationCatalog["balances"];
  walletObservations: ObservationCatalog["walletObservations"];
  holderSnapshots: ObservationCatalog["holderSnapshots"];
}> {
  const empty = { available: false, transfers: [], balances: [], walletObservations: [], holderSnapshots: [] };
  if (process.env.PAIRFI_NATIVE_API_URL) return empty;
  try {
    const { prisma } = await import("@/lib/db");
    const tokenAddress = token.toLowerCase();
    const [rows, balances, observations, snapshots] = await Promise.all([
      prisma.tokenTransfer.findMany({
        where: { chainId, tokenAddress },
        orderBy: [{ timestamp: "desc" }],
        take: TRANSFER_LIMIT,
      }),
      prisma.walletTokenBalance.findMany({ where: { chainId, tokenAddress }, take: 200 }),
      prisma.walletObservation.findMany({
        where: { chainId, tokenAddress, window: "agents:24h", classification: { in: [...WALLET_SIGNALS] } },
        orderBy: { observedAt: "desc" },
        take: 200,
      }),
      prisma.holderSnapshot.findMany({ where: { chainId, tokenAddress }, orderBy: { capturedAt: "desc" }, take: 48 }),
    ]);
    return {
      available: true,
      transfers: rows.map((row) => ({
        chainId: row.chainId,
        tokenAddress: row.tokenAddress,
        from: row.fromAddress,
        to: row.toAddress,
        amount: row.amount.toFixed(0),
        txHash: row.txHash,
        logIndex: row.logIndex,
        blockNumber: row.blockNumber.toString(),
        timestamp: row.timestamp.toISOString(),
      })),
      balances: balances.map((row) => ({
        chainId: row.chainId,
        tokenAddress: row.tokenAddress,
        wallet: row.wallet,
        received: row.received.toFixed(0),
        sent: row.sent.toFixed(0),
        balance: row.balance.toFixed(0),
        inboundCount: row.inboundCount,
        outboundCount: row.outboundCount,
        firstObservedAt: row.firstObservedAt.toISOString(),
        latestObservedAt: row.latestObservedAt.toISOString(),
        latestTxHash: row.latestTxHash ?? "",
        latestBlock: row.latestBlock?.toString() ?? "0",
        latestLogIndex: row.latestLogIndex ?? 0,
        balanceDerivable: row.balanceDerivable,
      })),
      walletObservations: observations.flatMap((row) => {
        if (!isWalletSignal(row.classification)) return [];
        return [{
          chainId: row.chainId,
          tokenAddress: row.tokenAddress,
          wallet: row.wallet,
          classification: row.classification,
          window: "agents:24h" as const,
          observedAt: row.observedAt.toISOString(),
          netFlow: row.netFlow.toFixed(0),
          txHash: row.txHash,
          blockNumber: row.blockNumber.toString(),
          logIndex: row.logIndex,
        }];
      }),
      holderSnapshots: snapshots.map((row) => ({
        source: row.source,
        chainId: row.chainId,
        tokenAddress: row.tokenAddress,
        capturedAt: row.capturedAt.toISOString(),
        holderCount: row.holderCount,
        top10Concentration: row.top10Concentration?.toFixed() ?? null,
        top20Concentration: row.top20Concentration?.toFixed() ?? null,
        completeness: row.completeness === "complete" ? "complete" as const : "partial" as const,
      })),
    };
  } catch {
    return empty;
  }
}

async function loadStoredSnapshots(chainId: number, token: string | undefined): Promise<{ available: boolean; pools: ObservationCatalog["pools"] }> {
  if (!process.env.AGENTS_DATABASE_URL) return { available: false, pools: [] };
  try {
    const { agentsDatabase } = await import("@/lib/agents/db");
    const db = agentsDatabase();
    if (!("poolObservation" in db)) return { available: false, pools: [] };
    const rows = await db.poolObservation.findMany({
      where: { chainId, ...(token ? { OR: [{ baseToken: token.toLowerCase() }, { quoteToken: token.toLowerCase() }] } : {}) },
      orderBy: { observedAt: "desc" },
      take: 50,
    });
    return {
      available: true,
      pools: rows.filter((row, index) => rows.findIndex(other => other.chainId === row.chainId && other.venue === row.venue && other.poolId === row.poolId) === index).map((row) => ({
        observedAt: row.observedAt.toISOString(),
        chainId: row.chainId,
        poolId: row.poolId,
        poolAddress: row.poolAddress,
        sourceType: isSource(row.sourceType) ? row.sourceType : OBSERVATION_SOURCE.EXTERNAL_PROVIDER,
        venue: row.venue,
        baseToken: row.baseToken,
        quoteToken: row.quoteToken,
        baseSymbol: null,
        quoteSymbol: null,
        price: row.price?.toFixed() ?? null,
        priceUsd: row.priceUsd?.toFixed() ?? null,
        volumeUsd: row.volumeUsd?.toFixed() ?? null,
        liquidityUsd: row.liquidityUsd?.toFixed() ?? null,
        trades: row.trades,
        poolCreatedAt: row.poolCreatedAt?.toISOString() ?? null,
        lastActivityAt: row.lastActivityAt?.toISOString() ?? null,
        metadata: { metricsCoverage: "incomplete" },
      })),
    };
  } catch {
    return { available: false, pools: [] };
  }
}

function isWalletSignal(value: string): value is WalletSignal {
  return (WALLET_SIGNALS as readonly string[]).includes(value);
}

function isSource(value: string): value is ObservationCatalog["pools"][number]["sourceType"] {
  return (Object.values(OBSERVATION_SOURCE) as string[]).includes(value);
}
