import type { NextRequest } from "next/server";
import { getMarketIntelligence } from "@/lib/agents/observations/index";
import { normalizeDiscoveryAddress } from "@/lib/discovery/identity";

export const dynamic = "force-dynamic";

/** One read-only contract shared with the existing ObservationProvider. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ chainId: string; token: string }> }) {
  const path = await params;
  const chainId = Number(path.chainId);
  const token = normalizeDiscoveryAddress(path.token);
  if (![4663, 46630].includes(chainId) || !token) return Response.json({ error: "Invalid chain or asset." }, { status: 400 });
  const venue = request.nextUrl.searchParams.get("venue") ?? undefined;
  const poolId = request.nextUrl.searchParams.get("poolId") ?? undefined;
  if (Boolean(venue) !== Boolean(poolId) || (venue && !/^[a-zA-Z0-9-]{1,64}$/.test(venue)) || (poolId && !/^0x(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/.test(poolId))) {
    return Response.json({ error: "Supply a valid venue and poolId together." }, { status: 400 });
  }
  const result = await getMarketIntelligence(token, { chainId, venue, poolId, previewHost: new URL(request.url).host });
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
