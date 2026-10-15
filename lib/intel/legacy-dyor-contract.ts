import { z } from "zod";
import { addressSchema, parseReportRequest, ReportError, type ReportRequest } from "./report-contract";

/** Public wire shape from accepted Agents e602f70, also consumed by DyorAgentPanel. */
const availability = z.enum(["available", "unavailable"]);
const text = z.string().max(4000);
const section = z.object({ availability, unavailableReason: text.optional(), claims: z.array(z.object({ text }).strict()).max(200) }).strict();
const count = z.number().int().nonnegative().nullable();
export const legacyDyorSchema = z.object({
  invented: z.literal(false), chainId: z.union([z.literal(4663), z.literal(46630)]), tokenAddress: addressSchema,
  generatedAt: z.string().datetime(), source: z.enum(["pairfi-native", "pairfi-discovery", "unavailable"]),
  tokenIdentity: section.extend({ name: text.nullable(), symbol: text.nullable() }).strict(),
  marketSummary: section.extend({ marketCount: z.number().int().nonnegative() }).strict(),
  marketActivity: z.object({ availability, unavailableReason: text.optional(), tradeCount: count, swapCount: count, buyCount: count, sellCount: count, volume24hUsd: z.string().regex(/^\d+(?:\.\d+)?$/).nullable() }).strict(),
  liquidityActivity: section, developerActivity: section,
  dataAvailability: z.object({ holderConcentration: availability, externalSentiment: availability, suspiciousActivity: availability, walletMetrics: availability, markets: availability }).strict(),
}).strict();
export type LegacyDyorReport = z.infer<typeof legacyDyorSchema>;
export function dyorFormat(query: URLSearchParams): "legacy" | "ask-v1" {
  if (query.getAll("format").length > 1) throw new ReportError(400, "INVALID_IDENTITY");
  const format = query.get("format");
  if (format === null || format === "legacy") return "legacy";
  if (format === "ask-v1") return format;
  throw new ReportError(400, "INVALID_IDENTITY");
}
export function parseLegacyDyorRequest(chain: string, token: string, query: URLSearchParams): ReportRequest {
  if (dyorFormat(query) !== "legacy") throw new ReportError(400, "INVALID_IDENTITY");
  const selectors = new URLSearchParams(query);
  selectors.delete("format");
  return parseReportRequest(chain, token, selectors);
}
export function validateLegacyDyorReport(payload: unknown, request: ReportRequest): LegacyDyorReport {
  const parsed = legacyDyorSchema.safeParse(payload);
  if (!parsed.success || parsed.data.chainId !== request.chainId || parsed.data.tokenAddress !== request.token ||
    (parsed.data.source !== "unavailable" && parsed.data.source !== (request.chainId === 46630 ? "pairfi-native" : "pairfi-discovery"))) throw new ReportError(502, "INVALID_REPORT");
  return parsed.data;
}
