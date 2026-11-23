import * as local from "./queries-local";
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
  return process.env.VERCEL === "1" || oracleConfigured();
}

/** Fail closed before Prisma/pg when local Discovery storage is unset. */
function requireLocalDiscoveryDatabaseUrl(): void {
  if (process.env.DISCOVERY_DATABASE_URL?.trim()) return;
  throw new Error("DISCOVERY_DATABASE_URL is not configured.");
}

async function readDiscovery<T>(path: string, localRead: () => Promise<T>): Promise<T> {
  // Hosted Preview never opens Discovery Postgres. A missing oracle URL fails the HTTPS read.
  if (process.env.VERCEL === "1") return oracleRead<T>(path);
  if (oracleConfigured()) return oracleRead<T>(path);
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
  return readDiscovery(`${marketPath(args[0],args[1],args[2])}/candles?${query({interval:args[3],limit:args[4]})}`, () => local.getDiscoveryCandles(...args));
}
export async function getDiscoveryAsset(...args:Parameters<typeof local.getDiscoveryAsset>):Promise<Awaited<ReturnType<typeof local.getDiscoveryAsset>>> {
  return readDiscovery(`assets/${encodeURIComponent(args[1])}`, () => local.getDiscoveryAsset(...args));
}
export async function searchDiscoveryApi(...args:Parameters<typeof local.searchDiscoveryApi>):Promise<Awaited<ReturnType<typeof local.searchDiscoveryApi>>> {
  if (typeof args[0] === "string" && invalidHexMarketQuery(args[0])) {
    return { assets: [], markets: [], queryStatus: "invalid_address" };
  }
  return readDiscovery(`search?${query({q:args[0]})}`, () => local.searchDiscoveryApi(...args));
}
export async function discoveryStatus():Promise<Awaited<ReturnType<typeof local.discoveryStatus>>> {
  return readDiscovery("status", () => local.discoveryStatus());
}
