import { withPublicData } from "@/lib/public-data/response";
import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { intParam, json } from "@/lib/api/serialize";
import { toNumber } from "@/lib/analytics/math";
import { isLiveData } from "@/lib/data/mode";

export const dynamic = "force-dynamic";

const MIN_TRADES_FOR_ROI = 3;
const MIN_VOLUME_FOR_ROI = 100;

/**
 * Leaderboards are computed from indexed positions/trades. ROI-style boards require a minimum number of
 * trades and volume so incomplete data never produces misleading rankings.
 */
async function localGET(req: NextRequest) {
  const limit = intParam(req.nextUrl.searchParams.get("limit"), 25, 100);

  if (isLiveData()) {
    return json({
      available: false, code: "CAPABILITY_UNAVAILABLE",
      topTraders: [],
      highestVolume: [],
      bestRoi: [],
      topCreators: [],
      topRelative: [],
      methodology: {
        roi: "Wallet ROI is not available in live Robinhood discovery mode — it requires PairFi indexer positions (PAIRFI_DATA_MODE=demo).",
        relative: "Wallet-level relative boards require indexed PairFi positions. Use Markets → Relative performance for live pool rankings.",
      },
    });
  }

  const positions = await prisma.position.findMany({ include: { pair: { include: { base: true, quote: true } } } });

  const byWallet = new Map<
    string,
    { wallet: string; realizedPnlUsd: number; unrealizedPnlUsd: number; volumeUsd: number; trades: number; costUsd: number; markets: Set<string> }
  >();
  for (const p of positions) {
    const w = byWallet.get(p.wallet) ?? {
      wallet: p.wallet,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
      volumeUsd: 0,
      trades: 0,
      costUsd: 0,
      markets: new Set<string>(),
    };
    const qty = toNumber(p.quantity) / 1e18;
    const value = qty * toNumber(p.pair.priceUsd);
    w.realizedPnlUsd += toNumber(p.realizedPnlUsd);
    w.unrealizedPnlUsd += value - toNumber(p.costBasisUsd);
    w.volumeUsd += toNumber(p.totalBoughtUsd) + toNumber(p.totalSoldUsd);
    w.costUsd += toNumber(p.totalBoughtUsd);
    w.trades += p.tradeCount;
    w.markets.add(p.pairId);
    byWallet.set(p.wallet, w);
  }
  const traders = [...byWallet.values()].map((w) => ({
    wallet: w.wallet,
    realizedPnlUsd: w.realizedPnlUsd,
    unrealizedPnlUsd: w.unrealizedPnlUsd,
    totalPnlUsd: w.realizedPnlUsd + w.unrealizedPnlUsd,
    volumeUsd: w.volumeUsd,
    trades: w.trades,
    markets: w.markets.size,
    roi: w.costUsd > 0 && w.trades >= MIN_TRADES_FOR_ROI && w.costUsd >= MIN_VOLUME_FOR_ROI ? ((w.realizedPnlUsd + w.unrealizedPnlUsd) / w.costUsd) * 100 : null,
  }));

  const creators = await prisma.pair.groupBy({
    by: ["creator"],
    _sum: { volumeTotalUsd: true, liquidityUsd: true, holderCount: true },
    _count: { _all: true },
  });
  const creatorBoard = creators
    .map((c) => ({
      wallet: c.creator,
      markets: c._count._all,
      volumeUsd: toNumber(c._sum.volumeTotalUsd),
      liquidityUsd: toNumber(c._sum.liquidityUsd),
      holders: c._sum.holderCount ?? 0,
    }))
    .sort((a, b) => b.volumeUsd - a.volumeUsd)
    .slice(0, limit);

  // relative traders: wallets holding positions in markets that outperformed their quote over 24h
  const relative = await Promise.all(
    positions
      .filter((p) => p.quantity.gt(0))
      .map(async (p) => {
        const { relativePerformance } = await import("@/lib/analytics/relative");
        const r = await relativePerformance(p.pairId, "24h");
        return { wallet: p.wallet, pair: `${p.pair.base.symbol} / ${p.pair.quote.symbol}`, pairId: p.pairId, relative24h: r.relativeReturn };
      }),
  );

  return json(withPublicData({
    topTraders: [...traders].sort((a, b) => b.totalPnlUsd - a.totalPnlUsd).slice(0, limit),
    highestVolume: [...traders].sort((a, b) => b.volumeUsd - a.volumeUsd).slice(0, limit),
    bestRoi: traders.filter((t) => t.roi !== null).sort((a, b) => (b.roi ?? 0) - (a.roi ?? 0)).slice(0, limit),
    topCreators: creatorBoard,
    topRelative: relative.filter((r) => r.relative24h !== null).sort((a, b) => (b.relative24h ?? 0) - (a.relative24h ?? 0)).slice(0, limit),
    methodology: {
      roi: `ROI requires at least ${MIN_TRADES_FOR_ROI} trades and $${MIN_VOLUME_FOR_ROI} bought. Unrealized P&L uses the latest indexed price.`,
      relative: "Relative return = token 24h USD return − quote asset 24h USD return.",
    },
  }, "Indexed wallet rankings · 24h relative returns", []));
}

export const GET = withNativeApi(async (req: NextRequest) => { try { return await localGET(req); } catch { return Response.json({ code: "UPSTREAM_UNAVAILABLE", error: "Leaderboard is temporarily unavailable" }, { status: 503 }); } });
