import { error, isAddress, json } from "@/lib/api/serialize";
import { withPublicRateLimit } from "@/lib/http/public-rate-limit";
import { getDiscoveryAsset } from "@/lib/discovery/queries";
import { discoveryFailure } from "@/lib/discovery/remote";
import { discoveryChainId } from "@/lib/discovery/venues";

export const dynamic = "force-dynamic";

async function publicGET(_req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isAddress(address)) return error("Invalid address");
  try {
    const result = await getDiscoveryAsset(discoveryChainId(), address);
    if (!result) return error("Asset not found", 404);
    return json(result);
  } catch (e) {
    const failure = discoveryFailure(e, "Failed to load asset", { notFound: "Asset not found" });
    return error(failure.message, failure.status);
  }
}

export const GET = withPublicRateLimit("discovery", publicGET);
