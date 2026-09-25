import { withNativeApi } from "@/lib/native-api";
import type { NextRequest } from "next/server";
import { serviceSearch } from "@/lib/data/service";
import { mergeDiscoverySearch } from "@/lib/home/search";
import { oracleConfigured } from "@/lib/discovery/remote";
import { json, error } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Global search across tokens, tickers, pairs, quote assets, creators, contracts and narratives. */
async function localGET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0,150);
  if (q.length < 1) return json({ markets: [], assets: [], narratives: [], creators: [] });
  try {
    return json(await serviceSearch(q));
  } catch {
    if (!oracleConfigured()) return error("Search temporarily unavailable", 503);
    try {
      const fallback = await mergeDiscoverySearch({markets:[],assets:[],tokens:[],narratives:[],creators:[],meta:{mode:"live",sources:["oracle-discovery"],generatedAt:new Date().toISOString(),warnings:["PairFi-native search unavailable"],chainId:4663}},q,{requireDiscovery:true});
      return json({...fallback, warning:"PairFi-native search is unavailable. Showing indexed external results."});
    } catch {
      return error("Search temporarily unavailable",503);
    }
  }
}

export const GET = withNativeApi(localGET);
