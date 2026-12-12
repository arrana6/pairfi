import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { getDiscoveryCandles } from "@/lib/discovery/queries";
import { resolveDiscoveryMarketRoute } from "@/lib/discovery/venue-registry";
import { DISCOVERY_INTERVALS } from "@/lib/discovery/constants";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ chainId: string; venueId: string; poolId: string }> },
) {
  const { chainId, venueId, poolId } = await params;
  const chain = Number(chainId);
  const interval = req.nextUrl.searchParams.get("interval") ?? "5m";
  if (!DISCOVERY_INTERVALS.includes(interval as (typeof DISCOVERY_INTERVALS)[number])) {
    return error("Unsupported interval");
  }
  if (!Number.isInteger(chain)) return error("Invalid chainId");
  const route = resolveDiscoveryMarketRoute({ chainId: chain, venueId, poolId });
  if (!route.ok) return error(route.reason, 400);
  try {
    return json(
      await getDiscoveryCandles(chain, venueId, poolId, interval, Number(req.nextUrl.searchParams.get("limit") ?? 400)),
    );
  } catch (e) {
    return error(e instanceof Error ? e.message : "Failed to load candles", 503);
  }
}
