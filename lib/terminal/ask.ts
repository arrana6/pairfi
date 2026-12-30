/** Public browser contract only: no providers, storage, credentials, or private context. */
import { z } from "zod";
import { INTEL_WINDOWS, INTEL_WINDOW_MS, type IntelWindowId } from "@/lib/intel/constants";
import { hostedDyorSchema, parseReportRequest, ReportError, validateQuestion, validateHostedDyorReport, type HostedDyorReport, type ReportRequest } from "@/lib/intel/report-contract";
import { isScopeWindow, type MarketScope, type ScopeWindow } from "./market-scope";

export type AskMarket = {
  chainId: number;
  venueId: string;
  poolId: string;
  marketKey: string;
  baseToken: string;
  quoteToken: string;
  asset: string;
  assetSide: "base" | "quote";
  pairLabel: string;
  marketHref: string;
};
export const ASK_TIMEOUT_MS = 15_000;
export const askMarketKey = (m: AskMarket) => JSON.stringify([m.chainId, m.venueId, m.poolId, m.marketKey, m.baseToken, m.quoteToken, m.asset, m.assetSide]);
export const venueLabel = (venue: string) => ({ "pairfi-native": "DEXOMO Native", "uniswap-v2": "Uniswap V2", "uniswap-v3": "Uniswap V3", "uniswap-v4": "Uniswap V4" })[venue] ?? venue;
export const chainLabel = (chain: number) => chain === 46630 ? "Robinhood Chain Testnet · Native 46630" : chain === 4663 ? "Robinhood Chain · Discovery 4663" : `Unsupported chain ${chain}`;

export function askRequest(m: AskMarket, window: string): ReportRequest {
  const request = parseReportRequest(String(m.chainId), m.asset, new URLSearchParams({ venue: m.venueId, poolId: m.poolId, marketKey: m.marketKey, window }));
  if (m.asset.toLowerCase() !== (m.assetSide === "base" ? m.baseToken : m.quoteToken).toLowerCase() || !/^0x[0-9a-f]{40}$/i.test(m.baseToken) || !/^0x[0-9a-f]{40}$/i.test(m.quoteToken)) throw new ReportError(400, "INVALID_IDENTITY");
  return request;
}

/** Do not let an explicit duration in the question masquerade as the selected window. */
export function questionForWindow(raw: string, window: IntelWindowId): string {
  const question = validateQuestion(raw);
  const durations = [...question.matchAll(/\b(\d+)\s*-?\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w)\b/gi)].map(match => {
    const n = Number(match[1]), unit = match[2].toLowerCase()[0];
    return n * (unit === "m" ? 60_000 : unit === "h" ? 3600_000 : unit === "d" ? 86400_000 : 604800_000);
  });
  if (/\b(last|past) hour\b/i.test(question)) durations.push(INTEL_WINDOW_MS["1h"]);
  if (/\btoday\b|\b(last|past) day\b/i.test(question)) durations.push(INTEL_WINDOW_MS["24h"]);
  if (/\b(last|past) week\b/i.test(question)) durations.push(INTEL_WINDOW_MS["7d"]);
  if (durations.some(ms => !Object.values(INTEL_WINDOW_MS).includes(ms))) throw new ReportError(400, "INVALID_WINDOW");
  if (durations.some(ms => ms !== INTEL_WINDOW_MS[window])) throw new AskUiError("window-mismatch", "Question and window differ", "Choose the matching window before submitting. Your question has not been sent.");
  return question;
}

export function researchUrl(m: AskMarket, window: string, question?: string): string {
  const request = askRequest(m, window);
  const query = new URLSearchParams({ venue: request.venue!, poolId: request.poolId!, marketKey: request.marketKey!, window: request.window });
  if (question !== undefined) query.set("q", questionForWindow(question, request.window));
  else query.set("format", "ask-v1");
  return `/api/intel/${question === undefined ? "dyor" : "ask"}/${request.chainId}/${request.token}?${query}`;
}

const metadataSchema = hostedDyorSchema.pick({ schemaVersion: true, status: true, generatedAt: true, scope: true, requestedWindow: true, effectiveWindow: true, sources: true, completeness: true, gaps: true, truncated: true, contradictions: true, limitations: true, dataAvailability: true });
const strings = z.array(z.string().max(4000)).max(2500);
const quality = z.enum(["high", "medium", "low", "unavailable"]);
const source = z.object({ id: z.string(), sourceType: z.string(), sourceName: z.string(), url: z.string().nullable().optional() });
const evidence = hostedDyorSchema.shape.evidence.element.extend({ marketKey: z.string().optional(), timestamp: z.string().datetime().optional(), txHash: z.string().optional(), blockNumber: z.string().optional() });
const askSchema = z.object({
  schemaVersion: z.literal("ask-v1"), status: z.enum(["available", "partial", "unavailable"]), generatedAt: z.string().datetime(),
  context: z.object({ question: z.string(), intent: z.string(), window: z.enum(INTEL_WINDOWS), chainId: z.number(), tokenAddress: z.string(), reportMetadata: metadataSchema,
    facts: z.array(z.object({ topic: z.string(), claim: z.string(), evidenceIds: strings, evidenceQuality: quality, qualityReasons: strings })), evidence: z.array(evidence), unknowns: strings, sources: z.array(source) }),
  draft: z.object({ summary: z.string(), observations: z.array(z.object({ text: z.string(), evidenceQuality: quality, qualityReasons: strings, evidenceIds: strings.min(1) })), unknowns: strings, sources: z.array(source) }),
});
export type AskResult = z.infer<typeof askSchema>;
export type ResearchResult = { kind: "ask"; body: AskResult } | { kind: "dyor"; body: HostedDyorReport };
export type ReportMetadata = z.infer<typeof metadataSchema>;

function matchesScope(scope: ReportMetadata["scope"], m: AskMarket) {
  return scope.kind === "market" && scope.asset.chainId === m.chainId && scope.asset.address === m.asset.toLowerCase() && scope.venue === m.venueId && scope.poolId === m.poolId.toLowerCase() && scope.marketKey === m.marketKey.toLowerCase() && scope.baseToken === m.baseToken.toLowerCase() && scope.quoteToken === m.quoteToken.toLowerCase() && scope.assetSide === m.assetSide;
}
export function readResearch(payload: unknown, m: AskMarket, window: IntelWindowId, question?: string): ResearchResult {
  const request = askRequest(m, window);
  if (question === undefined) {
    const body = validateHostedDyorReport(payload, request);
    if (!matchesScope(body.scope, m)) throw new ReportError(502, "INVALID_REPORT");
    return { kind: "dyor", body };
  }
  const parsed = askSchema.safeParse(payload);
  if (!parsed.success) throw new ReportError(502, "INVALID_REPORT");
  const body = parsed.data, c = body.context, meta = c.reportMetadata;
  const ids = new Set(c.evidence.map(e => e.id));
  if (c.chainId !== request.chainId || c.tokenAddress !== request.token || c.question !== question.trim() || c.window !== window || meta.requestedWindow !== window || meta.effectiveWindow.id !== window || !matchesScope(meta.scope, m) || body.status !== meta.status || body.generatedAt !== meta.generatedAt || Date.parse(meta.effectiveWindow.end) - Date.parse(meta.effectiveWindow.start) !== INTEL_WINDOW_MS[window] || ids.size !== c.evidence.length || !body.draft.observations.length || c.evidence.some(e => e.chainId !== m.chainId || e.tokenAddress !== request.token || (e.marketKey != null && e.marketKey !== request.marketKey)) || [...c.facts, ...body.draft.observations].some(f => f.evidenceIds.some(id => !ids.has(id)))) throw new ReportError(502, "INVALID_REPORT");
  return { kind: "ask", body };
}

export class AskUiError extends Error {
  constructor(public readonly code: string, public readonly title: string, message: string, public readonly status?: number) { super(message); }
}
const failures: Record<number, [string, string]> = {
  400: ["Invalid request", "Check the asset, exact pool, question, and supported window (1h, 6h, 24h, 7d)."],
  404: ["Market absent", "The selected market was not found in its authoritative source. Reopen a market from Terminal."],
  409: ["Market selection required", "More than one market may match. Open an exact pool from Terminal before asking again; DEXOMO has not chosen one for you."],
  422: ["Unsupported chain or venue", "Ask supports DEXOMO Native on 46630 and Uniswap V2, V3, and V4 on Discovery 4663. No chain substitution was made."],
  502: ["Evidence contract failure", "The response did not match the selected market or evidence contract. It cannot be shown as an answer."],
  503: ["Evidence unavailable", "The source is unavailable or cannot support this question and window. The cause and missing metrics remain unknown. Retry or open DYOR to inspect available coverage."],
};
export function httpFailure(status: number): AskUiError {
  const [title, detail] = failures[status] ?? ["Request failed", "Market research could not load. Retry when the connection recovers."];
  return new AskUiError(String(status), title, detail, status);
}
export function uiFailure(error: unknown): AskUiError {
  if (error instanceof AskUiError) return error;
  if (error instanceof ReportError) return httpFailure(error.status);
  return new AskUiError("network", "Connection unavailable", "The request could not reach market research. Check your connection and retry.");
}

/** A finite deadline covers both fetch and body reading; abort also cancels abandoned requests. */
export async function fetchResearch(m: AskMarket, window: IntelWindowId, question: string | undefined, signal: AbortSignal, timeoutMs = ASK_TIMEOUT_MS): Promise<ResearchResult> {
  const url = researchUrl(m, window, question);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  let onAbort: () => void;
  const canceled = new Promise<never>((_, reject) => {
    onAbort = () => { controller.abort(); reject(new DOMException("Research canceled", "AbortError")); };
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
    timer = setTimeout(() => { controller.abort(); reject(new AskUiError("timeout", "Request timed out", "Evidence took too long to arrive. Retry the same market and window.")); }, timeoutMs);
  });
  try {
    return await Promise.race([canceled, (async () => {
      const response = await fetch(url, { signal: controller.signal, cache: "no-store", credentials: "omit", redirect: "error" });
      if (!response.ok) throw httpFailure(response.status);
      let payload: unknown;
      try { payload = await response.json(); } catch { throw new ReportError(502, "INVALID_REPORT"); }
      return readResearch(payload, m, window, question);
    })()]);
  } finally { clearTimeout(timer!); signal.removeEventListener("abort", onAbort!); }
}

/** Ask's default window (ask-panel) and the Watch scope default (marketScope) are both "24h". */
export const ASK_WATCH_DEFAULT_WINDOW: ScopeWindow = "24h";

/** A Watch measures the Ask window when Watch supports it; Ask-only windows (7d) measure the shared default. */
export function watchWindowFromAsk(window: IntelWindowId): ScopeWindow {
  return isScopeWindow(window) ? window : ASK_WATCH_DEFAULT_WINDOW;
}

export function watchFromAsk(m: AskMarket, window: IntelWindowId): MarketScope {
  askRequest(m, window);
  return { chainId: m.chainId, asset: m.asset.toLowerCase(), venueId: m.venueId, poolId: m.poolId.toLowerCase(), pairLabel: m.pairLabel, href: m.marketHref,
    window: watchWindowFromAsk(window),
    research: { marketKey: m.marketKey.toLowerCase(), baseToken: m.baseToken.toLowerCase(), quoteToken: m.quoteToken.toLowerCase(), assetSide: m.assetSide, window } };
}
export function safeEvidenceUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null; } catch { return null; }
}
