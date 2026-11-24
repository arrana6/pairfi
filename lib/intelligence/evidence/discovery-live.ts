import type { ChartObservation, IntelligenceSource, LiquidityObservation, MarketKey, ProofProgress, SwapProofTarget, WalletObservation } from "./types";
import type { DiscoveryEvidenceExtract } from "./discovery-map";
import { bundleFromDiscovery } from "./discovery-map";
import { marketKey, checkpointId } from "@/lib/discovery/identity";
import { discoveryStoragePolicy } from "@/lib/discovery/storage-policy";
import { DISCOVERY_CONFIRMATIONS } from "@/lib/discovery/constants";
import { robinhoodMainnetRpcUrl } from "@/lib/discovery/venues";
import { fetchBlockHashes, sampleSafeHead } from "./safe-head";
import { verifySwapProofs } from "./proof-batch";
import { discoveryRead } from "./discovery-read";

const SWAP_PAGE = 2_000;

interface MarketRow {
  id: string;
  chainId: number;
  venueId: string;
  poolId: string;
  metricsSince: Date | null;
  quoteAddress: string;
  quoteDecimals: number | null;
  baseDecimals: number | null;
}

interface IndexerRow {
  lastBlock: string;
  updatedAt: Date;
}

interface CursorRow {
  since: Date | null;
  through: Date;
}

interface SwapRow {
  txHash: string;
  logIndex: number;
  blockNumber: string;
  timestamp: Date;
  quoteAmount: string;
}

interface BucketRow {
  openTime: Date;
  quoteAmount: string;
}

interface CandleRow {
  openTime: Date;
  open: string;
  high: string;
  low: string;
  close: string;
  txCount: number;
}

interface SnapshotRow {
  blockNumber: string;
  timestamp: Date;
  source: string;
  liquidity: string | null;
  reserveBase: string | null;
  reserveQuote: string | null;
}

/**
 * Read-only Discovery lookup. Selects existing Discovery rows and samples a public RPC head.
 * It does not ingest, update checkpoints, or start an indexer.
 */
export async function readLiveDiscoveryExtract(
  market: MarketKey,
  nowMs: number,
  windowMs: number,
  prior: ProofProgress | null = null,
): Promise<DiscoveryEvidenceExtract> {
  const key = marketKey(market.chainId, market.venueId, market.poolId);
  const id = checkpointId(market.chainId, market.venueId);
  const markets = await discoveryRead<MarketRow>(
    `SELECT m.id, m."chainId", m."venueId", m."poolId", m."metricsSince",
            q."normalizedAddress" AS "quoteAddress", q.decimals AS "quoteDecimals", b.decimals AS "baseDecimals"
     FROM "DiscoveredMarket" m
     JOIN "DiscoveredAsset" q ON q.id = m."quoteAssetId"
     JOIN "DiscoveredAsset" b ON b.id = m."baseAssetId"
     WHERE m."marketKey" = $1`,
    [key],
  );
  const row = markets[0] ?? null;
  if (row && (row.chainId !== market.chainId || row.venueId !== market.venueId || row.poolId.toLowerCase() !== market.poolId.toLowerCase())) {
    throw new Error("Discovery row does not match the requested market");
  }
  const indexerRows = await discoveryRead<IndexerRow>(
    `SELECT "lastBlock"::text AS "lastBlock", "updatedAt" FROM "DiscoveryIndexerState" WHERE id = $1`,
    [id],
  );
  const cursorRows = await discoveryRead<CursorRow>(
    `SELECT since, through FROM "DiscoveryMetricCursor" WHERE id = $1`,
    [id],
  );
  const start = new Date(nowMs - windowMs * 2);
  const end = new Date(nowMs);
  const countRows = row
    ? await discoveryRead<{ count: string }>(
        `SELECT count(*)::text AS count FROM "DiscoveredSwap" WHERE "marketId" = $1 AND timestamp >= $2 AND timestamp < $3`,
        [row.id, start, end],
      )
    : [{ count: "0" }];
  const swapCount = Number(countRows[0]?.count ?? 0);
  const swaps = row
    ? await discoveryRead<SwapRow>(
        `SELECT "txHash", "logIndex", "blockNumber"::text AS "blockNumber", timestamp, "quoteAmount"::text AS "quoteAmount"
         FROM "DiscoveredSwap"
         WHERE "marketId" = $1 AND timestamp >= $2 AND timestamp < $3
         ORDER BY timestamp ASC, "logIndex" ASC
         LIMIT $4`,
        [row.id, start, end, SWAP_PAGE],
      )
    : [];
  const rpcUrl = robinhoodMainnetRpcUrl();
  const head = await sampleSafeHead({ rpcUrl, confirmations: DISCOVERY_CONFIRMATIONS, nowMs });
  const targets: SwapProofTarget[] = [];
  for (const swap of swaps) {
    const blockNumber = Number(swap.blockNumber);
    if (!Number.isSafeInteger(blockNumber)) continue;
    targets.push({ txHash: swap.txHash, logIndex: swap.logIndex, blockNumber });
  }
  const proofProgress = await verifySwapProofs({ targets, rpcUrl, prior });
  const buckets = row
    ? await discoveryRead<BucketRow>(
        `SELECT "openTime", "quoteAmount"::text AS "quoteAmount" FROM "DiscoveryMetricBucket"
         WHERE "marketId" = $1 AND "openTime" >= $2 AND "openTime" < $3
         ORDER BY "openTime" ASC LIMIT 10000`,
        [row.id, start, end],
      )
    : [];
  const candles = row
    ? await discoveryRead<CandleRow>(
        `SELECT "openTime", open::text AS open, high::text AS high, low::text AS low, close::text AS close, "txCount"
         FROM "DiscoveredCandle"
         WHERE "marketId" = $1 AND interval = '5m' AND "openTime" >= $2 AND "openTime" < $3
         ORDER BY "openTime" ASC LIMIT 10000`,
        [row.id, new Date(nowMs - windowMs), end],
      )
    : [];
  const snapshots = row
    ? await discoveryRead<SnapshotRow>(
        `SELECT "blockNumber"::text AS "blockNumber", timestamp, source, liquidity,
                "reserveBase"::text AS "reserveBase", "reserveQuote"::text AS "reserveQuote"
         FROM "LiquiditySnapshot" WHERE "marketId" = $1 ORDER BY "blockNumber" DESC LIMIT 2`,
        [row.id],
      )
    : [];
  const snapshotBlocks = snapshots.map((snapshot) => Number(snapshot.blockNumber)).filter((block) => Number.isSafeInteger(block));
  const snapshotHashes = snapshotBlocks.length > 0 ? await fetchBlockHashes(rpcUrl, snapshotBlocks) : {};
  const chart: ChartObservation | null = row && candles.length > 0
    ? {
        market,
        interval: "5m",
        windowStartMs: nowMs - windowMs,
        windowEndMs: nowMs,
        coverage: "unknown",
        priceMeaning: "quote-per-base",
        bars: candles.map((candle) => ({
          interval: "5m" as const,
          openTimeMs: candle.openTime.getTime(),
          open: candle.open,
          high: candle.high,
          low: candle.low,
          close: candle.close,
          txCount: candle.txCount,
        })),
      }
    : null;
  const liquidity: LiquidityObservation[] = [];
  for (const snapshot of snapshots) {
    const blockNumber = Number(snapshot.blockNumber);
    const blockHash = snapshotHashes[String(blockNumber)];
    if (!blockHash) continue;
    if (snapshot.source === "v2-sync" && market.venueId === "uniswap-v2") {
      liquidity.push({
        venueId: "uniswap-v2",
        blockNumber,
        blockHash,
        timestampMs: snapshot.timestamp.getTime(),
        source: "v2-sync",
        reserveBaseRaw: snapshot.reserveBase,
        reserveQuoteRaw: snapshot.reserveQuote,
        baseDecimals: row?.baseDecimals ?? null,
        quoteDecimals: row?.quoteDecimals ?? null,
      });
    } else if (snapshot.source === "v4-modify-liquidity") {
      liquidity.push({ venueId: "uniswap-v4", blockNumber, blockHash, timestampMs: snapshot.timestamp.getTime(), source: "v4-liquidity-delta", liquidityDelta: snapshot.liquidity });
    } else if (market.venueId === "uniswap-v4" && snapshot.liquidity) {
      liquidity.push({ venueId: "uniswap-v4", blockNumber, blockHash, timestampMs: snapshot.timestamp.getTime(), source: "v4-liquidity-units", liquidityUnits: snapshot.liquidity });
    }
  }
  const flows = proofProgress.proofs.flatMap((proof) => {
    if (!proof.from) return [];
    const swap = swaps.find((item) => item.txHash.toLowerCase() === proof.txHash.toLowerCase() && item.logIndex === proof.logIndex);
    if (!swap) return [];
    return [{
      txHash: proof.txHash,
      logIndex: proof.logIndex,
      blockNumber: proof.blockNumber,
      blockHash: proof.blockHash,
      trader: proof.from,
      sender: null,
      attribution: "tx-from" as const,
      quoteAmountRaw: swap.quoteAmount,
    }];
  });
  const wallets: WalletObservation | null = flows.length > 0 ? { market, infrastructure: [], flows } : null;
  const policy = discoveryStoragePolicy();
  const indexer = indexerRows[0] ?? null;
  const cursor = cursorRows[0] ?? null;
  return {
    market: row
      ? {
          chainId: row.chainId,
          venueId: row.venueId,
          poolId: row.poolId,
          quoteNormalizedAddress: row.quoteAddress,
          quoteDecimals: row.quoteDecimals,
        }
      : null,
    indexer: indexer
      ? { chainId: market.chainId, venueId: market.venueId, lastBlock: indexer.lastBlock, updatedAtMs: indexer.updatedAt.getTime() }
      : null,
    safeHead: { blockNumber: head.safeHeadBlock, blockHash: head.blockHash, observedAtMs: head.observedAtMs, source: "rpc" },
    rawRetentionMs: policy.rawHours * 3_600_000,
    metricRetentionMs: policy.metricHours * 3_600_000,
    metricCursor: cursor ? { sinceMs: cursor.since ? cursor.since.getTime() : null, throughMs: cursor.through.getTime() } : null,
    metricsSinceMs: row?.metricsSince ? row.metricsSince.getTime() : null,
    canonicalProofs: proofProgress.proofs,
    unverifiedSwapCount: proofProgress.remaining + proofProgress.invalidated,
    truncated: swapCount > swaps.length,
    reorganized: proofProgress.invalidated > 0,
    proofProgress,
    swaps: swaps.map((swap) => ({
      txHash: swap.txHash,
      logIndex: swap.logIndex,
      blockNumber: swap.blockNumber,
      timestampMs: swap.timestamp.getTime(),
      quoteAmount: swap.quoteAmount,
    })),
    chart,
    liquidity: liquidity.length > 0 ? liquidity : null,
    wallets,
    tokenRisk: null,
    metricBuckets: buckets.map((bucket) => ({ openTimeMs: bucket.openTime.getTime(), quoteAmountRaw: bucket.quoteAmount })),
    recordedHistoryGaps: await recordedGaps(row?.id ?? null),
    latestCandleOpenMs: await latestCandleOpen(row?.id ?? null),
  };
}

async function latestCandleOpen(marketId: string | null): Promise<number | null> {
  if (!marketId) return null;
  const rows = await discoveryRead<{ openTime: Date | null }>(
    `SELECT max("openTime") AS "openTime" FROM "DiscoveredCandle" WHERE "marketId" = $1 AND interval = '5m'`,
    [marketId],
  );
  return rows[0]?.openTime ? rows[0].openTime.getTime() : null;
}

async function recordedGaps(marketId: string | null): Promise<number | null> {
  if (!marketId) return null;
  try {
    const rows = await discoveryRead<{ count: string }>(
      `SELECT count(*)::text AS count FROM "DiscoveryHistoryGap" WHERE "marketId" = $1`,
      [marketId],
    );
    const count = Number(rows[0]?.count ?? "NaN");
    return Number.isSafeInteger(count) ? count : null;
  } catch {
    return null;
  }
}

export function liveDiscoverySource(): IntelligenceSource {
  return {
    async getBundle(market, nowMs, windowMs, proofProgress) {
      return bundleFromDiscovery(await readLiveDiscoveryExtract(market, nowMs, windowMs, proofProgress ?? null), nowMs, windowMs);
    },
  };
}
