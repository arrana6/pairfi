import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Global search across tokens, tickers, pairs, quote assets, creators, contracts and narratives. */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 1) return json({ markets: [], assets: [], narratives: [], creators: [] });
  const lower = q.toLowerCase();
  const isAddr = /^0x[0-9a-f]{40}$/.test(lower);

  const [markets, assets, narratives, creators] = await Promise.all([
    prisma.pair.findMany({
      where: {
        hidden: false,
        OR: [
          { base: { symbol: { contains: q, mode: "insensitive" } } },
          { base: { name: { contains: q, mode: "insensitive" } } },
          { quote: { symbol: { contains: q, mode: "insensitive" } } },
          ...(isAddr ? [{ baseToken: lower }, { bondingCurve: lower }, { ammPool: lower }, { quoteAsset: lower }] : []),
        ],
      },
      include: { base: true, quote: true },
      orderBy: { volume24hUsd: "desc" },
      take: 10,
    }),
    prisma.asset.findMany({
      where: {
        OR: [
          { symbol: { contains: q, mode: "insensitive" } },
          { name: { contains: q, mode: "insensitive" } },
          ...(isAddr ? [{ address: lower }] : []),
        ],
      },
      take: 6,
    }),
    prisma.narrative.findMany({ where: { name: { contains: q, mode: "insensitive" } }, take: 4 }),
    isAddr ? prisma.pair.groupBy({ by: ["creator"], where: { creator: lower }, _count: { _all: true } }) : Promise.resolve([]),
  ]);

  return json({
    markets: markets.map((m) => ({
      pairId: m.pairId,
      symbol: `${m.base.symbol} / ${m.quote.symbol}`,
      name: m.base.name,
      status: m.status,
      priceUsd: m.priceUsd,
      volume24hUsd: m.volume24hUsd,
    })),
    assets: assets.map((a) => ({ address: a.address, symbol: a.symbol, name: a.name, type: a.type, status: a.status, marketCount: a.marketCount })),
    narratives,
    creators: creators.map((c) => ({ wallet: c.creator, markets: c._count._all })),
  });
}
