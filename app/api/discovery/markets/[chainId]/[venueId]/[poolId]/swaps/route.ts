import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { withPublicRateLimit } from "@/lib/http/public-rate-limit";
import { getDiscoverySwaps } from "@/lib/discovery/queries";
import { resolveDiscoveryMarketRoute } from "@/lib/discovery/venue-registry";
import { discoveryFailure } from "@/lib/discovery/remote";
import {
  discoveryRequestFailure,
  parseDiscoveryCursor,
  parseDiscoveryLimit,
  parseDiscoveryMinUsd,
} from "@/lib/discovery/api-params";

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
  let cursor: string | null;
  let limit: number;
  let minUsd: number | null;
  try {
    cursor = parseDiscoveryCursor(req.nextUrl.searchParams);
    limit = parseDiscoveryLimit(req.nextUrl.searchParams, 25, 50);
    minUsd = parseDiscoveryMinUsd(req.nextUrl.searchParams);
  } catch (e) {
    const failure = discoveryRequestFailure(e);
    if (failure) return error(failure.message, failure.status, failure.details, failure.code);
    throw e;
  }
  try {
    const result = await getDiscoverySwaps(
      chain,
      venueId,
      poolId,
      cursor,
      limit,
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
