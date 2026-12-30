import { z } from "zod";
import { nativeApiBase, nativeGet } from "../native-catalog";
import { oracleRead } from "@/lib/discovery/remote";
import type { PoolObservation } from "@/lib/agents/observations/types";
import type { IntelligenceHistory } from "@/lib/intel/terminal/types";
import { ReportError, timestampSchema, addressSchema } from "@/lib/intel/report-contract";
import { parseSource, source, sourceRead } from "./report-sources";

const number = z.number().int().nonnegative();
const decimal = z.string().regex(/^\d+(?:\.\d+)?$/).nullable();
const candleSchema = z.object({ t: timestampSchema, o: decimal, c: decimal, oUsd: decimal.optional(), cUsd: decimal, v: decimal, liq: decimal.optional(), volumeQuote: decimal.optional(), n: number, buyCount: number.optional(), sellCount: number.optional() });
const tradeSchema = z.object({ id: z.string().optional(), marketId: z.string().optional(), pairId: z.string().optional(), chainId: z.number().optional(), timestamp: timestampSchema, txHash: z.string(), blockNumber: z.string().regex(/^\d+$/).optional(), blockHash: z.string().optional(), logIndex: number.nullable().optional(), trader: z.string().transform(s => s.toLowerCase()).pipe(addressSchema).nullable().optional(), wallet: z.string().transform(s => s.toLowerCase()).pipe(addressSchema).nullable().optional(), side: z.enum(["BUY", "SELL", "UNKNOWN"]) });

/** Reuses the existing chart/history interpretation; all remote rows are checked before calculation. */
export async function loadApiHistory(pool: PoolObservation, now: Date, previewHost: string, signal?: AbortSignal): Promise<IntelligenceHistory> {
  const native = pool.chainId === 46630;
  const key = `${pool.chainId}:${pool.venue}:${pool.poolId}`;
  const history: IntelligenceHistory = { candles: [], snapshots: [], trades: [], tradeCoverage: null, limitations: [], publicSources: [] };
  const nativeBase = nativeApiBase();
  const read = (suffix: string) => sourceRead(() => native
    ? nativeBase ? nativeGet(nativeBase, `/api/pairs/${pool.poolId}/${suffix}`, previewHost, process.env, signal) : Promise.reject(new ReportError(503, "SOURCE_UNAVAILABLE"))
    : oracleRead(`markets/${pool.chainId}/${pool.venue}/${pool.poolId}/${suffix}`, undefined, signal));
  const results = await Promise.allSettled([
    read(native ? "chart?bucket=5m&limit=61" : "candles?interval=5m&limit=61"),
    read(native ? "chart?bucket=1h&limit=121" : "candles?interval=1h&limit=121"),
    read(native ? "trades?limit=500" : "swaps?limit=50"),
  ]);
  for (const [index, result] of results.entries()) {
    const id = `${key}:${index === 2 ? "trades" : index === 0 ? "candles-5m" : "candles-1h"}`;
    if (result.status === "rejected") {
      if (result.reason instanceof ReportError && result.reason.status === 502) throw result.reason;
      history.publicSources!.push(source(id, "unavailable", now, { reason: "History source unavailable.", completeness: "unavailable" }));
      history.limitations.push(`${id} unavailable.`); continue;
    }
    if (native) parseSource(z.object({ meta: z.object({ chainId: z.literal(46630) }) }), result.value);
    if (index < 2) {
      const payload = parseSource(z.object({ candles: z.array(candleSchema).max(1000), history: z.string() }), result.value);
      const intervalMs = index === 0 ? 300_000 : 3_600_000;
      const completeness = native && payload.history === "complete" ? "complete" : "partial";
      for (const row of payload.candles) {
        const rowId = `${key}:${index}:${row.t}`;
        history.candles.push({ id: rowId, timestamp: row.t, source: native ? "PriceSnapshot" : "DiscoveredCandle", completeness, intervalMs, openUsd: row.oUsd ?? null, closeUsd: row.cUsd, openQuote: row.o, closeQuote: row.c, volumeQuote: native ? null : row.volumeQuote ?? null, volumeUsd: native ? row.v : null, transactions: row.n, buys: native ? null : row.buyCount ?? null, sells: native ? null : row.sellCount ?? null });
        if (native) history.snapshots.push({ id: rowId, timestamp: new Date(Date.parse(row.t) + intervalMs).toISOString(), source: "PriceSnapshot.close", completeness, priceUsd: row.cUsd && Number(row.cUsd) > 0 ? row.cUsd : null, liquidityUsd: row.liq && Number(row.liq) > 0 ? row.liq : null });
      }
      history.publicSources!.push(source(id, completeness === "complete" ? "available" : "partial", now, { sourceTimestamp: payload.candles.map(r => r.t).sort().at(-1) ?? null, completeness, truncated: payload.candles.length >= (index === 0 ? 61 : 121), reason: "Bounded candles; missing buckets are not zero. Discovery USD volume is not certified." }));
    } else {
      const payload = native ? parseSource(z.object({ trades: z.array(tradeSchema).max(500) }), result.value) : parseSource(z.object({ swaps: z.array(tradeSchema).max(50), nextCursor: z.string().nullable() }), result.value);
      const rows = "trades" in payload ? payload.trades : payload.swaps;
      for (const row of rows) {
        if ((row.chainId !== undefined && row.chainId !== pool.chainId) || (row.marketId !== undefined && row.marketId !== key) || (row.pairId !== undefined && row.pairId !== pool.poolId)) throw new ReportError(502, "INVALID_REPORT");
        // A missing log index cannot safely establish event identity.
        if (row.logIndex == null) continue;
        history.trades.push({ id: row.id ?? `${row.txHash}:${row.logIndex}`, timestamp: row.timestamp, source: native ? "Trade" : "DiscoveredSwap", completeness: "partial", txHash: row.txHash, blockNumber: row.blockNumber, blockHash: row.blockHash, logIndex: row.logIndex, trader: (native ? row.wallet : row.trader) ?? null, side: row.side });
      }
      history.publicSources!.push(source(id, "partial", now, { sourceTimestamp: rows.map(r => r.timestamp).sort().at(-1) ?? null, completeness: "partial", truncated: rows.length >= (native ? 500 : 50) || ("nextCursor" in payload && payload.nextCursor !== null), reason: "Bounded trade sample does not certify a complete window or no activity." }));
    }
  }
  history.limitations.push("Historical totals and comparisons require covered intervals. Missing history is unavailable.");
  return history;
}
