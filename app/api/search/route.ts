import type { NextRequest } from "next/server";
import { serviceSearch } from "@/lib/data/service";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Global search across tokens, tickers, pairs, quote assets, creators, contracts and narratives. */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 1) return json({ markets: [], assets: [], narratives: [], creators: [] });
  return json(await serviceSearch(q));
}
