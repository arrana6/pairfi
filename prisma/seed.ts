/**
 * Additive, idempotent PairFi preview seed.
 *
 * PREVIEW DEMO ONLY — NOT ON-CHAIN DEPLOYMENTS.
 *
 * Fail-closed unless:
 *   PAIRFI_ALLOW_PREVIEW_SEED=true
 *   PAIRFI_DATA_MODE=demo
 *
 * Does not run during install, build, generate, or app startup.
 * Additive upserts only — never wipes the database or removes unrelated rows.
 * Does not invent trades, holders, positions, or wallet portfolio ownership.
 */
import "dotenv/config";
import type { Prisma, PrismaClient } from "@/lib/generated/prisma/client";
import {
  assertPreviewSeedAuthorized,
  assertSafePreviewDatabaseUrl,
} from "@/lib/preview/seed-authorization";
import {
  PREVIEW_CREATOR,
  PREVIEW_CURVE_PARAMS,
  PREVIEW_DEMO_NOTICE,
  PREVIEW_MARKETS,
  PREVIEW_MARKET_LIST,
  PREVIEW_NEUTRAL_METRICS,
  PREVIEW_QUOTE,
  PREVIEW_SEED_CHAIN_ID,
  PREVIEW_SEED_CREATED_AT,
  demoTokenDescription,
  previewMarketClassification,
  previewSeedUpsertKeys,
  previewV4RoutingResult,
  type PreviewSeedMarket,
} from "@/lib/preview/seed-fixtures";

assertPreviewSeedAuthorized();
assertSafePreviewDatabaseUrl(process.env.DATABASE_URL);

const createdAt = new Date(PREVIEW_SEED_CREATED_AT);
const fixtureBlock = 1n;

async function seedPreview(prisma: PrismaClient) {
  const routing = previewV4RoutingResult();
  if (!routing.ok) {
    throw new Error(`Preview V4 PoolKey/poolId mismatch: ${routing.message}`);
  }
  if (routing.poolId.toLowerCase() !== PREVIEW_MARKETS.v4.v4?.poolId) {
    throw new Error("Preview V4 sidecar poolId does not match derivePoolId.");
  }

  await prisma.$transaction(async (tx) => {
    await tx.asset.upsert({
      where: { address: PREVIEW_QUOTE.address },
      create: {
        address: PREVIEW_QUOTE.address,
        chainId: PREVIEW_SEED_CHAIN_ID,
        symbol: PREVIEW_QUOTE.symbol,
        name: PREVIEW_QUOTE.name,
        type: PREVIEW_QUOTE.type,
        decimals: PREVIEW_QUOTE.decimals,
        oracle: null,
        status: PREVIEW_QUOTE.status,
        verificationLevel: PREVIEW_QUOTE.verificationLevel,
        addedAt: createdAt,
        addedTxHash: null,
        priceUsd: null,
        oracleUpdatedAt: null,
        oracleStatus: PREVIEW_QUOTE.oracleStatus,
        marketCount: PREVIEW_MARKET_LIST.length,
        volumeTotalUsd: "0",
        liquidityTotalUsd: "0",
      },
      update: {
        chainId: PREVIEW_SEED_CHAIN_ID,
        symbol: PREVIEW_QUOTE.symbol,
        name: PREVIEW_QUOTE.name,
        type: PREVIEW_QUOTE.type,
        decimals: PREVIEW_QUOTE.decimals,
        oracle: null,
        status: PREVIEW_QUOTE.status,
        verificationLevel: PREVIEW_QUOTE.verificationLevel,
        addedAt: createdAt,
        priceUsd: null,
        oracleUpdatedAt: null,
        oracleStatus: PREVIEW_QUOTE.oracleStatus,
        marketCount: PREVIEW_MARKET_LIST.length,
        volumeTotalUsd: "0",
        liquidityTotalUsd: "0",
      },
    });

    for (const market of PREVIEW_MARKET_LIST) {
      await upsertPreviewMarket(tx, market);
    }
  });

  await assertSeededRows(prisma);
}

async function upsertPreviewMarket(tx: Prisma.TransactionClient, market: PreviewSeedMarket) {
  await tx.token.upsert({
    where: { address: market.token },
    create: {
      address: market.token,
      name: market.name,
      symbol: market.symbol,
      totalSupply: PREVIEW_CURVE_PARAMS.totalSupply,
      creator: PREVIEW_CREATOR,
      createdAt,
      txHash: market.tokenTxHash,
      blockNumber: fixtureBlock,
    },
    update: {
      name: market.name,
      symbol: market.symbol,
      totalSupply: PREVIEW_CURVE_PARAMS.totalSupply,
      creator: PREVIEW_CREATOR,
      createdAt,
      txHash: market.tokenTxHash,
      blockNumber: fixtureBlock,
    },
  });

  await tx.tokenMetadata.upsert({
    where: { id: market.metadataId },
    create: {
      id: market.metadataId,
      tokenAddress: market.token,
      creator: PREVIEW_CREATOR,
      name: market.name,
      symbol: market.symbol,
      description: demoTokenDescription(market.name),
      logoUrl: null,
      website: null,
      x: null,
      telegram: null,
      discord: null,
      github: null,
    },
    update: {
      tokenAddress: market.token,
      creator: PREVIEW_CREATOR,
      name: market.name,
      symbol: market.symbol,
      description: demoTokenDescription(market.name),
      logoUrl: null,
      website: null,
      x: null,
      telegram: null,
      discord: null,
      github: null,
    },
  });

  await tx.pair.upsert({
    where: { pairId: market.pairId },
    create: pairData(market),
    update: pairData(market),
  });

  if (market.v4 && market.sidecarTxHash) {
    await tx.pairV4Graduation.upsert({
      where: { pairId: market.pairId },
      create: {
        pairId: market.pairId,
        poolId: market.v4.poolId,
        positionId: market.v4.positionId,
        hook: market.v4.hook,
        locker: market.v4.locker,
        fee: market.v4.fee,
        tickSpacing: market.v4.tickSpacing,
        currency0: market.v4.currency0,
        currency1: market.v4.currency1,
        sqrtPriceX96: null,
        tickLower: null,
        tickUpper: null,
        liquidity: null,
        baseAmount: null,
        quoteAmount: null,
        dustBase: null,
        dustQuote: null,
        recordedAt: createdAt,
        txHash: market.sidecarTxHash,
        blockNumber: fixtureBlock,
        logIndex: 0,
      },
      update: {
        poolId: market.v4.poolId,
        positionId: market.v4.positionId,
        hook: market.v4.hook,
        locker: market.v4.locker,
        fee: market.v4.fee,
        tickSpacing: market.v4.tickSpacing,
        currency0: market.v4.currency0,
        currency1: market.v4.currency1,
        sqrtPriceX96: null,
        tickLower: null,
        tickUpper: null,
        liquidity: null,
        baseAmount: null,
        quoteAmount: null,
        dustBase: null,
        dustQuote: null,
        recordedAt: createdAt,
        txHash: market.sidecarTxHash,
        blockNumber: fixtureBlock,
        logIndex: 0,
      },
    });
  }
}

function pairData(market: PreviewSeedMarket) {
  return {
    pairId: market.pairId,
    baseToken: market.token,
    quoteAsset: PREVIEW_QUOTE.address,
    bondingCurve: market.bondingCurve,
    ammPool: market.ammPool,
    creator: PREVIEW_CREATOR,
    status: market.status,
    createdAt,
    graduatedAt: market.graduatedAt ? new Date(market.graduatedAt) : null,
    blockNumber: fixtureBlock,
    txHash: market.pairTxHash,
    metadataURI: `pairfi://meta/${market.metadataId}`,
    ...PREVIEW_CURVE_PARAMS,
    ...PREVIEW_NEUTRAL_METRICS,
    lastTradeAt: null,
    launchPriceUsd: null,
    launchQuoteUsd: null,
    hidden: false,
    flagged: false,
    flagNote: null,
  };
}

async function assertSeededRows(prisma: PrismaClient) {
  const keys = previewSeedUpsertKeys();
  const pairs = await prisma.pair.findMany({
    where: { pairId: { in: keys.pairs } },
    include: { base: true, quote: true, v4Graduation: true },
  });
  if (pairs.length !== 3) {
    throw new Error(`Expected 3 preview pairs, found ${pairs.length}`);
  }

  for (const expected of PREVIEW_MARKET_LIST) {
    const row = pairs.find((p) => p.pairId === expected.pairId);
    if (!row) throw new Error(`Missing preview pair ${expected.symbol}`);
    if (row.base.symbol !== expected.symbol) throw new Error(`Symbol mismatch for ${expected.symbol}`);
    if (row.hidden) throw new Error(`Preview pair ${expected.symbol} must remain searchable (hidden=false)`);
    if (row.tradeCount !== 0 || row.holderCount !== 0) {
      throw new Error(`Preview pair ${expected.symbol} must keep neutral metrics`);
    }
    const classified = previewMarketClassification(expected);
    if (row.status !== classified.status) {
      throw new Error(`Preview pair ${expected.symbol} status ${row.status} !== ${classified.status}`);
    }
    if (expected.key === "curve") {
      if (row.v4Graduation) throw new Error("ACTIVE_CURVE preview pair must not have a V4 sidecar");
      if (row.ammPool) throw new Error("ACTIVE_CURVE preview pair must not have ammPool");
    }
    if (expected.key === "v2") {
      if (row.v4Graduation) throw new Error("V2 preview pair must not have a V4 sidecar");
      if (!row.ammPool) throw new Error("V2 preview pair requires a demo ammPool");
    }
    if (expected.key === "v4") {
      if (row.ammPool) throw new Error("V4 preview pair must have ammPool=null");
      if (!row.v4Graduation) throw new Error("V4 preview pair requires PairV4Graduation sidecar");
      if (row.v4Graduation.poolId.toLowerCase() !== expected.v4?.poolId) {
        throw new Error("V4 sidecar poolId does not match derived PoolKey");
      }
    }
  }

  const sidecarCount = await prisma.pairV4Graduation.count({
    where: { pairId: { in: keys.sidecars } },
  });
  if (sidecarCount !== 1) {
    throw new Error(`Expected 1 preview V4 sidecar, found ${sidecarCount}`);
  }
}

async function main() {
  const { prisma } = await import("@/lib/db");
  try {
    await seedPreview(prisma);
    console.log(PREVIEW_DEMO_NOTICE);
    console.log("Preview seed upserted 3 demo markets: PVC (ACTIVE_CURVE), PV2 (Graduated · V2), PV4 (Graduated · V4).");
    console.log("No trades, holders, positions, or portfolio rows were written.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
