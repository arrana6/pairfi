import { withNativeApi } from "@/lib/native-api";
import { prisma } from "@/lib/db";
import { error, isAddress, json } from "@/lib/api/serialize";
import { toNumber, rawToDecimal, D } from "@/lib/analytics/math";
import { relativePerformance } from "@/lib/analytics/relative";
import { classifyGraduationKind } from "@/lib/graduation";

export const dynamic = "force-dynamic";

/**
 * Portfolio combines indexed token balances (from Transfer events) with cost basis from indexed trades.
 * Balances are chain-derived; P&L figures are indexer estimates and are labelled as such in the UI.
 */
async function localGET(_req: Request, { params }: { params: Promise<{ wallet: string }> }) {
  const { wallet } = await params;
  if (!isAddress(wallet)) return error("Invalid wallet");
  const w = wallet.toLowerCase();

  const [holdings, positions, trades, created] = await Promise.all([
    prisma.holder.findMany({ where: { wallet: w, balance: { gt: 0 } }, include: { pair: { include: { base: true, quote: true, v4Graduation: true } } } }),
    prisma.position.findMany({ where: { wallet: w } }),
    prisma.trade.findMany({ where: { wallet: w }, orderBy: { timestamp: "desc" }, take: 100, include: { pair: { include: { base: true, quote: true } } } }),
    prisma.pair.findMany({ where: { creator: w }, include: { base: true, quote: true, v4Graduation: true } }),
  ]);
  const positionMap = new Map(positions.map((p) => [p.pairId, p]));

  let totalValue = D(0);
  let totalUnrealized = D(0);
  let totalRealized = D(0);
  let value24hAgo = D(0);

  const relatives = await Promise.all(holdings.map((h) => relativePerformance(h.pairId, "24h")));

  const items = [];
  for (const [index, h] of holdings.entries()) {
    const pos = positionMap.get(h.pairId);
    const qty = rawToDecimal(h.balance, 18);
    const value = qty.mul(h.pair.priceUsd);
    const cost = pos?.costBasisUsd ?? D(0);
    const avgEntry = pos && pos.quantity.gt(0) ? pos.costBasisUsd.div(rawToDecimal(pos.quantity, 18)) : null;
    const unrealized = pos ? value.minus(cost) : null;
    totalValue = totalValue.plus(value);
    if (unrealized) totalUnrealized = totalUnrealized.plus(unrealized);
    if (pos) totalRealized = totalRealized.plus(pos.realizedPnlUsd);

    const rel = relatives[index];
    const change = rel.tokenReturn;
    if (change !== null) value24hAgo = value24hAgo.plus(value.div(D(1).plus(D(change).div(100))));
    else value24hAgo = value24hAgo.plus(value);

    items.push({
      pairId: h.pairId,
      symbol: `${h.pair.base.symbol} / ${h.pair.quote.symbol}`,
      baseSymbol: h.pair.base.symbol,
      quoteSymbol: h.pair.quote.symbol,
      status: h.pair.status,
      graduationKind: classifyGraduationKind({ ammPool: h.pair.ammPool, v4: h.pair.v4Graduation }),
      quantity: h.balance.toString(),
      priceUsd: h.pair.priceUsd.toString(),
      valueUsd: value.toString(),
      averageEntryUsd: avgEntry?.toString() ?? null,
      unrealizedPnlUsd: unrealized?.toString() ?? null,
      realizedPnlUsd: pos?.realizedPnlUsd.toString() ?? null,
      change24h: change,
      relative24h: rel.relativeReturn,
    });
  }

  for (const pos of positions) {
    if (!holdings.some((h) => h.pairId === pos.pairId)) totalRealized = totalRealized.plus(pos.realizedPnlUsd);
  }

  const pnl24h = totalValue.minus(value24hAgo);

  return json({
    wallet: w,
    summary: {
      valueUsd: totalValue,
      pnl24hUsd: pnl24h,
      pnl24hPct: value24hAgo.gt(0) ? toNumber(pnl24h.div(value24hAgo).mul(100)) : null,
      unrealizedPnlUsd: totalUnrealized,
      realizedPnlUsd: totalRealized,
      totalPnlUsd: totalUnrealized.plus(totalRealized),
      positions: items.length,
    },
    positions: items,
    trades: trades.map((t) => ({
      id: t.id,
      pairId: t.pairId,
      symbol: `${t.pair.base.symbol} / ${t.pair.quote.symbol}`,
      side: t.side,
      venue: t.venue,
      amountIn: t.amountIn,
      amountOut: t.amountOut,
      valueUsd: t.valueUsd,
      priceUsd: t.priceUsd,
      txHash: t.txHash,
      timestamp: t.timestamp,
      quoteDecimals: t.pair.quote.decimals,
      poolId: t.poolId ?? null,
      poolFeePips: t.poolFeePips ?? null,
    })),
    created: created.map((p) => ({
      pairId: p.pairId,
      symbol: `${p.base.symbol} / ${p.quote.symbol}`,
      status: p.status,
      graduationKind: classifyGraduationKind({ ammPool: p.ammPool, v4: p.v4Graduation }),
      volumeTotalUsd: p.volumeTotalUsd,
      liquidityUsd: p.liquidityUsd,
      holderCount: p.holderCount,
      bondingCurve: p.bondingCurve,
      quoteAsset: p.quoteAsset,
      quoteSymbol: p.quote.symbol,
      quoteDecimals: p.quote.decimals,
      quotePriceUsd: p.quote.priceUsd,
    })),
  });
}

export const GET = withNativeApi(localGET);
