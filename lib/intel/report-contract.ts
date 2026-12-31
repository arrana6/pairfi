import { z } from "zod";
import { INTEL_WINDOW_MS, INTEL_WINDOWS, type IntelWindowId } from "./constants";

/** Pure public wire contract. This module must never import a storage or provider module. */
export const HOSTED_DYOR_VERSION = "ask-v1" as const;
export const ASK_MAX_QUESTION_LENGTH = 1000;
export const REPORT_TIMEOUT_MS = 12_000;
export const addressSchema = z.string().regex(/^0x[0-9a-f]{40}$/);
export const timestampSchema = z.string().datetime();
const nullableTime = timestampSchema.nullable();
const text = z.string().max(4000);
const texts = z.array(text).max(200);
const availability = z.enum(["available", "partial", "unavailable"]);
const quality = z.enum(["high", "medium", "low", "unavailable"]);
const decimal = z.string().regex(/^-?\d+(?:\.\d+)?$/).max(200);
export const ASK_TOPICS = ["buyers", "sellers", "deployer", "supply", "liquidity", "changes", "markets", "external", "evidence", "accumulation", "concentration", "overview"] as const;
export const freshnessSchema = z.object({ asOf: nullableTime, ageSeconds: z.number().nonnegative().nullable(), status: z.enum(["fresh", "stale", "unknown"]) }).strict();
export const reportMetricSchema = z.object({ value: decimal.nullable(), unit: text, availability, confidence: quality, freshness: freshnessSchema, evidenceIds: texts, reason: text.nullable() }).strict();
const claimSchema = z.object({ text, topic: z.enum(ASK_TOPICS), evidenceIds: texts.min(1), evidenceQuality: quality, qualityReasons: texts.min(1), freshnessDependent: z.boolean() }).strict();
const sectionSchema = z.object({ availability, unavailableReason: text.nullable(), claims: z.array(claimSchema).max(100) }).strict();
export const marketIdentitySchema = z.object({ chainId: z.union([z.literal(4663), z.literal(46630)]), venue: z.enum(["pairfi-native", "uniswap-v2", "uniswap-v3", "uniswap-v4"]), poolId: text, marketKey: text, baseToken: addressSchema, quoteToken: addressSchema, assetSide: z.enum(["base", "quote"]) }).strict();
const sourceSchema = z.object({ id: text, status: z.enum(["available", "partial", "unavailable", "not_applicable", "disabled"]), sourceTimestamp: nullableTime, retrievedAt: timestampSchema, completeness: z.enum(["complete", "partial", "unknown", "unavailable"]), gaps: texts, truncated: z.boolean(), reason: text.nullable(), watermarks: z.array(z.object({ name: text, blockNumber: z.string().regex(/^\d+$/).nullable(), blockHash: z.string().nullable(), timestamp: nullableTime }).strict()).max(200) }).strict();
const evidenceSchema = z.object({ id: text.min(1), sourceType: z.enum(["PAIRFI_INDEX", "ROBINHOOD_RPC", "BLOCKSCOUT", "COINGECKO", "COINMARKETCAP", "PROJECT_WEBSITE", "X", "GITHUB"]), sourceName: text, chainId: z.number().int(), tokenAddress: addressSchema, marketKey: text.nullable(), timestamp: nullableTime, retrievedAt: timestampSchema, txHash: text.nullable(), blockNumber: z.string().nullable(), url: z.string().url().nullable(), rawFact: text, structuredFact: z.record(z.string(), z.json()), completeness: z.enum(["complete", "partial", "unknown"]), evidenceQuality: quality, adapterVersion: text }).strict();
export const hostedDyorSchema = z.object({
  schemaVersion: z.literal(HOSTED_DYOR_VERSION), status: availability, generatedAt: timestampSchema,
  chainId: z.union([z.literal(4663), z.literal(46630)]), tokenAddress: addressSchema, external: z.boolean(),
  scope: z.object({ kind: z.enum(["asset", "market"]), asset: z.object({ chainId: z.number().int(), address: addressSchema }).strict(), venue: text.nullable(), poolId: text.nullable(), marketKey: text.nullable(), baseToken: addressSchema.nullable(), quoteToken: addressSchema.nullable(), assetSide: z.enum(["base", "quote"]).nullable(), contributingMarkets: z.array(marketIdentitySchema).max(3), truncated: z.boolean(), selectionPolicy: text }).strict(),
  requestedWindow: z.enum(INTEL_WINDOWS), effectiveWindow: z.object({ id: z.enum(INTEL_WINDOWS), start: timestampSchema, end: timestampSchema, completeness: z.enum(["complete", "partial", "unknown"]), gaps: texts }).strict(),
  sources: z.array(sourceSchema).max(40), completeness: z.enum(["complete", "partial", "unknown"]), gaps: texts, truncated: z.boolean(), contradictions: texts, limitations: texts,
  tokenIdentity: sectionSchema.extend({ name: text.nullable(), symbol: text.nullable() }).strict(),
  marketSummary: sectionSchema.extend({ marketCount: z.number().int().nonnegative() }).strict(),
  marketActivity: sectionSchema.extend({ swapCount: z.number().int().nonnegative().nullable(), buyCount: z.number().int().nonnegative().nullable(), sellCount: z.number().int().nonnegative().nullable() }).strict(),
  liquidityActivity: sectionSchema, developerActivity: sectionSchema,
  walletActivity: sectionSchema, supplyActivity: sectionSchema, holderIntelligence: sectionSchema, recentChanges: sectionSchema, externalPresence: sectionSchema,
  metrics: z.array(z.object({ marketKey: text, name: text, metric: reportMetricSchema }).strict()).max(500),
  dataAvailability: z.record(z.string(), availability), evidence: z.array(evidenceSchema).max(2500),
}).strict();
export type HostedDyorReport = z.infer<typeof hostedDyorSchema>;
export type HostedClaim = z.infer<typeof claimSchema>;
export type ReportSource = z.infer<typeof sourceSchema>;
export type ReportRequest = { chainId: 4663 | 46630; token: string; venue: "pairfi-native" | "uniswap-v2" | "uniswap-v3" | "uniswap-v4" | null; poolId: string | null; marketKey: string | null; window: IntelWindowId; external: boolean };

const errorMessages = {
  INVALID_IDENTITY: "Invalid or inconsistent asset/market identity.", INVALID_WINDOW: "Unsupported window. Use 1h, 6h, 24h or 7d.", INVALID_QUESTION: "A question of 1–1000 characters is required.",
  UNSUPPORTED_CHAIN: "Supported chains are Native 46630 and Discovery 4663.", UNSUPPORTED_VENUE: "Unsupported venue for this chain.",
  AMBIGUOUS_MARKET: "Select an exact market using venue and poolId or marketKey.", MARKET_NOT_FOUND: "The authoritative market was not found.",
  AGENTS_UNAVAILABLE: "Agents service is unavailable or unconfigured.", AGENTS_API_NOT_CONFIGURED: "Agents API is not configured.", SOURCE_UNAVAILABLE: "The applicable market source is unavailable.",
  EVIDENCE_UNAVAILABLE: "No supported evidence is available for this question and window.", INVALID_REPORT: "The evidence service returned an incompatible or mismatched contract.",
  RATE_LIMITED: "Too many research requests. Retry shortly.",
} as const;
export type ReportErrorCode = keyof typeof errorMessages;
export class ReportError extends Error {
  constructor(public readonly status: number, public readonly code: ReportErrorCode) { super(errorMessages[code]); }
}
export function reportErrorResponse(error: unknown): Response {
  const safe = error instanceof ReportError ? error : new ReportError(503, "EVIDENCE_UNAVAILABLE");
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (safe.status === 429) headers["Retry-After"] = "30";
  return Response.json({ error: safe.message, code: safe.code }, { status: safe.status, headers });
}
export function validateQuestion(value: string | null): string {
  const question = value?.trim();
  if (!question || question.length > ASK_MAX_QUESTION_LENGTH || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(question)) throw new ReportError(400, "INVALID_QUESTION");
  return question;
}
export function parseReportRequest(chain: string, token: string, query: URLSearchParams, defaultWindow: IntelWindowId = "24h"): ReportRequest {
  if (!/^\d+$/.test(chain) || !addressSchema.safeParse(token.toLowerCase()).success) throw new ReportError(400, "INVALID_IDENTITY");
  const chainId = Number(chain);
  if (chainId !== 4663 && chainId !== 46630) throw new ReportError(422, "UNSUPPORTED_CHAIN");
  for (const key of ["window", "venue", "poolId", "marketKey", "external", "format", "q"]) if (query.getAll(key).length > 1) throw new ReportError(400, "INVALID_IDENTITY");
  const window = query.get("window") ?? defaultWindow;
  if (!(INTEL_WINDOWS as readonly string[]).includes(window)) throw new ReportError(400, "INVALID_WINDOW");
  let venue = query.get("venue"), poolId = query.get("poolId")?.toLowerCase() ?? null;
  if ((venue === null) !== (poolId === null) || venue === "" || poolId === "") throw new ReportError(400, "INVALID_IDENTITY");
  if (query.has("marketKey")) {
    const parts = query.get("marketKey")!.split(":");
    if (parts.length !== 3 || parts[0] !== String(chainId) || !parts[1] || !parts[2]) throw new ReportError(400, "INVALID_IDENTITY");
    if (venue !== null && (venue !== parts[1] || poolId !== parts[2].toLowerCase())) throw new ReportError(400, "INVALID_IDENTITY");
    [ , venue, poolId] = parts;
    poolId = poolId.toLowerCase();
  }
  if (venue !== null && !(chainId === 46630 ? ["pairfi-native"] : ["uniswap-v2", "uniswap-v3", "uniswap-v4"]).includes(venue)) throw new ReportError(422, "UNSUPPORTED_VENUE");
  if (poolId !== null && !(venue === "uniswap-v2" || venue === "uniswap-v3" ? /^0x[0-9a-f]{40}$/ : /^0x[0-9a-f]{64}$/).test(poolId)) throw new ReportError(400, "INVALID_IDENTITY");
  if (query.has("external") && !["0", "1"].includes(query.get("external")!)) throw new ReportError(400, "INVALID_IDENTITY");
  if (query.has("format") && query.get("format") !== HOSTED_DYOR_VERSION) throw new ReportError(400, "INVALID_IDENTITY");
  return { chainId, token: token.toLowerCase(), venue: venue as ReportRequest["venue"], poolId, marketKey: venue ? `${chainId}:${venue}:${poolId}` : null, window: window as IntelWindowId, external: query.get("external") !== "0" };
}
export function reportPath(input: ReportRequest): string {
  const query = new URLSearchParams({ format: HOSTED_DYOR_VERSION, window: input.window, external: input.external ? "1" : "0" });
  if (input.marketKey) query.set("marketKey", input.marketKey);
  return `/api/intel/dyor/${input.chainId}/${input.token}?${query}`;
}
export function reportClaims(report: HostedDyorReport): HostedClaim[] {
  return [report.tokenIdentity, report.marketSummary, report.marketActivity, report.walletActivity, report.supplyActivity, report.holderIntelligence, report.liquidityActivity, report.developerActivity, report.recentChanges, report.externalPresence].flatMap(section => section.claims);
}
export function validateHostedDyorReport(payload: unknown, request: ReportRequest): HostedDyorReport {
  const parsed = hostedDyorSchema.safeParse(payload);
  const invalid = () => { throw new ReportError(502, "INVALID_REPORT"); };
  if (!parsed.success) return invalid();
  const report = parsed.data, scope = report.scope;
  if (report.chainId !== request.chainId || report.tokenAddress !== request.token || report.external !== request.external || report.requestedWindow !== request.window || report.effectiveWindow.id !== request.window || scope.asset.chainId !== request.chainId || scope.asset.address !== request.token || scope.marketKey !== request.marketKey || scope.venue !== request.venue || scope.poolId !== request.poolId || scope.kind !== (request.marketKey ? "market" : "asset")) return invalid();
  if (Date.parse(report.effectiveWindow.end) - Date.parse(report.effectiveWindow.start) !== INTEL_WINDOW_MS[request.window] || Date.parse(report.effectiveWindow.end) > Date.parse(report.generatedAt)) return invalid();
  const markets = new Set<string>();
  for (const market of scope.contributingMarkets) {
    try { parseReportRequest(String(market.chainId), request.token, new URLSearchParams({ marketKey: market.marketKey })); } catch { return invalid(); }
    if (market.chainId !== request.chainId || market.marketKey !== `${market.chainId}:${market.venue}:${market.poolId}` || markets.has(market.marketKey) || request.token !== (market.assetSide === "base" ? market.baseToken : market.quoteToken)) return invalid();
    if (request.marketKey && (market.marketKey !== request.marketKey || scope.baseToken !== market.baseToken || scope.quoteToken !== market.quoteToken || scope.assetSide !== market.assetSide)) return invalid();
    markets.add(market.marketKey);
  }
  if (request.marketKey && markets.size !== 1) return invalid();
  if (!request.marketKey && (scope.baseToken !== null || scope.quoteToken !== null || scope.assetSide !== null)) return invalid();
  const ids = new Set<string>();
  for (const evidence of report.evidence) {
    if (ids.has(evidence.id) || evidence.chainId !== request.chainId || evidence.tokenAddress !== request.token || (evidence.marketKey !== null && !markets.has(evidence.marketKey))) return invalid();
    ids.add(evidence.id);
  }
  const evidenceById = new Map(report.evidence.map(e => [e.id, e]));
  for (const claim of reportClaims(report)) {
    if (claim.evidenceIds.some(id => !ids.has(id)) || claim.evidenceQuality === "unavailable") return invalid();
    if (claim.evidenceQuality === "high" && claim.evidenceIds.some(id => evidenceById.get(id)?.completeness !== "complete" || evidenceById.get(id)?.evidenceQuality !== "high")) return invalid();
  }
  for (const row of report.metrics) {
    if (row.metric.evidenceIds.some(id => evidenceById.get(id)?.marketKey !== row.marketKey)) return invalid();
    if (!markets.has(row.marketKey) || row.metric.evidenceIds.some(id => !ids.has(id)) || (row.metric.value !== null && (!row.metric.evidenceIds.length || row.metric.availability === "unavailable")) || (row.metric.value === null && row.metric.availability !== "unavailable")) return invalid();
    if (scope.assetSide === "quote" && /^(current\.)?price(Usd|Quote)$/.test(row.name) && row.metric.value !== null) return invalid();
  }
  // Unknown fields are rejected by the schema; structured provenance must also stay public.
  const serialized = JSON.stringify(report);
  if (/"(?:ownerId|agentOwner|privateHistory|authorization|password|apiToken)"\s*:|postgres(?:ql)?:\/\/|Bearer\s/i.test(serialized)) return invalid();
  return report;
}
