import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { withPublicRateLimit } from "@/lib/http/public-rate-limit";
import { getDiscoveryCandles } from "@/lib/discovery/queries";
import { resolveDiscoveryMarketRoute } from "@/lib/discovery/venue-registry";
import { discoveryFailure } from "@/lib/discovery/remote";
import {
  STORED_DISCOVERY_CHART_INTERVALS,
  isStoredDiscoveryChartInterval,
} from "@/lib/discovery/terminal-chart";
import { TERMINAL_CHART_INTERVALS, isTerminalChartInterval } from "@/lib/discovery/terminal-metrics";
import { visualFixtureCandles, visualFixtureEnabled } from "@/lib/dev/visual-fixture";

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
  const interval = req.nextUrl.searchParams.get("interval") ?? "5m";
  // Primary terminal contract: 5m / 1h. Extra intervals (e.g. 1d) only when the candle pipeline
  // already stores them (DISCOVERY_CHART_INTERVALS / STORED_DISCOVERY_CHART_INTERVALS).
  if (!isTerminalChartInterval(interval) && !isStoredDiscoveryChartInterval(interval)) {
    return error(
      `Unsupported interval. Supported: ${[...new Set([...TERMINAL_CHART_INTERVALS, ...STORED_DISCOVERY_CHART_INTERVALS])].join(", ")}`,
    );
  }
  if (visualFixtureEnabled()) return json(visualFixtureCandles(interval));
  try {
    const result = await getDiscoveryCandles(chain, venueId, poolId, interval, Number(req.nextUrl.searchParams.get("limit") ?? 400));
    if (!result) return error("Market not found", 404);
    return json(result);
  } catch (e) {
    const failure = discoveryFailure(e, "Failed to load candles", { notFound: "Market not found" });
    return error(failure.message, failure.status);
  }
}

export const GET = withPublicRateLimit("discovery", publicGET);
