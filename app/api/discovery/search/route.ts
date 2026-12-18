import type { NextRequest } from "next/server";
import { json } from "@/lib/api/serialize";
import { configuredContractSearchReader } from "@/lib/discovery/ca-search-integration";
import { searchDiscoveryApi } from "@/lib/discovery/queries";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 1) return json({ markets: [], assets: [] });
  try {
    return json(await searchDiscoveryApi(q, undefined, { reader: configuredContractSearchReader() }));
  } catch (e) {
    return json({ markets: [], assets: [], identity: null, error: e instanceof Error ? e.message : "search_failed" });
  }
}
