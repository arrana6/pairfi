/**
 * Reads the shared Terminal intelligence response.
 * Why Now evidence is a typed condition with numerical operands, never a trade instruction.
 * Discovery market pages use `describeTerminalWhyNow` and the same windows the page shows.
 */
import type { DiscoveryFreshness, DiscoveryTerminalWindows, DiscoveryWindowMetrics } from "@/lib/discovery/terminal-metrics";

const WINDOWS = new Set(["5m", "15m", "1h", "6h", "24h"]);
const KINDS = new Set(["window_comparison", "price_liquidity_divergence", "buyer_growth_precedes_price"]);

export type WhyNowEvidenceLine = {
  source: string;
  fact: string;
};

export type WhyNowModel = {
  status: "no-data" | "partial" | "ready";
  whatHappened: string[];
  whyItMatters: string[];
  evidence: WhyNowEvidenceLine[];
  evidenceNote: string | null;
  confidence: string;
  risks: string[];
  invalidation: string[];
  wallets: string;
  social: string;
};

const EMPTY: WhyNowModel = {
  status: "no-data",
  whatHappened: ["No data available."],
  whyItMatters: ["PairFi is not treating this market as a setup, because no intelligence report was returned."],
  evidence: [],
  evidenceNote: "No Why Now evidence records were returned.",
  confidence: "Confidence is not available. No intelligence report was returned.",
  risks: ["No risk observation is available without an intelligence report."],
  invalidation: ["There is no report to invalidate."],
  wallets: "Wallet data unavailable.",
  social: "Social data unavailable.",
};

type Metric = {
  value: string | null;
  unit: string;
  availability: string;
};

type EvidenceRecord = {
  kind: string;
  window: string;
  operands: Record<string, Metric>;
  evidenceIds: string[];
};

type MarketRead = {
  label: string;
  availability: string;
  confidence: string;
  freshness: string;
  whyNow: EvidenceRecord[];
  limitations: string[];
  walletSignals: Array<{ wallet: string; classification: string }>;
  inflow: Metric | null;
  outflow: Metric | null;
};

export function readWhyNow(payload: unknown): WhyNowModel {
  const report = readReport(payload);
  if (!report) return EMPTY;
  if (report.markets.length === 0) {
    return {
      ...EMPTY,
      confidence: `Availability: ${report.availability}. Evidence quality describes supporting evidence, not investment merit.`,
      invalidation: invalidation(report.generatedAt),
    };
  }

  const lines = report.markets.flatMap((market) => market.whyNow.flatMap((item) => describe(market.label, item)));
  const matters = unique(lines.map((line) => line.matters));
  const evidence = lines.map((line) => ({ source: line.source, fact: line.fact }));
  const shown = evidence.slice(0, 8);
  const limitations = unique(report.markets.flatMap((market) => market.limitations));
  const stale = report.markets.some((market) => market.freshness === "stale");
  const ready = evidence.length > 0 && report.availability === "available" && !report.marketsTruncated;
  const qualities = unique(report.markets.map((market) => market.confidence));

  return {
    status: ready ? "ready" : (evidence.length > 0 || report.availability !== "unavailable" ? "partial" : "no-data"),
    whatHappened: lines.length
      ? lines.slice(0, 8).map((line) => line.happened)
      : ["No Why Now condition was met from the available operands."],
    whyItMatters: matters.length
      ? ["These lines are observations from indexed windows. They are not a trade instruction.", ...matters]
      : ["Nothing here is being treated as a setup, because no Why Now condition was available."],
    evidence: shown,
    evidenceNote: evidenceNote(evidence.length, shown.length, report.marketsTruncated),
    confidence: [
      `Evidence quality: ${qualities.join(", ") || "unavailable"}.`,
      `Availability: ${report.availability}.`,
      report.marketsTruncated ? "More markets exist than this read returned." : null,
      stale ? "At least one price sample is older than the freshness window." : null,
      "This describes supporting evidence, not investment merit.",
    ].filter((line): line is string => Boolean(line)).join(" "),
    risks: unique([
      ...limitations,
      stale ? "A price sample used by this read is stale." : null,
      "No risk score is available.",
    ].filter((line): line is string => Boolean(line))),
    invalidation: invalidation(report.generatedAt),
    wallets: walletLine(report.markets),
    social: "Social data unavailable.",
  };
}

const VENUE_ID = /^[a-zA-Z0-9-]{1,64}$/;
const POOL_ID = /^0x(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/;

/** Shell attachments say "pairfi"; observation identity uses pairfi-native. Invalid market ids are omitted so the asset read can still load. */
export function intelligenceQuery(input: { venueId?: string | null; poolId?: string | null }): string {
  const venueId = input.venueId?.trim();
  const poolId = input.poolId?.trim();
  if (!venueId || !poolId) return "";
  const venue = venueId === "pairfi" ? "pairfi-native" : venueId;
  if (!VENUE_ID.test(venue) || !POOL_ID.test(poolId)) return "";
  const params = new URLSearchParams({ venue, poolId });
  return `?${params.toString()}`;
}

function readReport(payload: unknown): { availability: string; generatedAt: string | null; marketsTruncated: boolean; markets: MarketRead[] } | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const root = payload as Record<string, unknown>;
  if (root.schemaVersion !== "1") return null;
  if (Array.isArray(root.markets)) {
    return {
      availability: availability(root.availability),
      generatedAt: text(root.generatedAt),
      marketsTruncated: root.marketsTruncated === true,
      markets: root.markets.flatMap((item) => {
        const market = readMarket(item);
        return market ? [market] : [];
      }),
    };
  }
  const market = readMarket(root);
  if (!market) return null;
  return {
    availability: market.availability,
    generatedAt: text(root.generatedAt),
    marketsTruncated: false,
    markets: [market],
  };
}

function readMarket(value: unknown): MarketRead | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.schemaVersion !== "1" || !Array.isArray(row.whyNow)) return null;
  const identity = row.market && typeof row.market === "object" ? row.market as Record<string, unknown> : {};
  const asset = row.asset && typeof row.asset === "object" ? row.asset as Record<string, unknown> : {};
  const current = row.current && typeof row.current === "object" ? row.current as Record<string, unknown> : {};
  const freshness = row.freshness && typeof row.freshness === "object" ? (row.freshness as { status?: unknown }).status : null;
  return {
    label: marketLabel(text(asset.symbol), text(identity.venue)),
    availability: availability(row.availability),
    confidence: text(row.confidence) ?? "unavailable",
    freshness: text(freshness) ?? "unknown",
    whyNow: row.whyNow.flatMap((item) => {
      const evidence = readEvidence(item);
      return evidence ? [evidence] : [];
    }),
    limitations: Array.isArray(row.limitations) ? row.limitations.flatMap((item) => {
      const line = text(item);
      return line ? [line] : [];
    }) : [],
    walletSignals: Array.isArray(row.walletSignals) ? row.walletSignals.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const signal = item as { wallet?: unknown; classification?: unknown };
      const wallet = text(signal.wallet);
      const classification = text(signal.classification);
      return wallet && classification ? [{ wallet, classification }] : [];
    }) : [],
    inflow: readMetric(current.walletInflow),
    outflow: readMetric(current.walletOutflow),
  };
}

function readEvidence(value: unknown): EvidenceRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const kind = text(row.kind);
  const window = text(row.window);
  if (!kind || !KINDS.has(kind) || !window || !WINDOWS.has(window)) return null;
  const operands = row.operands && typeof row.operands === "object" && !Array.isArray(row.operands)
    ? row.operands as Record<string, unknown>
    : {};
  const parsed: Record<string, Metric> = {};
  for (const [name, operand] of Object.entries(operands)) {
    const metric = readMetric(operand);
    if (metric) parsed[name] = metric;
  }
  return {
    kind,
    window,
    operands: parsed,
    evidenceIds: Array.isArray(row.evidenceIds) ? row.evidenceIds.flatMap((item) => {
      const id = text(item);
      return id ? [id] : [];
    }) : [],
  };
}

function describe(label: string, item: EvidenceRecord): Array<{ happened: string; matters: string; source: string; fact: string }> {
  const prefix = label ? `${label}. ` : "";
  const count = `${item.evidenceIds.length} evidence record${item.evidenceIds.length === 1 ? "" : "s"}.`;
  if (item.kind === "window_comparison") {
    const ratio = metricText(item.operands.ratio);
    const current = metricText(item.operands.current);
    const previous = metricText(item.operands.previous);
    if (!ratio || !current || !previous) return [];
    const fact = `${item.window} volume ratio ${ratio} (current ${current}, previous ${previous}). ${count}`;
    return [{
      happened: `${prefix}${fact}`,
      matters: "Equal-window volume differs from the previous window. This is a comparison, not a trade instruction.",
      source: `${label || "Market"} · Window comparison · ${item.window}`,
      fact,
    }];
  }
  if (item.kind === "price_liquidity_divergence") {
    const price = metricText(item.operands.priceDeltaPct);
    const liquidity = metricText(item.operands.liquidityDeltaPct);
    if (!price || !liquidity) return [];
    const fact = `${item.window}: USD price change ${price} while liquidity change ${liquidity}. ${count}`;
    return [{
      happened: `${prefix}${fact}`,
      matters: "USD price rose while liquidity fell in the same window. This is not a causal claim.",
      source: `${label || "Market"} · Price and liquidity · ${item.window}`,
      fact,
    }];
  }
  const before = metricText(item.operands.buyerGrowthBefore);
  const acceleration = metricText(item.operands.buyerAcceleration);
  const earlier = metricText(item.operands.earlierPriceDeltaPct);
  const price = metricText(item.operands.priceDeltaPct);
  if (!before || !acceleration || !earlier || !price) return [];
  const fact = `${item.window}: earlier buyer growth ${before}, acceleration ${acceleration}, earlier price change ${earlier}, current price change ${price}. Temporal lead is not a causal claim. ${count}`;
  return [{
    happened: `${prefix}${fact}`,
    matters: "Buyer growth accelerated in an earlier disjoint window before a positive price change. Temporal lead is not a causal claim.",
    source: `${label || "Market"} · Buyer growth before price · ${item.window}`,
    fact,
  }];
}

function walletLine(markets: MarketRead[]): string {
  const signals = markets.flatMap((market) => market.walletSignals);
  const inflowWallets = new Set(signals.filter((signal) => signal.classification === "LARGE_INFLOW").map((signal) => signal.wallet.toLowerCase()));
  const outflowWallets = new Set(signals.filter((signal) => signal.classification === "LARGE_OUTFLOW").map((signal) => signal.wallet.toLowerCase()));
  const flows = markets.flatMap((market) => [flowText("inflow", market.inflow), flowText("outflow", market.outflow)]).filter((line): line is string => line != null);
  if (signals.length === 0 && flows.length === 0) return "Wallet data unavailable.";
  const parts = [
    signals.length ? `Observed large inflow wallets: ${inflowWallets.size}.` : null,
    signals.length ? `Observed large outflow wallets: ${outflowWallets.size}.` : null,
    ...flows,
    "Indexed transfer flow; no P&L or wallet skill is inferred.",
  ].filter((part): part is string => part != null);
  return parts.join(" ");
}

function flowText(name: "inflow" | "outflow", metric: Metric | null): string | null {
  if (!metric || metric.availability === "unavailable" || metric.value == null) return null;
  return `Gross pool-boundary ${name}: ${metric.value} ${metric.unit} (${metric.availability}).`;
}

function evidenceNote(total: number, shown: number, truncated: boolean): string | null {
  const notes = [
    total === 0 ? "No Why Now evidence records were returned." : null,
    total > shown ? `Showing ${shown} of ${total} Why Now evidence records.` : null,
    truncated ? "More markets exist than this read returned." : null,
  ].filter((note): note is string => note != null);
  return notes.length ? notes.join(" ") : null;
}

function invalidation(generatedAt: string | null): string[] {
  return [
    "This read is replaced when a newer intelligence report is loaded for this asset.",
    "A Why Now condition is omitted when any operand is unavailable.",
    generatedAt ? `Report generated at ${generatedAt}.` : "Report time was not returned.",
  ];
}

function marketLabel(symbol: string | null, venue: string | null): string {
  return [symbol, venue].filter((part): part is string => Boolean(part)).join(" · ");
}

function readMetric(value: unknown): Metric | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const availabilityValue = availability(row.availability);
  const metricValue = row.value == null ? null : text(row.value);
  return {
    value: metricValue,
    unit: text(row.unit) ?? "",
    availability: availabilityValue,
  };
}

function metricText(metric: Metric | undefined): string | null {
  if (!metric || metric.availability !== "available" || !metric.value) return null;
  return metric.unit ? `${metric.value} ${metric.unit}` : metric.value;
}

function availability(value: unknown): string {
  return value === "available" || value === "partial" || value === "unavailable" ? value : "unavailable";
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function unique(lines: string[]): string[] {
  return [...new Set(lines)];
}

const TERMINAL_WINDOWS = [
  ["m5", "5m"],
  ["h1", "1h"],
] as const;

/**
 * Momentum copy for a Discovery market page. Numbers are copied only from a complete window.
 * A missing window, incomplete coverage, or a null metric is stated as unavailable and is never shown as 0.
 */
export function describeTerminalWhyNow(
  windows: DiscoveryTerminalWindows | null | undefined,
  freshness: DiscoveryFreshness | null | undefined,
): WhyNowModel {
  if (!windows) {
    return {
      ...EMPTY,
      whatHappened: ["Terminal windows unavailable for this market."],
      whyItMatters: ["PairFi is not describing momentum, because this page did not receive terminal windows."],
      evidenceNote: "Terminal windows unavailable. No momentum is inferred.",
      confidence: "Confidence is not available. Terminal windows were not sent.",
      risks: ["No risk observation is available without terminal windows."],
      invalidation: ["A Why Now line is omitted when terminal windows are missing."],
    };
  }

  const reads = TERMINAL_WINDOWS.map(([key, label]) => readTerminalWindow(label, windows[key]));
  const measured = reads.flatMap((read) => read.measured);
  const coverage = reads.map((read) => read.coverage);
  const fresh = terminalFreshness(freshness);
  return {
    status: measured.length > 0 ? "ready" : "partial",
    whatHappened: measured.length > 0 ? measured : coverage,
    whyItMatters: measured.length > 0
      ? ["These lines use the same terminal windows this page shows. They are not a trade instruction."]
      : ["PairFi is not describing momentum, because the terminal windows are not complete."],
    evidence: reads.map((read) => ({
      source: `Terminal windows · ${read.label}`,
      fact: read.measured.length > 0 ? read.measured.join(" ") : read.coverage,
    })),
    evidenceNote: measured.length > 0 ? null : "Incomplete or unavailable windows are shown as coverage only.",
    confidence: `${fresh} Evidence quality is the terminal-window coverage, not investment merit.`,
    risks: ["No risk score is available.", ...coverage.filter((line) => !line.endsWith("complete."))],
    invalidation: [
      "A metric is omitted when its window coverage is not complete or the value is null.",
      "This read follows the terminal windows on this page.",
    ],
    wallets: "Wallet data unavailable.",
    social: "Social data unavailable.",
  };
}

function readTerminalWindow(label: string, metrics: DiscoveryWindowMetrics | undefined): { label: string; coverage: string; measured: string[] } {
  if (!metrics) return { label, coverage: `${label} coverage: unavailable.`, measured: [] };
  const coverage = `${label} coverage: ${metrics.coverage}.`;
  if (metrics.coverage !== "complete") return { label, coverage, measured: [] };
  const measured: string[] = [];
  if (metrics.volumeQuote != null) {
    const usd = metrics.volumeUsd != null ? ` (${metrics.volumeUsd} USD)` : "";
    measured.push(`${label} quote volume ${metrics.volumeQuote}${usd}.`);
  }
  if (typeof metrics.trades === "number") measured.push(`${label} trades ${metrics.trades}.`);
  if (metrics.priceChangePct != null) measured.push(`${label} price change ${metrics.priceChangePct}%.`);
  return { label, coverage, measured };
}

function terminalFreshness(freshness: DiscoveryFreshness | null | undefined): string {
  if (!freshness) return "Freshness unavailable.";
  if (freshness.lastSwapAt) return `Last indexed swap: ${freshness.lastSwapAt}.`;
  if (freshness.metricsAsOf) return `Metrics as of: ${freshness.metricsAsOf}.`;
  return "Freshness present but no swap or metrics anchor.";
}
