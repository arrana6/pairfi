import type { NextRequest } from "next/server";
import { json } from "@/lib/api/serialize";
import { searchDiscoveryApi } from "@/lib/discovery/queries";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 1) return json({ markets: [], assets: [] });
  try {
    return json(await searchDiscoveryApi(q));
  } catch (e) {
    return json({ markets: [], assets: [], error: e instanceof Error ? e.message : "search_failed" });
  }
}
