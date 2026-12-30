import { error, json } from "@/lib/api/serialize";
import { withPublicRateLimit } from "@/lib/http/public-rate-limit";
import { getDiscoveryMarket } from "@/lib/discovery/queries";
import { resolveDiscoveryMarketRoute } from "@/lib/discovery/venue-registry";
import { discoveryFailure } from "@/lib/discovery/remote";
import { visualFixtureDetail, visualFixtureEnabled } from "@/lib/dev/visual-fixture";

export const dynamic = "force-dynamic";

async function publicGET(
  _req: Request,
  { params }: { params: Promise<{ chainId: string; venueId: string; poolId: string }> },
) {
  const { chainId, venueId, poolId } = await params;
  const chain = Number(chainId);
  if (!Number.isInteger(chain)) return error("Invalid chainId");
  const route = resolveDiscoveryMarketRoute({ chainId: chain, venueId, poolId });
  if (!route.ok) return error(route.reason, 400);
  if (visualFixtureEnabled()) {
    const fixture = visualFixtureDetail(chain, venueId, poolId);
    if (!fixture) return error("Market not found", 404);
    return json(fixture);
  }
  try {
    const result = await getDiscoveryMarket(chain, venueId, poolId);
    if (!result) return error("Market not found", 404);
    return json(result);
  } catch (e) {
    const failure = discoveryFailure(e, "Failed to load market", { notFound: "Market not found" });
    return error(failure.message, failure.status);
  }
}

export const GET = withPublicRateLimit("discovery", publicGET);
