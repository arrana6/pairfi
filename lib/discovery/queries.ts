import { hostedEnvironment } from "@/lib/server/hosted-environment";
import { rollupHourlyCandles, sixHourOpenMs, type HourlyCandleInput } from "./chart-data";
import * as local from "./queries-local";
import { withSearchIdentity } from "./ca-search-integration";
import { oracleConfigured, oracleRead } from "./remote";
import {
  emptyTerminalPage,
  isTerminalBoard,
  listTerminalBoard,
  TERMINAL_FILTER_HOSTED_REASON,
  TERMINAL_RANKING_HOSTED_REASON,
  type TerminalMarketsPage,
} from "./terminal-boards";
import { catalogBoundsActive } from "@/lib/home/ranking";
import { invalidHexMarketQuery } from "./identity";
export { asMarket, maps, volume24h, getPairGraph, getPairPassport, getMarketPassport } from "./queries-local";
const query = (values:Record<string,unknown>) => new URLSearchParams(Object.entries(values).filter(([,v])=>v!==null&&v!==undefined).map(([k,v])=>[k,String(v)])).toString();
const marketPath=(chainId:number,venueId:string,poolId:string)=>`markets/${chainId}/${encodeURIComponent(venueId)}/${encodeURIComponent(poolId)}`;
function hostedDiscovery(): boolean {
  return hostedEnvironment() || oracleConfigured();
}

/** Fail closed before Prisma/pg when local Discovery storage is unset. */
function requireLocalDiscoveryDatabaseUrl(): void {
  if (process.env.DISCOVERY_DATABASE_URL?.trim()) return;
  throw new Error("DISCOVERY_DATABASE_URL is not configured.");
}

async function readDiscovery<T>(path: string, localRead: () => Promise<T>): Promise<T> {
  // Hosted Preview never opens Discovery Postgres. A missing oracle URL fails the HTTPS read.
  if (hostedEnvironment() || oracleConfigured()) return oracleRead<T>(path);
  // Local path: refuse missing URL before Prisma adapter / socket work.
  requireLocalDiscoveryDatabaseUrl();
  return localRead();
}
export async function listDiscoveryMarkets(params:Parameters<typeof local.listDiscoveryMarkets>[0]):Promise<TerminalMarketsPage> {
  // `neu` is the explicit new=1 filter and is forwarded as `new` only (it used to leak as `neu=true`).
  // `sort` and `board` are never forwarded. Volume/Trending/Gainers/Losers are ranked only on the local Discovery database.
  const { neu, board, offset, minLiquidityUsd, maxAgeHours, bounds, ...rest } = params;
  void offset;
  const rankedBoard = isTerminalBoard(board) ? board : null;
  if (typeof rest.q === "string" && invalidHexMarketQuery(rest.q)) {
    return { ...emptyTerminalPage(rankedBoard, rankedBoard ? "ranked" : "unranked", null), queryStatus: "invalid_address" as const };
  }
  const localFilters = Boolean(minLiquidityUsd || (maxAgeHours != null && maxAgeHours > 0) || catalogBoundsActive(bounds));
  if (hostedDiscovery() && (rankedBoard === "volume" || rankedBoard === "trending" || rankedBoard === "gainers" || rankedBoard === "losers")) {
    // Hosted Preview cannot rank these boards. Still return the newest-first catalog so the
    // screener stays a dense market table (honest `ranking: "unavailable"`), not an empty essay page.
    const page = await readDiscovery(`markets?${query({ ...rest })}`, () => local.listDiscoveryMarkets({ ...params, neu: false }));
    return {
      ...page,
      nextOffset: null,
      board: rankedBoard,
      ranking: "unavailable",
      rankingReason: TERMINAL_RANKING_HOSTED_REASON,
    };
  }
  if (hostedDiscovery() && localFilters) {
    return emptyTerminalPage(rankedBoard, "unavailable", TERMINAL_FILTER_HOSTED_REASON);
  }
  if (!hostedDiscovery() && rankedBoard) {
    requireLocalDiscoveryDatabaseUrl();
    return listTerminalBoard({ ...params, board: rankedBoard, neu: Boolean(neu || rankedBoard === "new") });
  }
  const newest = Boolean(neu || rankedBoard === "new");
  const page = await readDiscovery(`markets?${query({...rest,new:newest?1:undefined})}`, () => local.listDiscoveryMarkets({ ...params, neu: newest }));
  return {
    ...page,
    nextOffset: null,
    board: rankedBoard,
    ranking: rankedBoard === "new" ? "ranked" : "unranked",
    rankingReason: null,
  };
}
export async function getDiscoveryMarket(...args:Parameters<typeof local.getDiscoveryMarket>):Promise<Awaited<ReturnType<typeof local.getDiscoveryMarket>>> {
  return readDiscovery(marketPath(...args), () => local.getDiscoveryMarket(...args));
}
export async function getDiscoverySwaps(...args:Parameters<typeof local.getDiscoverySwaps>):Promise<Awaited<ReturnType<typeof local.getDiscoverySwaps>>> {
  return readDiscovery(`${marketPath(args[0],args[1],args[2])}/swaps?${query({cursor:args[3],limit:args[4],minUsd:args[5]})}`, () => local.getDiscoverySwaps(...args));
}
export async function getDiscoveryCandles(...args:Parameters<typeof local.getDiscoveryCandles>):Promise<Awaited<ReturnType<typeof local.getDiscoveryCandles>>> {
  // The hosted discovery API stores 1h, not 6h, and would otherwise coerce an unknown interval.
  // Local reads roll 6h from stored 1h rows inside queries-local.
  if (args[3] === "6h" && (hostedEnvironment() || oracleConfigured())) return remoteSixHourCandles(args[0], args[1], args[2], args[4]);
  return readDiscovery(`${marketPath(args[0],args[1],args[2])}/candles?${query({interval:args[3],limit:args[4]})}`, () => local.getDiscoveryCandles(...args));
}

async function remoteSixHourCandles(chainId: number, venueId: string, poolId: string, limit = 400): Promise<Awaited<ReturnType<typeof local.getDiscoveryCandles>>> {
  const take = Math.min(Math.max(limit, 1), 1000);
  const hourlyLimit = Math.min(1000, take * 6);
  const hourly = await oracleRead<{
    completeness?: "canonical" | "incomplete" | "unverified" | "expired";
    history?: string;
    retentionHours?: number | null;
    candles?: HourlyCandleInput[];
  }>(`${marketPath(chainId, venueId, poolId)}/candles?${query({ interval: "1h", limit: hourlyLimit })}`);
  const rows = Array.isArray(hourly.candles) ? hourly.candles : [];
  const oldest = rows.reduce<number | null>((min, candle) => {
    const time = Date.parse(candle.t);
    if (!Number.isFinite(time)) return min;
    return min == null || time < min ? time : min;
  }, null);
  const omitBucket = rows.length >= hourlyLimit && oldest != null ? sixHourOpenMs(oldest) : null;
  const candles = rollupHourlyCandles(rows, { omitBucket }).slice(-take);
  return {
    interval: "6h",
    history: "partial-indexed" as const,
    completeness: hourly.completeness === "canonical" || hourly.completeness === "incomplete" || hourly.completeness === "expired" ? hourly.completeness : "unverified",
    firstOpenTime: candles[0]?.t ?? null,
    lastOpenTime: candles.at(-1)?.t ?? null,
    retentionHours: typeof hourly.retentionHours === "number" ? hourly.retentionHours : null,
    candles,
  };
}
export async function getDiscoveryAsset(...args:Parameters<typeof local.getDiscoveryAsset>):Promise<Awaited<ReturnType<typeof local.getDiscoveryAsset>>> {
  return readDiscovery(`assets/${encodeURIComponent(args[1])}`, () => local.getDiscoveryAsset(...args));
}
export async function searchDiscoveryApi(...args:Parameters<typeof local.searchDiscoveryApi>):Promise<Awaited<ReturnType<typeof local.searchDiscoveryApi>>> {
  const q = typeof args[0] === "string" ? args[0] : "";
  const remote = hostedEnvironment() || oracleConfigured();
  const invalid = typeof args[0] === "string" && invalidHexMarketQuery(args[0]);
  const payload = invalid || args[2]?.index
    ? await local.searchDiscoveryApi(...args)
    : await readDiscovery(`search?${query({q:args[0]})}`, () => local.searchDiscoveryApi(...args));
  // Hosted search fills identity on this dApp after the remote catalog read.
  // Local search already attaches identity. withSearchIdentity reuses it.
  if (remote || (payload && typeof payload === "object" && !("identity" in payload))) {
    return withSearchIdentity(q, args[1], payload, args[2]);
  }
  return payload;
}
export async function discoveryStatus():Promise<Awaited<ReturnType<typeof local.discoveryStatus>>> {
  return readDiscovery("status", () => local.discoveryStatus());
}
