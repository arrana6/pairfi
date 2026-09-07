import type { Address } from "viem";
import { prisma } from "@/lib/db";
import { OracleAdapterAbi } from "@/lib/abis";
import { D, ZERO, rawToDecimal } from "@/lib/analytics/math";
import type { OracleStatus } from "@/lib/generated/prisma/enums";
import { client, lower } from "./client";
import { recordHeartbeat } from "./snapshots";

const ORACLE_STATUS: OracleStatus[] = ["UNKNOWN", "HEALTHY", "STALE", "HALTED"];
const LOW_LIQUIDITY_USD = 1_000;
const VOLUME_SPIKE_MULTIPLIER = 5;

/**
 * Refresh oracle valuations for every registered asset. Prices are read through the OracleAdapter so the
 * indexer applies exactly the same normalization as the contracts.
 */
export async function refreshOracles(oracleAdapter: Address) {
  const assets = await prisma.asset.findMany({ where: { oracle: { not: null } } });
  const now = new Date();
  for (const asset of assets) {
    try {
      const [price, updatedAt, status] = (await client.readContract({
        address: oracleAdapter,
        abi: OracleAdapterAbi,
        functionName: "getPriceUsd",
        args: [asset.address as Address],
      })) as readonly [bigint, bigint, number];
      const priceUsd = rawToDecimal(price, 18);
      const oracleStatus = ORACLE_STATUS[status] ?? "UNKNOWN";
      await prisma.asset.update({
        where: { address: asset.address },
        data: { priceUsd, oracleUpdatedAt: new Date(Number(updatedAt) * 1000), oracleStatus },
      });
      await prisma.oracleSnapshot.create({
        data: { asset: asset.address, timestamp: now, priceUsd, updatedAt: new Date(Number(updatedAt) * 1000), status: oracleStatus },
      });
      await syncOracleAlert(asset.address, asset.symbol, oracleStatus);
    } catch (err) {
      await prisma.asset.update({ where: { address: asset.address }, data: { oracleStatus: "UNKNOWN" } });
      console.warn(`[oracle] ${asset.symbol}: ${(err as Error).message.split("\n")[0]}`);
    }
  }
}

async function syncOracleAlert(asset: string, symbol: string, status: OracleStatus) {
  const open = await prisma.riskAlert.findFirst({
    where: { type: "ORACLE_UNHEALTHY", asset, status: { in: ["OPEN", "REVIEW"] } },
  });
  if (status === "HEALTHY") {
    if (open) await prisma.riskAlert.update({ where: { id: open.id }, data: { status: "RESOLVED", resolvedAt: new Date(), resolvedBy: "system" } });
    return;
  }
  if (!open) {
    await prisma.riskAlert.create({
      data: {
        type: "ORACLE_UNHEALTHY",
        severity: status === "HALTED" ? "CRITICAL" : "WARNING",
        asset,
        message: `${symbol} oracle is ${status}. New launches using ${symbol} are blocked on-chain until the feed recovers.`,
        data: { status },
      },
    });
  }
}

/** Re-derive USD figures, rolling volumes, heartbeat snapshots and risk alerts for every visible pair. */
export async function refreshPairs() {
  const pairs = await prisma.pair.findMany({ include: { quote: true } });
  const now = new Date();
  const dayAgo = new Date(now.getTime() - 86_400_000);
  const hourAgo = new Date(now.getTime() - 3_600_000);

  for (const pair of pairs) {
    const quoteUsd = pair.quote.priceUsd ?? ZERO;
    const priceUsd = pair.priceQuote.mul(quoteUsd);
    const marketCapUsd = priceUsd.mul(rawToDecimal(pair.totalSupply, 18));

    let liquidityUsd = pair.liquidityUsd;
    if (pair.status !== "GRADUATED") {
      liquidityUsd = rawToDecimal(pair.realQuoteReserve, pair.quote.decimals).mul(quoteUsd);
    }

    const [vol24, vol1h, volPrev24] = await Promise.all([
      prisma.trade.aggregate({ where: { pairId: pair.pairId, timestamp: { gte: dayAgo } }, _sum: { valueUsd: true } }),
      prisma.trade.aggregate({ where: { pairId: pair.pairId, timestamp: { gte: hourAgo } }, _sum: { valueUsd: true } }),
      prisma.trade.aggregate({
        where: { pairId: pair.pairId, timestamp: { gte: new Date(dayAgo.getTime() - 86_400_000), lt: hourAgo } },
        _sum: { valueUsd: true },
      }),
    ]);
    const volume24hUsd = vol24._sum.valueUsd ?? ZERO;

    await prisma.pair.update({
      where: { pairId: pair.pairId },
      data: { priceUsd, marketCapUsd, liquidityUsd, volume24hUsd },
    });

    if (pair.priceQuote.gt(0)) {
      await recordHeartbeat(pair.pairId, now, pair.priceQuote, priceUsd, quoteUsd, marketCapUsd, liquidityUsd);
    }

    // --- risk: low liquidity on graduated markets
    await toggleAlert(
      "LOW_LIQUIDITY",
      pair.pairId,
      pair.status === "GRADUATED" && liquidityUsd.lt(LOW_LIQUIDITY_USD),
      "WARNING",
      `Graduated market liquidity is below $${LOW_LIQUIDITY_USD.toLocaleString()} (${liquidityUsd.toFixed(2)} USD).`,
    );

    // --- risk: volume anomaly (last hour vs. trailing 47h hourly average)
    const trailingHourly = (volPrev24._sum.valueUsd ?? ZERO).div(47);
    const lastHour = vol1h._sum.valueUsd ?? ZERO;
    const spike = trailingHourly.gt(0) && lastHour.gt(1000) && lastHour.gt(trailingHourly.mul(VOLUME_SPIKE_MULTIPLIER));
    await toggleAlert(
      "VOLUME_ANOMALY",
      pair.pairId,
      spike,
      "WARNING",
      `Volume anomaly: last hour ${lastHour.toFixed(0)} USD vs. trailing hourly average ${trailingHourly.toFixed(0)} USD (${trailingHourly.gt(0) ? lastHour.div(trailingHourly).toFixed(1) : "∞"}x). Status: REVIEW.`,
    );
  }

  // quote asset aggregates
  const grouped = await prisma.pair.groupBy({ by: ["quoteAsset"], _sum: { liquidityUsd: true }, _count: { _all: true } });
  for (const g of grouped) {
    await prisma.asset.update({
      where: { address: g.quoteAsset },
      data: { liquidityTotalUsd: g._sum.liquidityUsd ?? ZERO, marketCount: g._count._all },
    });
  }
}

async function toggleAlert(type: string, pairId: string, active: boolean, severity: "INFO" | "WARNING" | "CRITICAL", message: string) {
  const open = await prisma.riskAlert.findFirst({ where: { type, pairId, status: { in: ["OPEN", "REVIEW"] } } });
  if (active && !open) {
    await prisma.riskAlert.create({ data: { type, pairId, severity, message, status: type === "VOLUME_ANOMALY" ? "REVIEW" : "OPEN" } });
  } else if (!active && open) {
    await prisma.riskAlert.update({ where: { id: open.id }, data: { status: "RESOLVED", resolvedAt: new Date(), resolvedBy: "system" } });
  }
}

export async function ensureNarratives() {
  const defaults = [
    { slug: "ai", name: "AI", description: "Tokens paired against AI and semiconductor exposure." },
    { slug: "gold", name: "Gold", description: "Markets quoted in gold and precious-metal RWAs." },
    { slug: "crypto", name: "Crypto", description: "Markets quoted in BTC, ETH and other crypto majors." },
    { slug: "inflation", name: "Inflation", description: "Hard-asset and stablecoin quoted markets." },
    { slug: "technology", name: "Technology", description: "Markets quoted in technology Stock Tokens." },
    { slug: "sports", name: "Sports", description: "Fan-token and sports-related markets." },
    { slug: "politics", name: "Politics", description: "Political and prediction-adjacent markets." },
    { slug: "energy", name: "Energy", description: "Markets quoted in energy and commodity assets." },
  ];
  for (const n of defaults) {
    await prisma.narrative.upsert({ where: { slug: n.slug }, create: n, update: {} });
  }
}

/** Auto-tag pairs into narratives from quote asset type/symbol. Manual tags from admins take precedence. */
export async function autoTagNarratives() {
  const pairs = await prisma.pair.findMany({ include: { quote: true, narratives: true } });
  for (const p of pairs) {
    if (p.narratives.length > 0) continue;
    const tags = new Set<string>();
    const sym = p.quote.symbol.toUpperCase();
    if (p.quote.type === "CRYPTO") tags.add("crypto");
    if (p.quote.type === "COMMODITY" || sym.includes("GOLD") || sym.includes("XAU")) tags.add("gold");
    if (p.quote.type === "STABLECOIN") tags.add("inflation");
    if (p.quote.type === "STOCK_TOKEN" || p.quote.type === "ETF") tags.add("technology");
    if (["NVDA", "TNVDA", "AMD", "MSFT", "GOOGL", "META", "TSLA", "PLTR"].some((s) => sym.includes(s))) tags.add("ai");
    if (["XOM", "CVX", "OIL", "URA"].some((s) => sym.includes(s))) tags.add("energy");
    for (const slug of tags) {
      await prisma.pairNarrative.upsert({
        where: { pairId_narrativeSlug: { pairId: p.pairId, narrativeSlug: slug } },
        create: { pairId: p.pairId, narrativeSlug: slug },
        update: {},
      });
    }
  }
}

export { D, lower };
