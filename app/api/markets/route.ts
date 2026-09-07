import type { NextRequest } from "next/server";
import { listMarkets, type MarketSort } from "@/lib/api/markets";
import { intParam, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const markets = await listMarkets({
    quote: sp.get("quote") ?? undefined,
    type: sp.get("type") ?? undefined,
    status: sp.get("status") ?? undefined,
    narrative: sp.get("narrative") ?? undefined,
    creator: sp.get("creator") ?? undefined,
    q: sp.get("q") ?? undefined,
    sort: (sp.get("sort") as MarketSort) ?? "trending",
    limit: intParam(sp.get("limit"), 100, 500),
  });
  return json({ markets, count: markets.length });
}
