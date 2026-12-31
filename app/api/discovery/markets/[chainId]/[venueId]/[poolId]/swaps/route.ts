import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { withPublicRateLimit } from "@/lib/http/public-rate-limit";
import { getDiscoverySwaps } from "@/lib/discovery/queries";
import { resolveDiscoveryMarketRoute } from "@/lib/discovery/venue-registry";
import { discoveryFailure } from "@/lib/discovery/remote";
import { coerceLargeTradeUsd } from "@/lib/discovery/terminal-trades";

export const dynamic = "force-dynamic";

async function publicGET(
  req: NextRequest,
  { params }: { params: Promise<{ chainId: string; venueId: string; poolId: string }> },
) {
  const { chainId, venueId, poolId } = await params;
  const chain = Number(chainId);
  if (!Number.isInteger(chain)) return error("Invalid chainId");
  const route = resolveDiscoveryMarketRoute({ chainId: chain, venueId, poolId });
  if (!route.ok) return error(route.reason, 400);
  const minUsdRaw = req.nextUrl.searchParams.get("minUsd");
  const minUsd = minUsdRaw == null || minUsdRaw === "" ? null : coerceLargeTradeUsd(minUsdRaw);
  try {
    const result = await getDiscoverySwaps(
      chain,
      venueId,
      poolId,
      req.nextUrl.searchParams.get("cursor"),
      Number(req.nextUrl.searchParams.get("limit") ?? 25),
      minUsd,
    );
    if (!result) return error("Market not found", 404);
    return json(result);
  } catch (e) {
    const failure = discoveryFailure(e, "Failed to load swaps", { notFound: "Market not found" });
    return error(failure.message, failure.status);
  }
}

export const GET = withPublicRateLimit("discovery", publicGET);
