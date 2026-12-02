/**
 * Evidence-aware DYOR report cache and build limiter for the Agents API process.
 *
 * Scope: PROCESS-LOCAL. On the single long-lived Agents API process this bounds upstream
 * fan-out. It is NOT shared across Vercel instances or multiple API replicas and must not
 * be relied on as a global quota (public rate limits live in lib/http/public-rate-limit.ts).
 *
 * Rules:
 * - Disabled unless PAIRFI_DYOR_CACHE_TTL_MS is a positive integer (max 300000).
 * - Keyed only by public request identity (chain, token, exact market, window, external);
 *   never by owner, wallet, question or host, so private context cannot leak between keys.
 * - Only validated, non-unavailable reports are stored; errors are never cached.
 * - Recent evidence (latest source observation within 15 minutes) is held at most 20 s so
 *   moving data is not frozen; historical evidence may use the configured TTL.
 * - Entries are bounded in count and serialized size and returned as deep clones.
 * - Identical concurrent builds are coalesced; distinct concurrent builds are capped.
 */
import { createHash } from "node:crypto";
import { INTEL_CACHE_TTL } from "./constants";
import { ReportError, type HostedDyorReport, type ReportRequest } from "./report-contract";
import { PASSPORT_RECENT_MS } from "./research-passport";

export type ReportCacheOptions = { ttlMs: number; maxEntries?: number; maxEntryBytes?: number; maxInflight?: number; now?: () => number };
type Entry = { report: HostedDyorReport; storedAt: number; expiresAt: number; fingerprint: string };
export type ReportCacheStats = { hits: number; misses: number; coalesced: number; rejected: number; size: number; inflight: number };

export const DYOR_CACHE_MAX_TTL_MS = 300_000;
export const DYOR_DEFAULT_MAX_INFLIGHT = 4;

export function reportCacheKey(request: ReportRequest): string {
  return [request.chainId, request.token, request.marketKey ?? "*", request.window, request.external ? "ext" : "noext"].join("|");
}

/** Stable digest of the evidence a report rests on (IDs and source timestamps, not retrieval time). */
export function evidenceFingerprint(report: HostedDyorReport): string {
  const material = { evidence: report.evidence.map(e => [e.id, e.timestamp]).sort(), sources: report.sources.map(s => [s.id, s.status, s.sourceTimestamp]).sort() };
  return createHash("sha256").update(JSON.stringify(material)).digest("hex").slice(0, 32);
}

export function latestSourceObservation(report: HostedDyorReport): number | null {
  const times = [...report.evidence.filter(e => e.sourceType === "PAIRFI_INDEX" || e.sourceType === "ROBINHOOD_RPC").map(e => e.timestamp), ...report.sources.map(s => s.sourceTimestamp)]
    .map(t => (t ? Date.parse(t) : NaN)).filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}

function boundedInt(raw: string | undefined, min: number, max: number, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  if (!/^\d{1,7}$/.test(raw.trim())) return fallback;
  const n = Number(raw.trim());
  return n >= min && n <= max ? n : fallback;
}

export function reportCacheOptionsFromEnv(env: Record<string, string | undefined>): ReportCacheOptions {
  return {
    ttlMs: boundedInt(env.PAIRFI_DYOR_CACHE_TTL_MS, 0, DYOR_CACHE_MAX_TTL_MS, 0),
    maxInflight: boundedInt(env.PAIRFI_AGENTS_DYOR_MAX_INFLIGHT, 1, 32, DYOR_DEFAULT_MAX_INFLIGHT),
  };
}

export function createReportCache(options: ReportCacheOptions) {
  const ttlMs = Math.max(0, Math.min(options.ttlMs, DYOR_CACHE_MAX_TTL_MS));
  const maxEntries = options.maxEntries ?? 100;
  const maxEntryBytes = options.maxEntryBytes ?? 1_000_000;
  const maxInflight = options.maxInflight ?? DYOR_DEFAULT_MAX_INFLIGHT;
  const now = options.now ?? Date.now;
  const entries = new Map<string, Entry>();
  const inflight = new Map<string, Promise<HostedDyorReport>>();
  const stats = { hits: 0, misses: 0, coalesced: 0, rejected: 0 };
  let building = 0;

  function get(key: string): HostedDyorReport | null {
    const entry = entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= now()) { entries.delete(key); return null; }
    entries.delete(key); entries.set(key, entry); // LRU touch
    return structuredClone(entry.report);
  }

  function set(key: string, report: HostedDyorReport): boolean {
    if (ttlMs <= 0 || report.status === "unavailable") return false;
    if (Buffer.byteLength(JSON.stringify(report)) > maxEntryBytes) return false;
    const at = now();
    const latest = latestSourceObservation(report);
    const recent = latest !== null && latest <= Date.parse(report.generatedAt) && Date.parse(report.generatedAt) - latest <= PASSPORT_RECENT_MS;
    const effective = recent ? Math.min(ttlMs, INTEL_CACHE_TTL.reportHotMs) : ttlMs;
    entries.delete(key);
    entries.set(key, { report: structuredClone(report), storedAt: at, expiresAt: at + effective, fingerprint: evidenceFingerprint(report) });
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value!);
    return true;
  }

  /** Cached → coalesced → capped build. Over-capacity builds fail with 429 RATE_LIMITED. */
  async function load(request: ReportRequest, build: () => Promise<HostedDyorReport>): Promise<HostedDyorReport> {
    const key = reportCacheKey(request);
    const cached = get(key);
    if (cached) { stats.hits += 1; return cached; }
    const pending = inflight.get(key);
    if (pending) { stats.coalesced += 1; return structuredClone(await pending); }
    if (building >= maxInflight) { stats.rejected += 1; throw new ReportError(429, "RATE_LIMITED"); }
    stats.misses += 1;
    building += 1;
    const promise = build();
    inflight.set(key, promise);
    try {
      const report = await promise;
      set(key, report);
      return structuredClone(report);
    } finally {
      building -= 1;
      inflight.delete(key);
    }
  }

  /** Capacity guard for builds that are never cached (legacy format). */
  async function limit<T>(build: () => Promise<T>): Promise<T> {
    if (building >= maxInflight) { stats.rejected += 1; throw new ReportError(429, "RATE_LIMITED"); }
    building += 1;
    try { return await build(); } finally { building -= 1; }
  }

  return {
    load, limit, get, set,
    fingerprint: (key: string) => entries.get(key)?.fingerprint ?? null,
    stats: (): ReportCacheStats => ({ ...stats, size: entries.size, inflight: building }),
    clear: () => entries.clear(),
    ttlMs, maxInflight,
  };
}
export type ReportCache = ReturnType<typeof createReportCache>;
