import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { getDiscoverySwaps } from "@/lib/discovery/queries";
import { resolveDiscoveryMarketRoute } from "@/lib/discovery/venue-registry";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ chainId: string; venueId: string; poolId: string }> },
) {
  const { chainId, venueId, poolId } = await params;
  const chain = Number(chainId);
  if (!Number.isInteger(chain)) return error("Invalid chainId");
  const route = resolveDiscoveryMarketRoute({ chainId: chain, venueId, poolId });
  if (!route.ok) return error(route.reason, 400);
  try {
    return json(
      await getDiscoverySwaps(chain, venueId, poolId, req.nextUrl.searchParams.get("cursor"), Number(req.nextUrl.searchParams.get("limit") ?? 25)),
    );
  } catch (e) {
    return error(e instanceof Error ? e.message : "Failed to load swaps", 503);
  }
}
