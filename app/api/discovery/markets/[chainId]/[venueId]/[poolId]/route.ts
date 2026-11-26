import { error, json } from "@/lib/api/serialize";
import { withPublicRateLimit } from "@/lib/http/public-rate-limit";
import { getDiscoveryMarket } from "@/lib/discovery/queries";
import { discoveryFailure } from "@/lib/discovery/remote";

export const dynamic = "force-dynamic";

async function publicGET(
  _req: Request,
  { params }: { params: Promise<{ chainId: string; venueId: string; poolId: string }> },
) {
  const { chainId, venueId, poolId } = await params;
  const chain = Number(chainId);
  if (!Number.isInteger(chain)) return error("Invalid chainId");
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
