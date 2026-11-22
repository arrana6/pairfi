import { z } from "zod";
import { nativeApiBase, nativeGet, NativeReadError, type NativeMarketFact } from "../native-catalog";
import { oracleRead, DiscoveryReadError } from "@/lib/discovery/remote";
import { assetsFromPools, poolsFromNativeMarkets } from "@/lib/agents/observations/normalize";
import { emptyObservationCatalog } from "@/lib/agents/observations/service";
import type { ObservationCatalog, ObservationLoadInput, ObservationPoolInput } from "@/lib/agents/observations/types";
import { addressSchema, timestampSchema, parseReportRequest, ReportError, type ReportSource } from "@/lib/intel/report-contract";

const address = z.string().transform(s => s.toLowerCase()).pipe(addressSchema);
const decimal = z.string().regex(/^\d+(?:\.\d+)?$/).nullable();
const date = timestampSchema.nullable();
const symbol = z.string().max(200).nullable();
const assetSchema = z.object({ address, symbol: symbol.optional(), name: symbol.optional(), chainId: z.number().optional(), normalizedAddress: address.optional() });
const nativeMarket = z.object({ pairId: z.string().regex(/^0x[\da-fA-F]{64}$/).transform(s => s.toLowerCase()), chainId: z.number().optional(), base: assetSchema, quote: assetSchema, priceQuote: decimal.optional(), priceUsd: decimal, liquidityUsd: decimal, volume24hUsd: decimal, tradeCount: z.number().int().nonnegative().nullable(), buyCount: z.number().int().nonnegative().nullable(), sellCount: z.number().int().nonnegative().nullable(), createdAt: date, lastTradeAt: date, status: z.string(), isPrimary: z.boolean().optional(), creator: address.optional(), txHash: z.string().nullable().optional() });
const nativeMeta = z.object({ chainId: z.literal(46630), generatedAt: timestampSchema.optional() });
const discoveryMarket = z.object({ chainId: z.literal(4663), venueId: z.enum(["uniswap-v2", "uniswap-v3", "uniswap-v4"]), marketKey: z.string(), poolId: z.string().transform(s => s.toLowerCase()), poolAddress: address.nullable(), base: assetSchema.extend({ chainId: z.literal(4663) }), quote: assetSchema.extend({ chainId: z.literal(4663) }), priceQuote: decimal, priceUsd: decimal, liquidityUsd: decimal, volume24hUsd: decimal, volume24hQuote: decimal, tradeCount: z.number().int().nonnegative(), trades24h: z.number().int().nonnegative().nullable(), buys24h: z.number().int().nonnegative().nullable(), sells24h: z.number().int().nonnegative().nullable(), metricsCoverage: z.enum(["complete", "incomplete"]), metricsAsOf: date, lastSwapAt: date, createdAt: timestampSchema });
export function parseSource<T>(schema: z.ZodType<T>, payload: unknown): T {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new ReportError(502, "INVALID_REPORT");
  return parsed.data;
}
export function source(id: string, status: ReportSource["status"], _now: Date, overrides: Partial<ReportSource> = {}): ReportSource {
  return { id, status, sourceTimestamp: null, retrievedAt: new Date().toISOString(), completeness: "unknown", gaps: [], truncated: false, watermarks: [], reason: null, ...overrides };
}
export async function sourceRead<T>(read: () => Promise<T>, exact = false): Promise<T> {
  try { return await read(); }
  catch (error) {
    if (error instanceof ReportError) throw error;
    if (error instanceof SyntaxError) throw new ReportError(502, "INVALID_REPORT");
    if (exact && (error instanceof NativeReadError || error instanceof DiscoveryReadError) && error.status === 404) throw new ReportError(404, "MARKET_NOT_FOUND");
    throw new ReportError(503, "SOURCE_UNAVAILABLE");
  }
}

/** API-only public catalog. Exact reads do not depend on a capped catalog and never use stored pools as a fallback. */
export async function loadApiMarketCatalog(input: ObservationLoadInput): Promise<ObservationCatalog> {
  const query = new URLSearchParams();
  if (input.venue) query.set("venue", input.venue);
  if (input.poolId) query.set("poolId", input.poolId);
  const request = parseReportRequest(String(input.chainId), input.token ?? "", query);
  const now = new Date(), catalog = emptyObservationCatalog(now, 4663, 46630);
  let truncated = false;
  const sources: ReportSource[] = [source(request.chainId === 46630 ? "discovery" : "native", "not_applicable", now)];
  if (request.chainId === 46630) {
    const base = nativeApiBase();
    if (!base) throw new ReportError(503, "SOURCE_UNAVAILABLE");
    const payload = await sourceRead(() => nativeGet(base, request.poolId ? `/api/markets/${request.poolId}` : "/api/markets?limit=200", input.previewHost ?? "", process.env, input.signal), Boolean(request.poolId));
    const rows = request.poolId
      ? [parseSource(z.object({ meta: nativeMeta, market: nativeMarket }), payload).market]
      : parseSource(z.object({ meta: nativeMeta, markets: z.array(nativeMarket).max(200) }), payload).markets;
    const pairs: NativeMarketFact[] = [];
    for (const row of rows) {
      if ((row.chainId !== undefined && row.chainId !== 46630) || (row.base.chainId !== undefined && row.base.chainId !== 46630) || (row.quote.chainId !== undefined && row.quote.chainId !== 46630)) throw new ReportError(502, "INVALID_REPORT");
      if (row.base.address === row.quote.address) throw new ReportError(502, "INVALID_REPORT");
      const member = [row.base.address, row.quote.address].includes(request.token);
      if (request.poolId && row.pairId !== request.poolId) throw new ReportError(502, "INVALID_REPORT");
      if (request.poolId && !member) throw new ReportError(400, "INVALID_IDENTITY");
      if (!member) continue;
      pairs.push({ pairId: row.pairId, baseToken: row.base.address, quoteAsset: row.quote.address, baseSymbol: row.base.symbol ?? "", quoteSymbol: row.quote.symbol ?? "", priceQuote: row.priceQuote ?? null, priceUsd: row.priceUsd, liquidityUsd: row.liquidityUsd, volume24hUsd: row.volume24hUsd, tradeCount: row.tradeCount, buyCount: row.buyCount, sellCount: row.sellCount, createdAt: row.createdAt, lastTradeAt: row.lastTradeAt, creator: row.creator ?? "", txHash: row.txHash ?? null, isPrimary: row.isPrimary ?? false, status: row.status, launchPriceUsd: null });
    }
    catalog.pools = poolsFromNativeMarkets(pairs, 46630).map(pool => ({ ...pool, observedAt: pool.observedAt ?? "", metadata: { ...pool.metadata, metricsCoverage: "incomplete" } }));
    truncated = !request.poolId; // Native catalog does not certify an exhaustive asset inventory.
    sources.push(source("native", "partial", now, { truncated, completeness: "partial", sourceTimestamp: pairs.map(p => p.lastTradeAt).filter((s): s is string => s !== null).sort()[0] ?? null, reason: "Native metrics have no continuous coverage certificate; lifetime counts are not window totals." }));
    catalog.availability.native = "available";
  } else {
    if (!process.env.PAIRFI_DISCOVERY_API_URL || !process.env.PAIRFI_DISCOVERY_API_TOKEN) throw new ReportError(503, "SOURCE_UNAVAILABLE");
    let rows: z.infer<typeof discoveryMarket>[];
    if (request.poolId) {
      rows = [parseSource(z.object({ market: discoveryMarket }), await sourceRead(() => oracleRead(`markets/4663/${request.venue}/${request.poolId}`, undefined, input.signal), true)).market];
    } else {
      const payload = parseSource(z.object({ asset: assetSchema.extend({ chainId: z.literal(4663) }), markets: z.array(discoveryMarket).max(50), marketCount: z.number().int().nonnegative(), truncated: z.boolean() }), await sourceRead(() => oracleRead(`assets/${request.token}`, undefined, input.signal)));
      if (payload.asset.address !== request.token || (payload.asset.normalizedAddress && payload.asset.normalizedAddress !== request.token) || payload.marketCount < payload.markets.length) throw new ReportError(502, "INVALID_REPORT");
      rows = payload.markets; truncated = payload.truncated || payload.marketCount > rows.length;
    }
    catalog.pools = rows.map(row => {
      try { parseReportRequest("4663", request.token, new URLSearchParams({ venue: row.venueId, poolId: row.poolId, marketKey: row.marketKey })); } catch { throw new ReportError(502, "INVALID_REPORT"); }
      if (![row.base.address, row.quote.address].includes(request.token)) throw new ReportError(request.poolId ? 400 : 502, request.poolId ? "INVALID_IDENTITY" : "INVALID_REPORT");
      if ((request.marketKey && row.marketKey !== request.marketKey) || (row.base.normalizedAddress && row.base.normalizedAddress !== row.base.address) || (row.quote.normalizedAddress && row.quote.normalizedAddress !== row.quote.address)) throw new ReportError(502, "INVALID_REPORT");
      if (row.base.address === row.quote.address || ((row.venueId === "uniswap-v2" || row.venueId === "uniswap-v3") && row.poolAddress !== row.poolId)) throw new ReportError(502, "INVALID_REPORT");
      return { chainId: 4663, venue: row.venueId, poolId: row.poolId, poolAddress: row.venueId === "uniswap-v4" ? null : row.poolAddress,
        sourceType: row.venueId === "uniswap-v4" ? "ROBINHOOD_V4" : row.venueId === "uniswap-v3" ? "ROBINHOOD_V3" : "ROBINHOOD_V2", baseToken: row.base.address, quoteToken: row.quote.address, baseSymbol: row.base.symbol ?? null, quoteSymbol: row.quote.symbol ?? null,
        price: row.priceQuote, priceUsd: row.priceUsd, volumeUsd: row.volume24hUsd, liquidityUsd: row.venueId === "uniswap-v3" ? null : row.liquidityUsd, trades: row.trades24h, observedAt: row.metricsAsOf ?? row.lastSwapAt ?? row.createdAt, poolCreatedAt: row.createdAt, lastActivityAt: row.lastSwapAt,
        metadata: { metricsCoverage: row.metricsCoverage, metricsAsOf: row.metricsAsOf, volume24hQuote: row.volume24hQuote, buyCount: row.buys24h, sellCount: row.sells24h, trades24h: row.trades24h, countWindow: "24h" } } satisfies ObservationPoolInput;
    });
    sources.push(source("discovery", rows.some(r => r.metricsCoverage !== "complete") ? "partial" : "available", now, { completeness: rows.every(r => r.metricsCoverage === "complete") ? "complete" : "partial", truncated, sourceTimestamp: rows.map(r => r.metricsAsOf).filter((s): s is string => s !== null).sort()[0] ?? null }));
    const status = await sourceRead(() => oracleRead("status", undefined, input.signal)).then(payload => parseSource(z.object({ chainId: z.literal(4663), checkpoints: z.array(z.object({ venueId: z.string(), lastBlock: z.string().regex(/^\d+$/), updatedAt: timestampSchema })).max(200) }), payload)).catch(error => { if (error instanceof ReportError && error.status === 502) throw error; return null; });
    sources.push(source("discovery-watermarks", status ? "available" : "unavailable", now, { reason: "Discovery checkpoints do not certify individual history windows.", watermarks: status?.checkpoints.map(c => ({ name: c.venueId, blockNumber: c.lastBlock, blockHash: null, timestamp: c.updatedAt })) ?? [] }));
    catalog.availability.discovery = "available";
  }
  catalog.assets = assetsFromPools(catalog.pools);
  catalog.publicEvidence = { sources, truncated };
  return catalog;
}
