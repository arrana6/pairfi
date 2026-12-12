import { error, json } from "@/lib/api/serialize";
import { getDiscoveryMarket } from "@/lib/discovery/queries";
import { resolveDiscoveryMarketRoute } from "@/lib/discovery/venue-registry";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ chainId: string; venueId: string; poolId: string }> },
) {
  const { chainId, venueId, poolId } = await params;
  const chain = Number(chainId);
  if (!Number.isInteger(chain)) return error("Invalid chainId");
  const route = resolveDiscoveryMarketRoute({ chainId: chain, venueId, poolId });
  if (!route.ok) return error(route.reason, 400);
  try {
    const result = await getDiscoveryMarket(chain, venueId, poolId);
    if (!result) return error("Market not found", 404);
    return json(result);
  } catch (e) {
    return error(e instanceof Error ? e.message : "Failed to load market", 503);
  }
}
