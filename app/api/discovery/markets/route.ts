import type { NextRequest } from "next/server";
import { error, json } from "@/lib/api/serialize";
import { withPublicRateLimit } from "@/lib/http/public-rate-limit";
import { listDiscoveryMarkets } from "@/lib/discovery/queries";
import { discoveryFailure } from "@/lib/discovery/remote";
import { isTerminalBoard, parseNonNegativeDecimal, parsePositiveHours } from "@/lib/discovery/terminal-boards";
import { parseCatalogBounds } from "@/lib/home/ranking";
import { DISCOVERY_LIST_SORTS, isDiscoveryListSort, wantsNewMarketsFilter } from "@/lib/discovery/view";
import {
  discoveryRequestFailure,
  parseDiscoveryAddressParam,
  parseDiscoveryChainId,
  parseDiscoveryCursor,
  parseDiscoveryLimit,
  parseDiscoveryVenue,
} from "@/lib/discovery/api-params";

export const dynamic = "force-dynamic";

async function publicGET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  // `sort=new` is ordering only (newest first, the sole supported order). The seven-day "new markets"
  // filter is the explicit `new=1`; the two are independent.
  const sort = sp.get("sort");
  if (sort && !isDiscoveryListSort(sort)) {
    return error(`Unsupported sort. Supported: ${DISCOVERY_LIST_SORTS.join(", ")}`);
  }
  const boardRaw = sp.get("board");
  if (boardRaw && !isTerminalBoard(boardRaw)) {
    return error("Unsupported board. Supported: new, volume, trending, gainers, losers");
  }
  const minLiquidityUsd = parseNonNegativeDecimal(sp.get("minLiq"));
  if (minLiquidityUsd === "invalid") return error("minLiq must be a non-negative number");
  const maxAgeHours = parsePositiveHours(sp.get("maxAge"));
  if (maxAgeHours === "invalid") return error("maxAge must be a positive number of hours");
  const bounds = parseCatalogBounds({
    maxLiq: sp.get("maxLiq"),
    minVol: sp.get("minVol"),
    maxVol: sp.get("maxVol"),
    active: sp.get("active"),
  });
  if (!bounds.ok) return error(bounds.message);
  const rawOffset = sp.get("offset");
  const offset = rawOffset == null || rawOffset === "" ? 0 : Number(rawOffset);
  if (!Number.isSafeInteger(offset) || offset < 0) return error("offset must be a non-negative integer");
  let chainId: number;
  let limit: number;
  let cursor: string | null;
  let venue: string | null;
  let base: string | null;
  let quote: string | null;
  try {
    chainId = parseDiscoveryChainId(sp);
    limit = parseDiscoveryLimit(sp, 50, 100);
    cursor = parseDiscoveryCursor(sp);
    venue = parseDiscoveryVenue(sp);
    base = parseDiscoveryAddressParam(sp, "base");
    quote = parseDiscoveryAddressParam(sp, "quote");
  } catch (e) {
    const failure = discoveryRequestFailure(e);
    if (failure) return error(failure.message, failure.status, failure.details, failure.code);
    throw e;
  }
  try {
    const result = await listDiscoveryMarkets({
      venue,
      base,
      quote,
      q: sp.get("q") ?? sp.get("search"),
      neu: wantsNewMarketsFilter(sp),
      limit,
      cursor,
      offset,
      chainId,
      board: boardRaw && isTerminalBoard(boardRaw) ? boardRaw : null,
      minLiquidityUsd,
      maxAgeHours,
      bounds: bounds.bounds,
    });
    return json(result);
  } catch (e) {
    const failure = discoveryFailure(e, "Failed to load discovery markets");
    return error(failure.message, failure.status);
  }
}

export const GET = withPublicRateLimit("discovery", publicGET);
