/**
 * Pool Watcher is a product name over the existing momentum-scout engine.
 * The saved template stays MOMENTUM_SCOUT. There is no second strategy compiler and no Prisma enum.
 * Evidence is JSON on the suggestion. It is not a fourth database.
 */
import { getTemplate, templateIdFromDb } from "@/lib/agents/definitions/templates";
import { TEMPLATE_IDS, type TemplateId } from "@/lib/agents/definitions/types";
import { DISCOVERY_CHAIN_ID, discoveryMarketHref, discoveryMarketHrefFrom, isDiscoveryMarketRef, marketRefFrom, parseMarketKey } from "@/lib/terminal/market-ref";
import { isAssetAddress, isScopeWindow, marketScope, withMarketScope } from "@/lib/terminal/market-scope";

export const POOL_WATCHER_ALIAS = "pool-watcher";
export const POOL_WATCHER_TEMPLATE_ID = "momentum-scout" as const satisfies TemplateId;
export const POOL_WATCHER_LOGIC_VERSION = "pool-watcher.v1";
export const POOL_WATCHER_RULE_SET_ID = "momentum-scout";

export type PoolWatcherCoverage = "complete" | "incomplete" | "unavailable";

export type PoolWatcherMetrics = {
  volumeUsd: number | null;
  volumeQuote: string | null;
  trades: number | null;
  priceChangePct: string | null;
  liquidityUsd: number | null;
};

export type PoolWatcherEvidence = {
  marketKey: string;
  venueId: string;
  window: string;
  metrics: PoolWatcherMetrics;
  coverage: PoolWatcherCoverage;
  txRefs?: string[];
  agentLogicVersion: typeof POOL_WATCHER_LOGIC_VERSION;
  ruleSetId: typeof POOL_WATCHER_RULE_SET_ID;
};

const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

export function resolveAgentTemplateId(raw: string | undefined): TemplateId | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === POOL_WATCHER_ALIAS) return POOL_WATCHER_TEMPLATE_ID;
  if ((TEMPLATE_IDS as readonly string[]).includes(trimmed)) return trimmed as TemplateId;
  return templateIdFromDb(raw.trim().toUpperCase()) ?? undefined;
}

export function poolWatcherCreateHref(input: {
  marketKey: string;
  asset?: string | null;
  quote?: string | null;
  pairLabel?: string | null;
  window?: string | null;
}): string {
  const params = new URLSearchParams({ template: POOL_WATCHER_ALIAS });
  const ref = parseMarketKey(input.marketKey);
  if (ref && isDiscoveryMarketRef(ref)) params.set("marketKey", ref.marketKey);
  if (isAssetAddress(input.asset)) params.set("asset", input.asset.toLowerCase());
  if (isAssetAddress(input.quote)) params.set("quote", input.quote.toLowerCase());
  const pair = input.pairLabel?.replace(/[;\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 48);
  if (pair) params.set("pair", pair);
  if (input.window && isScopeWindow(input.window)) params.set("window", input.window);
  return `/agents/create?${params.toString()}`;
}

export function poolWatcherCreateSeed(input: {
  requested: string | undefined;
  templateId: TemplateId | undefined;
  marketKey?: string;
  asset?: string;
  quote?: string;
  pairLabel?: string;
  window?: string;
}): { templateId: TemplateId; instructions: string; name: string; notice: string | null } | null {
  const alias = input.requested?.trim().toLowerCase() === POOL_WATCHER_ALIAS;
  const momentum = input.templateId === POOL_WATCHER_TEMPLATE_ID;
  if (!alias && !(momentum && input.marketKey)) return null;
  const template = getTemplate(POOL_WATCHER_TEMPLATE_ID);
  const scope = attachmentScope(input);
  if (scope) {
    return {
      templateId: POOL_WATCHER_TEMPLATE_ID,
      instructions: withMarketScope(template.instructions, scope),
      name: "Pool Watcher",
      notice: "Pool Watcher uses the Momentum Scout engine and saves this Discovery market on the agent. It is not the browser Watchlist.",
    };
  }
  return {
    templateId: POOL_WATCHER_TEMPLATE_ID,
    instructions: template.instructions,
    name: alias ? "Pool Watcher" : template.title,
    notice: input.marketKey
      ? "This market key was not attached. Pool Watcher saves a Discovery market only when the link includes a valid market key, asset, quote, pair label, and window. Nothing was stored as a substitute attachment."
      : "Pool Watcher uses the Momentum Scout engine. Open a Discovery market to attach one. This is not the browser Watchlist.",
  };
}

function attachmentScope(input: {
  marketKey?: string;
  asset?: string;
  quote?: string;
  pairLabel?: string;
  window?: string;
}) {
  if (!input.marketKey || !isAssetAddress(input.asset) || !isAssetAddress(input.quote) || !input.pairLabel || !input.window || !isScopeWindow(input.window)) return null;
  const ref = parseMarketKey(input.marketKey);
  if (!ref || !isDiscoveryMarketRef(ref)) return null;
  return marketScope({
    chainId: ref.chainId,
    asset: input.asset,
    venueId: ref.venueId,
    poolId: ref.poolId,
    pairLabel: input.pairLabel,
    href: discoveryMarketHref(ref),
    window: input.window,
  });
}

type SignalEvidence = { type: string; available: boolean; evidence: Record<string, unknown> };

/** Stamp a scoped momentum run. Measured numbers are copied only from available signal evidence. */
export function poolWatcherEvidenceFromSignals(input: {
  chainId: number;
  venueId: string;
  poolId: string;
  window: string;
  signals: readonly SignalEvidence[];
}): PoolWatcherEvidence | null {
  const ref = marketRefFrom({ chainId: input.chainId, venueId: input.venueId, poolId: input.poolId });
  if (!ref || ref.chainId !== DISCOVERY_CHAIN_ID || !isDiscoveryMarketRef(ref)) return null;
  const volumeUsd = measuredNumber(input.signals, "VOLUME_GROWTH", "volumeUsd");
  const liquidityUsd = measuredNumber(input.signals, "LIQUIDITY_HEALTH", "liquidityUsd");
  const trades = measuredTrades(input.signals);
  const priceChangePct = measuredPrice(input.signals);
  const volumeQuote = measuredText(input.signals, "volumeQuote");
  const measured = volumeUsd != null || liquidityUsd != null || trades != null || priceChangePct != null || volumeQuote != null;
  const txRefs = measuredTxRefs(input.signals);
  return {
    marketKey: ref.marketKey,
    venueId: ref.venueId,
    window: input.window,
    metrics: {
      volumeUsd: measured ? volumeUsd : null,
      volumeQuote: measured ? volumeQuote : null,
      trades: measured ? trades : null,
      priceChangePct: measured ? priceChangePct : null,
      liquidityUsd: measured ? liquidityUsd : null,
    },
    coverage: measured ? "complete" : "unavailable",
    ...(txRefs.length > 0 ? { txRefs } : {}),
    agentLogicVersion: POOL_WATCHER_LOGIC_VERSION,
    ruleSetId: POOL_WATCHER_RULE_SET_ID,
  };
}

export function notificationTarget(evidence: Record<string, unknown> | null | undefined, agentsHref: string): string {
  const key = evidence && typeof evidence.marketKey === "string" ? evidence.marketKey : null;
  return (key ? discoveryMarketHrefFrom(key) : null) ?? agentsHref;
}

function measuredNumber(signals: readonly SignalEvidence[], type: string, key: string): number | null {
  const signal = signals.find((row) => row.type === type && row.available);
  const value = signal?.evidence[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function measuredText(signals: readonly SignalEvidence[], key: string): string | null {
  for (const signal of signals) {
    if (!signal.available) continue;
    const value = signal.evidence[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function measuredPrice(signals: readonly SignalEvidence[]): string | null {
  for (const signal of signals) {
    if (!signal.available) continue;
    const value = signal.evidence.priceChangePct;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function measuredTrades(signals: readonly SignalEvidence[]): number | null {
  const signal = signals.find((row) => row.type === "BUY_SELL_IMBALANCE" && row.available);
  const buy = signal?.evidence.buyCount;
  const sell = signal?.evidence.sellCount;
  if (typeof buy !== "number" || typeof sell !== "number" || !Number.isFinite(buy) || !Number.isFinite(sell)) return null;
  return buy + sell;
}

function measuredTxRefs(signals: readonly SignalEvidence[]): string[] {
  const refs: string[] = [];
  for (const signal of signals) {
    const single = signal.evidence.txHash;
    if (typeof single === "string" && TX_HASH.test(single)) refs.push(single.toLowerCase());
    const many = signal.evidence.txRefs;
    if (!Array.isArray(many)) continue;
    for (const item of many) {
      if (typeof item === "string" && TX_HASH.test(item)) refs.push(item.toLowerCase());
    }
  }
  return [...new Set(refs)];
}
