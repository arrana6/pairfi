import { withPublicData } from "@/lib/public-data/response";
import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { serviceListMarkets } from "@/lib/data/service";
import type { MarketSort } from "@/lib/api/markets";
import { error, intParam, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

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
      sort: (sp.get("sort") as MarketSort) ?? "trending",
      limit: intParam(sp.get("limit"), 100, 500),
    });
    return json(withPublicData(result, `Sample of ${result.markets.length} markets; total universe unknown`, ["Market rankings are a bounded sample (maximum 500 candidates), not global totals."]));
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed to load markets";
    return error(message, 503);
  }
}

export const GET = withNativeApi(localGET);
