/* eslint-disable @typescript-eslint/no-explicit-any -- Fixtures intentionally exercise untrusted and malformed IO boundaries. */
// Deterministic in-memory boundary. Production list/filter/pagination code runs unchanged.
export const creatorA = `0x${"a".repeat(40)}`;
export const creatorB = `0x${"b".repeat(40)}`;
const decimal = (value: number) => ({ toFixed: () => String(value), toString: () => String(value) });
export const rows = Array.from({ length: 640 }, (_, i) => ({
  pairId: `0x${i.toString(16).padStart(64, "0")}`, creator: i >= 580 && i < 620 ? creatorA : creatorB,
  hidden: i >= 630, isPrimary: i % 2 === 0,
  createdAt: new Date("2026-10-01T00:00:00Z"), lastTradeAt: null,
  base: { address: `0x${"c".repeat(40)}`, symbol: `TOKEN${i}`, name: `Token ${i}` },
  quote: { address: `0x${"d".repeat(40)}`, symbol: i >= 580 ? "RWA" : "USD", name: "Quote", type: i >= 580 ? "RWA" : "STABLECOIN", decimals: 18, priceUsd: decimal(1) },
  status: i % 2 ? "GRADUATED" : "ACTIVE_CURVE", priceUsd: decimal(1), priceQuote: decimal(1), volume24hUsd: decimal(0), liquidityUsd: decimal(2), realQuoteReserve: decimal(2e18), tradeCount: 0,
}));
export const calls: Array<{ method: string; args: any }> = [];
export let registryMode = "healthy";
export function setRegistry(mode: string) { registryMode = mode; }
const select = (where: any) => rows.filter(r => r.hidden === where.hidden && (!where.creator || where.creator === r.creator) && (!where.quote || where.quote.type === r.quote.type));
export const prisma = {
  pair: {
    count: async (args: any) => { calls.push({ method: "count", args }); return select(args.where).length; },
    findMany: async (args: any) => { calls.push({ method: "findMany", args }); return select(args.where).sort((a,b) => b.createdAt.getTime()-a.createdAt.getTime() || a.pairId.localeCompare(b.pairId)).slice(args.skip,args.skip+args.take); },
  },
  trade: { groupBy: async () => [] },
  narrative: { findUnique: async ({where}: any) => { if (registryMode === "outage") throw new Error("Fixture outage"); return where.slug === "registered-new" ? { slug: where.slug, name: "Registered New" } : null; } },
};
