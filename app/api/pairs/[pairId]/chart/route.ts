import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { BUCKETS } from "@/lib/analytics/math";
import { error, intParam, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/**
 * GET /api/pairs/:id/chart?bucket=1h&limit=300
 * Returns OHLC in quote terms plus USD close, market cap, liquidity and volume per bucket.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ pairId: string }> }) {
  const { pairId } = await params;
  const sp = req.nextUrl.searchParams;
  const bucket = sp.get("bucket") ?? "1h";
  if (!BUCKETS[bucket]) return error(`Unsupported bucket. Use one of ${Object.keys(BUCKETS).join(", ")}`);
  const limit = intParam(sp.get("limit"), 300, 2000);

  const rows = await prisma.priceSnapshot.findMany({
    where: { pairId: pairId.toLowerCase(), bucket },
    orderBy: { timestamp: "desc" },
    take: limit,
  });
  rows.reverse();
  return json({
    bucket,
    candles: rows.map((r) => ({
      t: r.timestamp,
      o: r.open,
      h: r.high,
      l: r.low,
      c: r.close,
      cUsd: r.closeUsd,
      quoteUsd: r.quoteUsd,
      v: r.volumeUsd,
      mcap: r.marketCapUsd,
      liq: r.liquidityUsd,
      n: r.trades,
    })),
  });
}
