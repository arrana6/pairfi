import type { IntelligenceReport, IntelligenceSource, MarketKey } from "./types";
import type { InvestigationStore, MonitoringRule } from "./store";
import { orchestrateInvestigation } from "./orchestrator";
import { answerFollowUp, evaluateMonitoringRule } from "./follow-up";
import { isValidMarket } from "./verify";
import { assertResearchSurface, intelligenceCapabilities } from "./security";
import { InvestigationStorageUnavailable, publicStorageError, resolveInvestigationStore } from "./database";
import { canonicalConflicts, invalidateReorganizedFindings } from "./canonical";
import { fetchBlockHashes } from "./safe-head";
import { robinhoodMainnetRpcUrl } from "@/lib/discovery/venues";

export const MAX_INVESTIGATIONS_PER_MINUTE = 5;
const WINDOW_MS = 60 * 60_000;

const globalStore = globalThis as { pairfiInvestigationStore?: InvestigationStore };

export async function investigationStore(): Promise<InvestigationStore> {
  if (process.env.NODE_ENV !== "production" && globalStore.pairfiInvestigationStore) return globalStore.pairfiInvestigationStore;
  return resolveInvestigationStore();
}

export function setInvestigationStoreForTests(store: InvestigationStore | null): void {
  if (process.env.NODE_ENV === "production") throw new Error("Investigation store test override is refused in production.");
  if (store) globalStore.pairfiInvestigationStore = store;
  else delete globalStore.pairfiInvestigationStore;
}

export function parseInvestigationRequest(body: unknown): { market: MarketKey; windowMs: number } | { error: string } {
  if (!body || typeof body !== "object") return { error: "Invalid investigation request" };
  const record = body as { chainId?: unknown; venueId?: unknown; poolId?: unknown; windowMs?: unknown };
  if (record.chainId !== 4663) return { error: "Invalid chain ID" };
  if (record.venueId !== "uniswap-v2" && record.venueId !== "uniswap-v4") return { error: "Unsupported market" };
  if (typeof record.poolId !== "string") return { error: "Unsupported market" };
  const market: MarketKey = { chainId: 4663, venueId: record.venueId, poolId: record.poolId };
  if (!isValidMarket(market)) return { error: "Unsupported market" };
  const windowMs = record.windowMs === undefined ? WINDOW_MS : record.windowMs;
  if (typeof windowMs !== "number" || !Number.isSafeInteger(windowMs) || windowMs < 5 * 60_000 || windowMs > 2 * WINDOW_MS) {
    return { error: "Invalid time window" };
  }
  return { market, windowMs };
}

export async function startInvestigation(input: {
  ownerId: string;
  market: MarketKey;
  nowMs: number;
  windowMs?: number;
  source: IntelligenceSource;
  idempotencyKey?: string | null;
  store?: InvestigationStore;
}): Promise<{ httpStatus: number; report?: IntelligenceReport; error?: string }> {
  assertResearchSurface(intelligenceCapabilities);
  const store = input.store ?? await investigationStore();
  const windowMs = input.windowMs ?? WINDOW_MS;
  if (store.kind !== "sql" && process.env.NODE_ENV === "production") {
    return { httpStatus: 503, error: "Investigation storage is unavailable." };
  }
  if (!isValidMarket(input.market)) return { httpStatus: 400, error: "Unsupported market" };
  let resume: { id: string; createdAtMs: number; proofProgress: IntelligenceReport["proofProgress"] } | null = null;
  try {
    if (input.idempotencyKey) {
      const existing = await store.findIdempotent(input.ownerId, input.idempotencyKey);
      if (existing?.report.proofProgress && existing.report.proofProgress.done === false) {
        resume = { id: existing.id, createdAtMs: existing.createdAtMs, proofProgress: existing.report.proofProgress };
      } else if (existing) return { httpStatus: 200, report: existing.report };
    }
    if (!resume && (await store.countSince(input.ownerId, input.nowMs - 60_000)) >= MAX_INVESTIGATIONS_PER_MINUTE) {
      return { httpStatus: 429, error: "Investigation rate limit exceeded" };
    }
  } catch (error) {
    // A timed-out read is not retried here. The caller can repeat the same idempotency key.
    if (error instanceof InvestigationStorageUnavailable) return { httpStatus: 503, error: publicStorageError(error) };
    return { httpStatus: 503, error: "Investigation storage is unavailable." };
  }
  const report = await orchestrateInvestigation({
    id: resume?.id ?? crypto.randomUUID(),
    ownerId: input.ownerId,
    market: input.market,
    nowMs: input.nowMs,
    windowMs,
    source: input.source,
    persistence: store.kind === "sql" ? "sql" : "process-memory",
    proofProgress: resume?.proofProgress ?? null,
  });
  report.stages.push({ name: "save", status: "ok", detail: store.kind === "sql" ? "Report saved in the isolated evidence database." : "Report saved only in the test store." });
  assertResearchSurface(report);
  try {
    await store.save({ id: report.id, ownerId: input.ownerId, idempotencyKey: input.idempotencyKey ?? null, createdAtMs: resume?.createdAtMs ?? input.nowMs, report });
  } catch (error) {
    if (error instanceof InvestigationStorageUnavailable) return { httpStatus: 503, error: publicStorageError(error) };
    return { httpStatus: 503, error: "Investigation storage is unavailable." };
  }
  return { httpStatus: 200, report };
}

async function recheckCanonicalEvidence(report: IntelligenceReport): Promise<IntelligenceReport> {
  const blocks = [...new Set(report.evidence.flatMap((record) => typeof record.source.blockNumber === "number" ? [record.source.blockNumber] : []))];
  if (blocks.length === 0) return report;
  try {
    const hashes = await fetchBlockHashes(robinhoodMainnetRpcUrl(), blocks.slice(0, 32));
    const checked = new Set(Object.keys(hashes).map((block) => Number(block)));
    const conflicts = canonicalConflicts(report.evidence.filter((record) => record.source.blockNumber === undefined || checked.has(record.source.blockNumber)), new Map(Object.entries(hashes).map(([block, hash]) => [Number(block), hash])));
    const unchecked = blocks.filter((block) => !checked.has(block));
    const invalidated = conflicts.length > 0 ? invalidateReorganizedFindings(report, conflicts) : report;
    if (unchecked.length === 0) return invalidated;
    return {
      ...invalidated,
      limitations: [...invalidated.limitations, `Canonical recheck covered ${checked.size} blocks. ${unchecked.length} stored blocks were not rechecked on this read.`],
    };
  } catch {
    return {
      ...report,
      limitations: [...report.limitations, "Stored block hashes were not rechecked because the canonical header lookup failed."],
      stages: [...report.stages, { name: "canonical-recheck", status: "failed", detail: "Canonical header lookup failed. Stored findings were not treated as newly verified." }],
    };
  }
}

export async function readInvestigation(ownerId: string, id: string, store: InvestigationStore) {
  const record = await store.get(ownerId, id);
  if (!record) return null;
  return { ...record, report: await recheckCanonicalEvidence(record.report) };
}

export async function listInvestigations(ownerId: string, limit = 20, store: InvestigationStore) {
  return store.list(ownerId, Math.min(Math.max(limit, 1), 20));
}

export async function askFollowUp(ownerId: string, id: string, question: string, store: InvestigationStore) {
  const record = await readInvestigation(ownerId, id, store);
  if (!record) return null;
  return answerFollowUp(record.report, question);
}

export async function createMonitoringRule(input: {
  ownerId: string;
  market: MarketKey;
  kind: MonitoringRule["kind"];
  thresholdBps?: number | null;
  nowMs: number;
  store?: InvestigationStore;
}): Promise<{ httpStatus: number; rule?: MonitoringRule; error?: string }> {
  if (!isValidMarket(input.market)) return { httpStatus: 400, error: "Unsupported market" };
  if (input.kind !== "indexer-not-healthy" && input.kind !== "quote-volume-change-bps") return { httpStatus: 400, error: "Unsupported monitoring rule" };
  const rule: MonitoringRule = {
    id: crypto.randomUUID(),
    ownerId: input.ownerId,
    market: input.market,
    kind: input.kind,
    thresholdBps: input.thresholdBps ?? null,
    createdAtMs: input.nowMs,
  };
  await (input.store ?? await investigationStore()).saveRule(rule);
  return { httpStatus: 200, rule };
}

export async function evaluateStoredRule(ownerId: string, ruleId: string, investigationId: string, store: InvestigationStore) {
  const rule = await store.getRule(ownerId, ruleId);
  const investigation = await readInvestigation(ownerId, investigationId, store);
  if (!rule || !investigation) return null;
  return evaluateMonitoringRule(rule, investigation.report);
}
