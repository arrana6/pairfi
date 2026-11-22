import { normalizeDiscoveryAddress } from "@/lib/discovery/identity";
import { MAX_CANDLES_LOADED, MAX_HOLDERS_LOADED, MAX_LIQUIDITY_SNAPSHOTS_PER_MARKET, MAX_SWAPS_LOADED } from "./constants";
import { absentCoverage } from "./phase2/model";
import type { DyorBundle } from "./types";

export async function loadDyorBundle(input: {
  chainId: number;
  tokenAddress: string;
  now?: Date;
  marketKey?: string | null;
}): Promise<DyorBundle> {
  const addr = normalizeDiscoveryAddress(input.tokenAddress);
  if (!addr) {
    throw new Error("Invalid token address");
  }
  const now = input.now ?? new Date();
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  // Hosted Preview never opens either database. Local Discovery rows use the
  // discovery client; PairFi token, metadata, and holders stay on the native client.
  if (process.env.VERCEL === "1") {
    throw new Error("Hosted Preview cannot open DISCOVERY_DATABASE_URL. Discovery data stays on the discovery API.");
  }
  const { prisma: discovery } = await import("@/lib/discovery/db");
  const { prisma: native } = await import("@/lib/db");
  const assetId = `${input.chainId}:${addr}`;

  const [assetRow, pairFiToken] = await Promise.all([
    discovery.discoveredAsset.findUnique({ where: { id: assetId } }),
    native.token.findUnique({
      where: { address: addr },
      include: { metadata: true, holders: { orderBy: { balance: "desc" }, take: MAX_HOLDERS_LOADED } },
    }).catch(() => null),
  ]);

  const marketRows = await discovery.discoveredMarket.findMany({
    where: input.marketKey
      ? { chainId: input.chainId, marketKey: input.marketKey }
      : { chainId: input.chainId, OR: [{ baseAssetId: assetId }, { quoteAssetId: assetId }] },
    include: { venue: true, quoteAsset: true, baseAsset: true },
    orderBy: { createdAt: "desc" },
  });

  const markets = marketRows.map((m) => ({
    id: m.id,
    chainId: m.chainId,
    marketKey: m.marketKey,
    venueId: m.venueId,
    venueName: m.venue.name,
    classification: m.classification,
    poolId: m.poolId,
    poolAddress: m.poolAddress,
    baseAssetId: m.baseAssetId,
    quoteAssetId: m.quoteAssetId,
    quoteAddress: m.quoteAsset.normalizedAddress,
    quoteSymbol: m.quoteAsset.symbol,
    quoteDecimals: m.quoteAsset.decimals,
    createdBlock: m.createdBlock.toString(),
    createdAt: m.createdAt.toISOString(),
    status: m.status,
    liquidity: m.liquidity,
    priceQuote: m.priceQuote?.toFixed() ?? null,
    priceUsd: m.priceUsd?.toFixed() ?? null,
    liquidityUsd: m.liquidityUsd?.toFixed() ?? null,
    tradeCount: m.tradeCount,
    lastSwapAt: m.lastSwapAt?.toISOString() ?? null,
    createdTxHash: m.createdTxHash,
  }));

  const marketIds = markets.map((m) => m.id);
  const marketKeyById = new Map(markets.map((m) => [m.id, m.marketKey]));

  const [swapRows, candleRows, snapshotRows] = marketIds.length
    ? await Promise.all([
        discovery.discoveredSwap.findMany({
          where: { marketId: { in: marketIds }, timestamp: { gte: since } },
          orderBy: { timestamp: "desc" },
          take: MAX_SWAPS_LOADED,
        }),
        discovery.discoveredCandle.findMany({
          where: { marketId: { in: marketIds }, interval: "1h", openTime: { gte: since } },
          orderBy: { openTime: "desc" },
          take: MAX_CANDLES_LOADED,
        }),
        discovery.liquiditySnapshot.findMany({
          where: { marketId: { in: marketIds }, timestamp: { gte: since } },
          orderBy: { timestamp: "desc" },
          take: MAX_LIQUIDITY_SNAPSHOTS_PER_MARKET * Math.max(1, marketIds.length),
        }),
      ])
    : [[], [], []];

  return {
    chainId: input.chainId,
    tokenAddress: addr,
    now,
    asset: assetRow
      ? {
          id: assetRow.id,
          chainId: assetRow.chainId,
          address: assetRow.address,
          normalizedAddress: assetRow.normalizedAddress,
          name: assetRow.name,
          symbol: assetRow.symbol,
          decimals: assetRow.decimals,
          totalSupply: assetRow.totalSupply?.toFixed() ?? null,
          firstSeenBlock: assetRow.firstSeenBlock.toString(),
          firstSeenAt: assetRow.firstSeenAt.toISOString(),
          source: assetRow.source,
          metadataStatus: assetRow.metadataStatus,
        }
      : null,
    pairFiToken: pairFiToken
      ? {
          address: pairFiToken.address,
          name: pairFiToken.name,
          symbol: pairFiToken.symbol,
          totalSupply: pairFiToken.totalSupply.toFixed(),
          creator: pairFiToken.creator,
          createdAt: pairFiToken.createdAt.toISOString(),
          txHash: pairFiToken.txHash,
          blockNumber: pairFiToken.blockNumber.toString(),
        }
      : null,
    pairFiMetadata: pairFiToken?.metadata
      ? {
          website: pairFiToken.metadata.website,
          x: pairFiToken.metadata.x,
          github: pairFiToken.metadata.github,
          description: pairFiToken.metadata.description,
        }
      : null,
    pairFiHolders: pairFiToken?.holders
      ? pairFiToken.holders.map((h) => ({ wallet: h.wallet, balance: h.balance.toFixed() }))
      : null,
    markets,
    swaps: swapRows.map((s) => ({
      id: s.id,
      marketId: s.marketId,
      marketKey: marketKeyById.get(s.marketId) ?? s.marketId,
      txHash: s.txHash,
      logIndex: s.logIndex,
      blockNumber: s.blockNumber.toString(),
      timestamp: s.timestamp.toISOString(),
      trader: s.trader,
      sender: s.sender,
      baseAmount: s.baseAmount.toFixed(),
      quoteAmount: s.quoteAmount.toFixed(),
      priceQuote: s.priceQuote.toFixed(),
      priceUsd: s.priceUsd?.toFixed() ?? null,
      side: s.side === "BUY" || s.side === "SELL" ? s.side : "UNKNOWN",
    })),
    candles: candleRows.map((c) => ({
      marketId: c.marketId,
      interval: c.interval,
      openTime: c.openTime.toISOString(),
      close: c.close.toFixed(),
      closeUsd: c.closeUsd?.toFixed() ?? null,
      volumeQuote: c.volumeQuote.toFixed(),
      volumeUsd: c.volumeUsd?.toFixed() ?? null,
      txCount: c.txCount,
    })),
    liquiditySnapshots: snapshotRows.map((s) => ({
      marketId: s.marketId,
      marketKey: marketKeyById.get(s.marketId) ?? s.marketId,
      blockNumber: s.blockNumber.toString(),
      timestamp: s.timestamp.toISOString(),
      liquidity: s.liquidity,
      reserveQuote: s.reserveQuote?.toFixed() ?? null,
      liquidityUsd: s.liquidityUsd?.toFixed() ?? null,
      source: s.source,
    })),
    ...(await loadPhase2(input.chainId, addr, now, markets.map((market) => market.poolAddress).filter((value): value is string => Boolean(value)))),
  };
}

async function loadPhase2(chainId: number, tokenAddress: string, now: Date, knownPoolAddresses: string[]) {
  try {
    const { isMissingPhase2Table, loadStoredTransferContext } = await import("./transfers/persist");
    try {
      const stored = await loadStoredTransferContext({ chainId, tokenAddress, now });
      return { ...stored, knownPoolAddresses };
    } catch (err) {
      if (!isMissingPhase2Table(err)) throw err;
    }
  } catch (err) {
    const { isMissingPhase2Table } = await import("./transfers/persist");
    if (!isMissingPhase2Table(err)) throw err;
  }
  return {
    transfers: [],
    transferCoverage: absentCoverage(),
    storedBalances: null,
    holderSnapshots: [],
    knownPoolAddresses,
  };
}
