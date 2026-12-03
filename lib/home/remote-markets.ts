import { z } from "zod";
import { Prisma } from "@/lib/generated/prisma/client";
import { oracleRead } from "@/lib/discovery/remote";
import { nativeApiProxyConfigured, readNativeJson } from "@/lib/native-api";
import type { NativeRankRow } from "./catalog-query";
import type { HomeMarketRow, HomeMarketsResult } from "./markets";
import { discoveryPoolAddressLength, parseHomeBoard, type HomeBoard, type HomeVenue } from "./ranking";

// The existing Discovery federation endpoint accepts at most 200 ranking rows.
// Reject overflow or incomplete enumeration rather than presenting a partial catalog.
const FEDERATION_LIMIT = 200;
export const NATIVE_CATALOG_TIMEOUT_MS = 4500;
/** Shown when this deployment has no native 46630 API. Discovery 4663 rows are never substituted. */
export const NATIVE_46630_UNAVAILABLE = "Native chain 46630 markets are not connected in this Preview.";
const COMBINED_RANKING_UNAVAILABLE = "Combined ranking unavailable; showing available markets from each source.";

// Share only pending public reads in this server instance. Settled successes and
// failures are removed immediately: a reload always gets a new source snapshot.
const pending = new Map<string, Promise<unknown>>();
function inFlight<T>(key: string, read: () => Promise<T>): Promise<T> {
  const existing = pending.get(key);
  if (existing) return existing as Promise<T>;
  const promise = read();
  if (pending.size < 64) {
    pending.set(key, promise);
    const clear = () => { if (pending.get(key) === promise) pending.delete(key); };
    void promise.then(clear, clear);
  }
  return promise;
}
const decimal = z.string().regex(/^\d+(\.\d+)?$/).max(100);
const timestamp = z.iso.datetime();
const asset = z.object({ address: z.string().regex(/^0x[\da-fA-F]{40}$/), symbol: z.string(), name: z.string().nullable() }).passthrough();
const nativeRow = z.object({
  id: z.string().regex(/^pairfi:0x[\da-fA-F]{64}$/), source: z.literal("pairfi"),
  href: z.string(), pair: z.string(), base: asset, quote: asset,
  priceUsd: decimal.nullish().transform(v => v ?? null), priceQuote: decimal.nullish().transform(v => v ?? null),
  change24hPct: z.string().nullable().optional().transform(v => v ?? null),
  liquidityUsd: decimal.nullish().transform(v => v ?? null), volume24hUsd: decimal.nullish().transform(v => v ?? null),
  trades: z.number().int().nonnegative().nullish().transform(v => v ?? null),
  trades24h: z.number().int().nonnegative().nullish().transform(v => v ?? null),
  metricsCoverage: z.enum(["complete", "incomplete"]), metricsAsOf: timestamp.nullish().transform(v => v ?? null),
  createdAt: timestamp, lastTradeAt: timestamp.nullish().transform(v => v ?? null),
  venueId: z.literal("pairfi-native"), venueLabel: z.string(), classification: z.literal("PAIRFI_NATIVE"),
  chainId: z.literal(46630), chainLabel: z.string(), native: z.literal(true), tradingEnabled: z.boolean(),
  status: z.string().optional(), statusLabel: z.string().optional(),
}).passthrough().refine(row => row.href === `/pairs/${row.id.slice("pairfi:".length)}`);
const nativePage = z.object({
  markets: z.array(nativeRow).max(50), pairFiCount: z.number().int().nonnegative(),
  nextOffset: z.number().int().nonnegative().nullable(), nativeError: z.null(),
});

async function nativeCatalog(previewHost: string): Promise<HomeMarketRow[]> {
  // All pages share one budget, including response bodies. No per-page reset.
  const signal = AbortSignal.timeout(NATIVE_CATALOG_TIMEOUT_MS);
  const rows: HomeMarketRow[] = [];
  const ids = new Set<string>();
  let offset = 0;
  let count: number | undefined;
  do {
    signal.throwIfAborted();
    const page = nativePage.parse(await readNativeJson(`/api/home/markets?offset=${offset}&limit=50`, previewHost, signal));
    count ??= page.pairFiCount;
    if (count !== page.pairFiCount || count > FEDERATION_LIMIT) throw new Error("Native catalog changed or exceeds federation limit");
    for (const row of page.markets) {
      if (ids.has(row.id.toLowerCase())) throw new Error("Duplicate native market");
      ids.add(row.id.toLowerCase());
      rows.push(row);
    }
    if (rows.length > count) throw new Error("Native catalog count mismatch");
    if (page.nextOffset === null) {
      if (rows.length !== count) throw new Error("Incomplete native catalog");
      return rows;
    }
    if (!page.markets.length || page.nextOffset !== offset + page.markets.length || rows.length >= count) {
      throw new Error("Invalid native pagination");
    }
    offset = page.nextOffset;
  } while (offset < FEDERATION_LIMIT);
  throw new Error("Incomplete native catalog");
}

/** Match homeCatalogQuery's native ordering, including decimal precision and NULLS LAST. */
function nativePageRows(rows: HomeMarketRow[], board: HomeBoard, venue: HomeVenue, offset: number, limit: number, now: number) {
  const desc = (a: string | number | null, b: string | number | null): number =>
    a === null ? (b === null ? 0 : 1) : b === null ? -1 : new Prisma.Decimal(b).cmp(a);
  const time = (s: string | null) => s === null ? null : Date.parse(s);
  const score = (row: HomeMarketRow): string | null => {
    // Unknown 24h volume is not zero. Those rows sort last instead of taking a fake score.
    if (row.volume24hUsd == null) return null;
    const age = row.lastTradeAt === null ? Infinity : now - Date.parse(row.lastTradeAt);
    const boost = age >= 0 && age < 3_600_000 ? 100 : age >= 0 && age < 86_400_000 ? 10 : 0;
    // Existing native federation has no trades24h input. Do not substitute lifetime trades.
    return new Prisma.Decimal(row.volume24hUsd).plus(boost).toFixed();
  };
  const eligible = rows.filter(row => board !== "new" || Date.parse(row.createdAt) >= now - 7 * 86_400_000);
  eligible.sort((a, b) => {
    const order = board === "trending" ? desc(score(a), score(b)) || desc(time(a.lastTradeAt), time(b.lastTradeAt))
      : board === "volume" ? desc(a.volume24hUsd, b.volume24hUsd)
      : board === "liquidity" ? desc(a.liquidityUsd, b.liquidityUsd)
      : board === "new" || board === "pairfi" || venue === "pairfi" ? desc(time(a.createdAt), time(b.createdAt))
      : desc(time(a.lastTradeAt), time(b.lastTradeAt)) || desc(a.trades, b.trades) || desc(time(a.createdAt), time(b.createdAt));
    return order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
  return { rows: eligible.slice(offset, offset + limit), count: eligible.length };
}

export async function listRemoteHomeMarkets(input: {
  board: HomeBoard; venue: HomeVenue; offset: number; limit: number; previewHost: string;
  native: boolean; discovery: boolean;
}): Promise<HomeMarketsResult> {
  const { board, venue, offset, limit, previewHost } = input;
  const now = Date.now();
  let nativeError: string | null = null;
  let discoveryError: string | null = null;
  const loadNative = async () => {
    if (!input.native) return [];
    if (!nativeApiProxyConfigured()) { nativeError = NATIVE_46630_UNAVAILABLE; return []; }
    try { return await inFlight(`native:${previewHost}`, () => nativeCatalog(previewHost)); }
    catch { nativeError = "DEXOMO markets unavailable"; return []; }
  };
  const loadDiscovery = async (pageOffset: number, nativeRows: NativeRankRow[] = []) => {
    const body = { board, venue, offset: pageOffset, limit, nativeRows };
    try {
      const result = await inFlight(`discovery:${JSON.stringify(body)}`, () => oracleRead<HomeMarketsResult>("home", body));
      if (!Array.isArray(result.markets) || result.nativeError || result.discoveryError ||
        result.markets.length > limit || result.markets.some(row => !row || !["pairfi", "discovery"].includes(row.source)) ||
        result.markets.some(row => row.source === "pairfi" && !nativeRows.some(native => row.id === `pairfi:${native.id}`)) ||
        new Set(result.markets.map(row => row.id?.toLowerCase())).size !== result.markets.length ||
        result.markets.some(row => row.source === "discovery" && !validDiscoveryRow(row)) ||
        (result.nextOffset !== null && result.nextOffset !== pageOffset + result.markets.length)) {
        throw new Error("Invalid discovery page");
      }
      return result;
    } catch {
      discoveryError = "External discovery temporarily unavailable";
      return null;
    }
  };

  // The All board is a native prefix followed by Discovery's ranked stream.
  // Its first page can read both sources independently; no native rank fields
  // (or summary enrichment) are needed. Keep Discovery's own representative
  // ordering: sorting its display rows locally would change the ranking.
  const independent = board === "all" && venue === "all";
  const nativePromise = loadNative();
  const discoveryPromise = input.discovery && (!input.native || (independent && offset === 0))
    ? loadDiscovery(offset) : null;
  const rows = await nativePromise;
  const page = nativePageRows(rows, board, venue, offset, limit, now);
  if (input.discovery && independent) {
    const nativeCount = page.count;
    const discoveryOffset = Math.max(0, offset - nativeCount);
    const result = await (discoveryPromise ?? loadDiscovery(discoveryOffset));
    if (result) {
      const available = limit - page.rows.length;
      const external = result.markets.slice(0, available);
      const markets = [...page.rows, ...external];
      const hasMore = offset + page.rows.length < nativeCount || result.markets.length > available || result.nextOffset !== null;
      return { ...result, markets, pairFiCount: nativeError && nativeCount === 0 ? null : nativeCount, count: nativeError ? null : result.count === null ? null : nativeCount + result.count,
        nextOffset: hasMore ? offset + markets.length : null, nativeError, discoveryError, board, venue };
    }
  } else if (input.discovery) {
    const byId = new Map(rows.map(row => [row.id, row]));
    const rankable = rows.every(row => row.volume24hUsd !== null && row.trades !== null);
    const nativeRows: NativeRankRow[] = rankable ? rows.map(row => ({ id: row.id.slice("pairfi:".length),
      volume: row.volume24hUsd!, liquidity: row.liquidityUsd, created: row.createdAt, last: row.lastTradeAt, trades: row.trades! })) : [];
    const result = await (discoveryPromise ?? loadDiscovery(offset, nativeRows));
    if (result) {
      // Unknown native ranking inputs must never prevent the Discovery read.
      // Without a comparable rank the page is explicitly unranked. Retain both
      // source pages and disable global continuation until ranking recovers.
      if (!rankable) return { ...result, markets: [...page.rows, ...result.markets], count: null, nextOffset: null,
        pairFiCount: nativeError && page.count === 0 ? null : page.count, nativeError, discoveryError, rankingError: result.rankingError ?? COMBINED_RANKING_UNAVAILABLE, board: rankedBoard(result, board), venue };
      let hydrationMissing = false;
      const markets = result.markets.map(row => {
        if (row.source === "discovery") return row;
        const native = byId.get(row.id);
        if (!native) hydrationMissing = true;
        return native;
      }).filter((row): row is HomeMarketRow => Boolean(row));
      if (hydrationMissing) return { ...result, markets: [...page.rows, ...markets.filter(row => row.source === "discovery")], count: null, nextOffset: null,
        pairFiCount: nativeError && page.count === 0 ? null : page.count, nativeError, discoveryError, rankingError: result.rankingError ?? COMBINED_RANKING_UNAVAILABLE, board: rankedBoard(result, board), venue };
      return { ...result, count: nativeError ? null : result.count, pairFiCount: nativeError && result.pairFiCount === 0 ? null : result.pairFiCount, board: rankedBoard(result, board), venue, nativeError, markets };
    }
  }
  return {
    // One authoritative list snapshot. A null change remains null; missing
    // status/freshness is not patched from later per-market requests.
    markets: page.rows,
    count: nativeError || discoveryError ? null : page.count,
    nextOffset: offset + page.rows.length < page.count ? offset + page.rows.length : null,
    pairFiCount: nativeError && page.count === 0 ? null : page.count, discoveryCount: discoveryError ? null : 0,
    nativeError, discoveryError, board, venue,
  };
}

/**
 * When Discovery reports that it could not rank the requested board, it returns its fallback board
 * (for Gainers/Losers: the recency-ordered "all" board) with rankingError. Keep that label so the
 * client never presents recency rows as a performance ranking.
 */
function rankedBoard(result: HomeMarketsResult, requested: HomeBoard): HomeBoard {
  return result.rankingError ? parseHomeBoard(result.board) : requested;
}

function validDiscoveryRow(row: HomeMarketRow): boolean {
  const match = /^discovery:4663:(uniswap-v[234]):(0x[\da-fA-F]+)$/.exec(row.id);
  return !!match && match[2].length === discoveryPoolAddressLength(match[1]) && row.chainId === 4663 &&
    row.venueId === match[1] && row.native === false && row.tradingEnabled === false &&
    row.href === `/discovery/markets/4663/${match[1]}/${match[2]}`;
}
