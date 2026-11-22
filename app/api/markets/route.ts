import { withPublicData } from "@/lib/public-data/response";
import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { serviceListMarkets } from "@/lib/data/service";
import type { MarketSort } from "@/lib/api/markets";
import { error, intParam, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

const MARKET_SORTS: readonly MarketSort[] = ["trending", "volume", "gainers", "losers", "new", "liquidity", "relative", "marketcap"];

function marketSort(value: string | null): MarketSort {
  if (value !== null && (MARKET_SORTS as readonly string[]).includes(value)) return value as MarketSort;
  return "trending";
}

async function localGET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  try {
    const result = await serviceListMarkets({
      quote: sp.get("quote") ?? undefined,
      type: sp.get("type") ?? undefined,
      status: sp.get("status") ?? undefined,
      narrative: sp.get("narrative") ?? undefined,
      creator: sp.get("creator") ?? undefined,
      q: sp.get("q") ?? undefined,
      sort: marketSort(sp.get("sort")),
      limit: intParam(sp.get("limit"), 100, 500),
    });
    // Report the real denominator when the service returns one; otherwise keep the bounded-sample disclosure.
    const scope = typeof result.totalMatching === "number"
      ? `${result.markets.length} of ${result.totalMatching} matching markets`
      : `Sample of ${result.markets.length} markets; total universe unknown`;
    const warnings = typeof result.totalMatching === "number"
      ? (result.markets.length < result.totalMatching ? ["Rows are one display page; totalMatching is the full matching count."] : [])
      : ["Market rankings are a bounded sample (maximum 500 candidates), not global totals."];
    return json(withPublicData(result, scope, warnings));
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed to load markets";
    return error(message, 503);
  }
}

export const GET = withNativeApi(localGET);
