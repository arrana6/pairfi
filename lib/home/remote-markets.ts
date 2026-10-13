import { z } from "zod";
import { Prisma } from "@/lib/generated/prisma/client";
import { oracleRead } from "@/lib/discovery/remote";
import { readNativeJson } from "@/lib/native-api";
import { fillFromMarketSummaries } from "./native-display";
import type { NativeRankRow } from "./catalog-query";
import type { HomeMarketRow, HomeMarketsResult } from "./markets";
import type { HomeBoard, HomeVenue } from "./ranking";

// The existing Discovery federation endpoint accepts at most 200 ranking rows.
// Reject overflow or incomplete enumeration rather than presenting a partial catalog.
const FEDERATION_LIMIT = 200;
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
  const rows: HomeMarketRow[] = [];
  const ids = new Set<string>();
  let offset = 0;
  let count: number | undefined;
  do {
    const page = nativePage.parse(await readNativeJson(`/api/home/markets?venue=pairfi&offset=${offset}&limit=50`, previewHost));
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
  const score = (row: HomeMarketRow) => {
    const age = row.lastTradeAt === null ? Infinity : now - Date.parse(row.lastTradeAt);
    const boost = age >= 0 && age < 3_600_000 ? 100 : age >= 0 && age < 86_400_000 ? 10 : 0;
    // Existing native federation has no trades24h input. Do not substitute lifetime trades.
    return new Prisma.Decimal(row.volume24hUsd ?? 0).plus(boost).toFixed();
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
  let nativeError: string | null = null;
  let discoveryError: string | null = null;
  let rows: HomeMarketRow[] = [];
  if (input.native) {
    try { rows = await nativeCatalog(previewHost); }
    catch { nativeError = "PairFi markets unavailable"; }
  }
  const byId = new Map(rows.map(row => [row.id, row]));
  if (input.discovery) {
    try {
      const nativeRows: NativeRankRow[] = rows.map(row => {
        // The deployed federation schema requires these fields. Unknowns cannot
        // be sent as zero. Preserve native rows in the explicit partial fallback.
        if (row.volume24hUsd === null || row.trades === null) throw new Error("Native ranking unavailable");
        return { id: row.id.slice("pairfi:".length), volume: row.volume24hUsd, liquidity: row.liquidityUsd,
          created: row.createdAt, last: row.lastTradeAt, trades: row.trades };
      });
      const result = await oracleRead<HomeMarketsResult>("home", { board, venue, offset, limit, nativeRows });
      if (!Array.isArray(result.markets) || result.nativeError || result.discoveryError) throw new Error("Catalog unavailable");
      const markets = result.markets.map(row => {
        if (row.source === "discovery") return row;
        const native = byId.get(row.id);
        if (!native) throw new Error("Native hydration unavailable");
        return native;
      });
      return { ...result, board, venue, nativeError, markets: await fillFromMarketSummaries(markets, previewHost) };
    } catch {
      discoveryError = "Combined discovery ranking temporarily unavailable";
    }
  }
  const page = nativePageRows(rows, board, venue, offset, limit, Date.now());
  return {
    markets: await fillFromMarketSummaries(page.rows, previewHost),
    count: nativeError || discoveryError ? null : page.count,
    nextOffset: offset + page.rows.length < page.count ? offset + page.rows.length : null,
    pairFiCount: page.count, discoveryCount: discoveryError ? null : 0,
    nativeError, discoveryError, board, venue,
  };
}
