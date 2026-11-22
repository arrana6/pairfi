/**
 * New Launch Filter is a product name over the existing new-launch-hunter engine.
 * The saved template stays NEW_LAUNCH_HUNTER. There is no second strategy compiler and no Prisma enum.
 * Evidence is JSON on the suggestion. It is not a fourth database.
 */
import { getTemplate } from "@/lib/agents/definitions/templates";
import type { TemplateId } from "@/lib/agents/definitions/types";
import { resolveAgentTemplateId } from "@/lib/agents/pool-watcher";
import { DISCOVERY_CHAIN_ID, discoveryMarketHref, isDiscoveryMarketRef, marketRefFrom, parseMarketKey } from "@/lib/terminal/market-ref";
import { isAssetAddress, marketScope, withMarketScope } from "@/lib/terminal/market-scope";

export const NEW_LAUNCH_FILTER_ALIAS = "new-launch-filter";
export const NEW_LAUNCH_FILTER_TEMPLATE_ID = "new-launch-hunter" as const satisfies TemplateId;
export const NEW_LAUNCH_FILTER_LOGIC_VERSION = "new-launch-filter.v1";
export const NEW_LAUNCH_FILTER_RULE_SET_ID = "new-launch-hunter";
/** Holder growth on the existing template is measured only on this window. */
export const NEW_LAUNCH_FILTER_WINDOW = "24h" as const;

export type NewLaunchFilterCoverage = "complete" | "incomplete" | "unavailable";

export type NewLaunchFilterMetrics = {
  volumeUsd: number | null;
  volumeQuote: string | null;
  trades: number | null;
  priceChangePct: string | null;
  liquidityUsd: number | null;
};

export type NewLaunchFilterEvidence = {
  marketKey: string;
  venueId: string;
  window: string;
  metrics: NewLaunchFilterMetrics;
  coverage: NewLaunchFilterCoverage;
  txRefs?: string[];
  agentLogicVersion: typeof NEW_LAUNCH_FILTER_LOGIC_VERSION;
  ruleSetId: typeof NEW_LAUNCH_FILTER_RULE_SET_ID;
};

const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

/** Product aliases first, then the Pool Watcher resolver. Unknown strings still return undefined. */
export function resolveProductTemplateId(raw: string | undefined): TemplateId | undefined {
  if (!raw) return undefined;
  if (raw.trim().toLowerCase() === NEW_LAUNCH_FILTER_ALIAS) return NEW_LAUNCH_FILTER_TEMPLATE_ID;
  return resolveAgentTemplateId(raw);
}

export function newLaunchFilterCreateHref(input: {
  marketKey: string;
  asset?: string | null;
  quote?: string | null;
  pairLabel?: string | null;
}): string {
  const params = new URLSearchParams({ template: NEW_LAUNCH_FILTER_ALIAS, window: NEW_LAUNCH_FILTER_WINDOW });
  const ref = parseMarketKey(input.marketKey);
  if (ref && isDiscoveryMarketRef(ref)) params.set("marketKey", ref.marketKey);
  if (isAssetAddress(input.asset)) params.set("asset", input.asset.toLowerCase());
  if (isAssetAddress(input.quote)) params.set("quote", input.quote.toLowerCase());
  const pair = input.pairLabel?.replace(/[;\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 48);
  if (pair) params.set("pair", pair);
  return `/agents/create?${params.toString()}`;
}

export function newLaunchFilterCreateSeed(input: {
  requested: string | undefined;
  templateId: TemplateId | undefined;
  marketKey?: string;
  asset?: string;
  quote?: string;
  pairLabel?: string;
}): { templateId: TemplateId; instructions: string; name: string; notice: string | null } | null {
  const alias = input.requested?.trim().toLowerCase() === NEW_LAUNCH_FILTER_ALIAS;
  const hunter = input.templateId === NEW_LAUNCH_FILTER_TEMPLATE_ID;
  if (!alias && !(hunter && input.marketKey)) return null;
  const template = getTemplate(NEW_LAUNCH_FILTER_TEMPLATE_ID);
  const scope = attachmentScope(input);
  if (scope) {
    return {
      templateId: NEW_LAUNCH_FILTER_TEMPLATE_ID,
      instructions: withMarketScope(template.instructions, scope),
      name: "New Launch Filter",
      notice: "New Launch Filter uses the New Launch Hunter engine and saves this Discovery market on the agent. The attached window is 24h because holder growth in this template is only measured on 24h. The age range stays 0–72 hours, which is tighter than the New board’s 7 days. This is not the browser Watchlist and not Pool Watcher. It does not cover a bonding-curve venue.",
    };
  }
  return {
    templateId: NEW_LAUNCH_FILTER_TEMPLATE_ID,
    instructions: template.instructions,
    name: alias ? "New Launch Filter" : template.title,
    notice: input.marketKey
      ? "This market key was not attached. New Launch Filter saves a Discovery market only when the link includes a valid market key, asset, quote, and pair label. Nothing was stored as a substitute attachment."
      : "New Launch Filter uses the New Launch Hunter engine. Open a Discovery market to attach one. This is not the browser Watchlist and not Pool Watcher. It does not cover a bonding-curve venue.",
  };
}

function attachmentScope(input: {
  marketKey?: string;
  asset?: string;
  quote?: string;
  pairLabel?: string;
}) {
  if (!input.marketKey || !isAssetAddress(input.asset) || !isAssetAddress(input.quote) || !input.pairLabel) return null;
  const ref = parseMarketKey(input.marketKey);
  if (!ref || !isDiscoveryMarketRef(ref)) return null;
  return marketScope({
    chainId: ref.chainId,
    asset: input.asset,
    venueId: ref.venueId,
    poolId: ref.poolId,
    pairLabel: input.pairLabel,
    href: discoveryMarketHref(ref),
    window: NEW_LAUNCH_FILTER_WINDOW,
  });
}

type SignalEvidence = { type: string; available: boolean; evidence: Record<string, unknown> };

/** Stamp a scoped new-launch run. Measured numbers are copied only from available signal evidence. */
export function newLaunchFilterEvidenceFromSignals(input: {
  chainId: number;
  venueId: string;
  poolId: string;
  window: string;
  signals: readonly SignalEvidence[];
}): NewLaunchFilterEvidence | null {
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
    agentLogicVersion: NEW_LAUNCH_FILTER_LOGIC_VERSION,
    ruleSetId: NEW_LAUNCH_FILTER_RULE_SET_ID,
  };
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
  for (const signal of signals) {
    if (!signal.available) continue;
    const direct = signal.evidence.trades;
    if (typeof direct === "number" && Number.isFinite(direct)) return direct;
  }
  const signal = signals.find((row) => row.type === "BUY_SELL_IMBALANCE" && row.available);
  const buy = signal?.evidence.buyCount;
  const sell = signal?.evidence.sellCount;
  if (typeof buy !== "number" || typeof sell !== "number" || !Number.isFinite(buy) || !Number.isFinite(sell)) return null;
  return buy + sell;
}

function measuredTxRefs(signals: readonly SignalEvidence[]): string[] {
  const refs: string[] = [];
  for (const signal of signals) {
    if (!signal.available) continue;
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
