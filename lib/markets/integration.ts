import { dataMode, previewLockTrading } from "@/lib/data/mode";
import { ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID } from "@/lib/chain/config";

/** Additive provenance envelope. Existing payload fields stay in place. */
export const PROVENANCE_SCHEMA = "2026-11-04";
const STALE_MS = 15 * 60 * 1000;
const PAIR_ID = /^0x[0-9a-f]{64}$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;
const NATIVE_VENUES = new Set(["pairfi", "pairfi-native"]);
const EXTERNAL_VENUES = new Set(["uniswap-v2", "uniswap-v3", "uniswap-v4"]);

export type Coverage = "complete" | "incomplete" | "unavailable";
export type Freshness = "fresh" | "stale" | "unknown" | "unavailable";
export type DataState = Freshness | "partial";

export type Provenance = {
  schemaVersion: typeof PROVENANCE_SCHEMA;
  generatedAt: string;
  mode: "demo" | "live";
  chainId: number | null;
  sources: string[];
  coverage: Coverage;
  freshness: Freshness;
  asOf: string | null;
  warnings: string[];
};

export type MarketIdentity = {
  kind: "native" | "external";
  chainId: number;
  chainLabel: string;
  venueId: "pairfi-native" | "uniswap-v2" | "uniswap-v3" | "uniswap-v4";
  venueLabel: string;
  marketKey: string;
  /** Set only for a PairFi pair. Never copied from an external pool id. */
  pairId: string | null;
  /** Set only for an external pool. Never copied from a PairFi pair id. */
  poolId: string | null;
  protocol: "PAIRFI" | "UNISWAP_V2" | "UNISWAP_V3" | "UNISWAP_V4";
  execution: "pairfi-native" | "discovery-only";
  pairLabel: string | null;
};

export type ComparedMarket = {
  identity: MarketIdentity;
  pairLabel: string;
  priceUsd: string | null;
  change24h: string | null;
  relative24h: string | null;
  liquidityUsd: string | null;
  volume24hUsd: string | null;
  trades: number | null;
  lifetimeTrades: number | null;
  createdAt: string | null;
  liquidityBasis: string | null;
  coverage: Coverage;
  freshness: Freshness;
  asOf: string | null;
  source: string;
};

export type CompareBody = {
  markets: unknown[];
  comparisons: ComparedMarket[];
  missing: string[];
  meta: Provenance;
};

type ParsedKey =
  | { ok: true; identity: MarketIdentity }
  | { ok: false; message: string };

export function chainLabel(chainId: number): string {
  if (chainId === ROBINHOOD_TESTNET_CHAIN_ID) return "Robinhood Chain Testnet · 46630";
  if (chainId === ROBINHOOD_CHAIN_ID) return "Robinhood Chain · 4663";
  return `Chain ${chainId}`;
}

export function stateLabel(state: DataState | Coverage): string {
  if (state === "incomplete" || state === "partial") return "Partial";
  if (state === "unavailable") return "Unavailable";
  if (state === "unknown") return "Unknown";
  if (state === "stale") return "Stale";
  if (state === "fresh") return "Fresh";
  return "Complete";
}

/** A missing number stays missing. Live mode does not invent a price, volume, or count. */
export function presentMetric(value: string | number | null | undefined): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

export function classifyFreshness(asOf: string | null | undefined, available: boolean, now = Date.now()): Freshness {
  if (!available) return "unavailable";
  if (!asOf) return "unknown";
  const time = Date.parse(asOf);
  if (!Number.isFinite(time)) return "unknown";
  return now - time > STALE_MS ? "stale" : "fresh";
}

export function classifyCoverage(input: { available: boolean; incomplete?: boolean }): Coverage {
  if (!input.available) return "unavailable";
  if (input.incomplete) return "incomplete";
  return "complete";
}

export function provenance(input: {
  chainId?: number | null;
  sources?: string[];
  coverage?: Coverage;
  asOf?: string | null;
  available?: boolean;
  /** Authoritative discovery freshness. When set, asOf age is not reclassified. */
  freshness?: Freshness;
  warnings?: string[];
  now?: Date;
}): Provenance {
  const available = input.available !== false && input.coverage !== "unavailable";
  const asOf = input.asOf ?? null;
  return {
    schemaVersion: PROVENANCE_SCHEMA,
    generatedAt: (input.now ?? new Date()).toISOString(),
    mode: dataMode(),
    chainId: input.chainId ?? null,
    sources: input.sources ?? [],
    coverage: input.coverage ?? classifyCoverage({ available, incomplete: false }),
    freshness: input.freshness ?? classifyFreshness(asOf, available, (input.now ?? new Date()).getTime()),
    asOf,
    warnings: input.warnings ?? [],
  };
}

function nativeIdentity(pairId: string, pairLabel: string | null = null): MarketIdentity {
  const id = pairId.toLowerCase();
  return {
    kind: "native",
    chainId: ROBINHOOD_TESTNET_CHAIN_ID,
    chainLabel: chainLabel(ROBINHOOD_TESTNET_CHAIN_ID),
    venueId: "pairfi-native",
    venueLabel: "PairFi",
    marketKey: `${ROBINHOOD_TESTNET_CHAIN_ID}:pairfi-native:${id}`,
    pairId: id,
    poolId: null,
    protocol: "PAIRFI",
    execution: "pairfi-native",
    pairLabel,
  };
}

function externalIdentity(chainId: number, venueId: "uniswap-v2" | "uniswap-v3" | "uniswap-v4", poolId: string, pairLabel: string | null = null): MarketIdentity {
  const id = poolId.toLowerCase();
  const label = venueId === "uniswap-v4" ? "Uniswap V4" : venueId === "uniswap-v3" ? "Uniswap V3" : "Uniswap V2";
  const protocol = venueId === "uniswap-v4" ? "UNISWAP_V4" : venueId === "uniswap-v3" ? "UNISWAP_V3" : "UNISWAP_V2";
  return {
    kind: "external",
    chainId,
    chainLabel: chainLabel(chainId),
    venueId,
    venueLabel: label,
    marketKey: `${chainId}:${venueId}:${id}`,
    pairId: null,
    poolId: id,
    protocol,
    execution: "discovery-only",
    pairLabel,
  };
}

/** Chain and venue decide whether the third segment is a pair id or a pool id. */
export function parseMarketKey(raw: string): ParsedKey {
  const parts = raw.trim().split(":");
  if (parts.length < 3) return { ok: false, message: "A market key is chain:venue:id." };
  const chainId = Number(parts[0]);
  const venue = parts[1].trim().toLowerCase();
  const id = parts.slice(2).join(":").trim().toLowerCase();
  if (!Number.isInteger(chainId)) return { ok: false, message: "Market chain is not an integer." };
  if (NATIVE_VENUES.has(venue)) {
    if (chainId !== ROBINHOOD_TESTNET_CHAIN_ID) return { ok: false, message: "A PairFi pairId belongs to chain 46630 and is not an external poolId." };
    if (!PAIR_ID.test(id)) return { ok: false, message: "A PairFi market key requires a pairId. An external pool address is not a pairId." };
    return { ok: true, identity: nativeIdentity(id) };
  }
  if (!EXTERNAL_VENUES.has(venue)) return { ok: false, message: "Venue is not a PairFi or enabled discovery venue." };
  if (chainId !== ROBINHOOD_CHAIN_ID) return { ok: false, message: "An external poolId belongs to chain 4663 and is not a PairFi pairId." };
  const venueId = venue as "uniswap-v2" | "uniswap-v3" | "uniswap-v4";
  if (venueId === "uniswap-v2" && !ADDRESS.test(id)) return { ok: false, message: "A Uniswap V2 poolId is the pool address, not a PairFi pairId." };
  if (venueId === "uniswap-v3" && !ADDRESS.test(id)) return { ok: false, message: "A Uniswap V3 poolId is the pool address, not a PairFi pairId." };
  if (venueId === "uniswap-v4" && !PAIR_ID.test(id)) return { ok: false, message: "A Uniswap V4 poolId is the pool id, not a PairFi pair address." };
  return { ok: true, identity: externalIdentity(chainId, venueId, id) };
}

export function parseNativePairId(raw: string): ParsedKey {
  const id = raw.trim().toLowerCase();
  if (ADDRESS.test(id)) return { ok: false, message: "A native pairId is 32 bytes. An external pool address is not a pairId." };
  if (!PAIR_ID.test(id)) return { ok: false, message: "Invalid PairFi pairId." };
  return { ok: true, identity: nativeIdentity(id) };
}

export type ListFilter = {
  chainId: number | null;
  venue: string | null;
  exact: MarketIdentity | null;
  includeNative: boolean;
  includeDiscovery: boolean;
  queryVenue: string | null;
  warning: string | null;
};

export function parseListFilter(input: {
  surface: "terminal" | "home" | "discovery";
  chainId?: string | null;
  venue?: string | null;
  poolId?: string | null;
}): { ok: true; filter: ListFilter } | { ok: false; message: string } {
  const venue = input.venue?.trim().toLowerCase() || null;
  const poolId = input.poolId?.trim() || null;
  const chainText = input.chainId?.trim() || null;
  let chainId: number | null = null;
  if (chainText) {
    chainId = Number(chainText);
    if (!Number.isInteger(chainId) || (chainId !== ROBINHOOD_CHAIN_ID && chainId !== ROBINHOOD_TESTNET_CHAIN_ID)) {
      return { ok: false, message: "Chain filter is 46630 for PairFi or 4663 for discovery." };
    }
  }
  if (input.surface === "home" && chainId === ROBINHOOD_CHAIN_ID) return { ok: false, message: "Home markets are PairFi-native. Discovery stays on its own routes." };
  if (input.surface === "home" && venue && EXTERNAL_VENUES.has(venue)) return { ok: false, message: "Home markets are PairFi-native. An external venue is not a pair filter." };
  if (input.surface === "discovery" && chainId === ROBINHOOD_TESTNET_CHAIN_ID) return { ok: false, message: "Discovery markets are external. A PairFi pairId is not a poolId." };
  if (input.surface === "discovery" && venue && NATIVE_VENUES.has(venue)) return { ok: false, message: "Discovery markets are external. Filter a Uniswap venue or omit venue." };
  if (poolId && (!chainId || !venue || venue === "all")) return { ok: false, message: "A pool filter needs a chain and a specific venue so a pairId is not read as a poolId." };

  let exact: MarketIdentity | null = null;
  if (poolId && chainId && venue) {
    const parsed = parseMarketKey(`${chainId}:${venue}:${poolId}`);
    if (!parsed.ok) return parsed;
    exact = parsed.identity;
    if (input.surface === "home" && exact.kind !== "native") return { ok: false, message: "Home markets are PairFi-native." };
    if (input.surface === "discovery" && exact.kind !== "external") return { ok: false, message: "Discovery markets are external." };
  }

  const includeNative = input.surface === "home" || (input.surface === "terminal" && chainId !== ROBINHOOD_CHAIN_ID && exact?.kind !== "external");
  const includeDiscovery = input.surface === "discovery" || (input.surface === "terminal" && chainId !== ROBINHOOD_TESTNET_CHAIN_ID && exact?.kind !== "native");
  let warning: string | null = null;
  let queryVenue = venue;
  if (input.surface === "terminal" && chainId === ROBINHOOD_TESTNET_CHAIN_ID && (!venue || venue === "all")) queryVenue = "pairfi";
  if (input.surface === "terminal" && chainId === ROBINHOOD_CHAIN_ID && venue && NATIVE_VENUES.has(venue)) warning = "PairFi is not an external venue on chain 4663.";
  if (input.surface === "terminal" && chainId === ROBINHOOD_TESTNET_CHAIN_ID && venue && EXTERNAL_VENUES.has(venue)) warning = "Uniswap venues are not PairFi markets on chain 46630.";
  return {
    ok: true,
    filter: {
      chainId,
      venue,
      exact,
      includeNative: Boolean(includeNative) && !warning,
      includeDiscovery: Boolean(includeDiscovery) && !warning,
      queryVenue,
      warning,
    },
  };
}

export function matchesChain(rowChainId: number, filter: ListFilter): boolean {
  return filter.chainId == null || rowChainId === filter.chainId;
}

const COMPARE_LIMIT = 4;

export function parseCompareQuery(params: { ids?: string | null; a?: string | null; b?: string | null; markets?: string | null }): { ok: true; identities: MarketIdentity[] } | { ok: false; message: string } {
  const nativeRaw = [...(params.ids ?? params.a ?? "").split(","), params.b ?? ""].map((item) => item.trim()).filter(Boolean);
  const marketRaw = (params.markets ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  const identities: MarketIdentity[] = [];
  const seen = new Set<string>();
  for (const id of nativeRaw) {
    const parsed = parseNativePairId(id);
    if (!parsed.ok) return parsed;
    if (seen.has(parsed.identity.marketKey)) continue;
    seen.add(parsed.identity.marketKey);
    identities.push(parsed.identity);
  }
  for (const key of marketRaw) {
    const parsed = parseMarketKey(key);
    if (!parsed.ok) return parsed;
    if (seen.has(parsed.identity.marketKey)) continue;
    seen.add(parsed.identity.marketKey);
    identities.push(parsed.identity);
  }
  if (!identities.length) return { ok: false, message: "Provide native pair ids or external market keys." };
  if (identities.length > COMPARE_LIMIT) return { ok: false, message: "Compare accepts at most 4 markets." };
  return { ok: true, identities };
}

export async function buildCompareResult(
  identities: MarketIdentity[],
  load: {
    native: (pairId: string) => Promise<{ detail: unknown; compared: ComparedMarket } | null>;
    external: (identity: MarketIdentity) => Promise<ComparedMarket | null>;
  },
  now = new Date(),
): Promise<CompareBody> {
  const markets: unknown[] = [];
  const comparisons: ComparedMarket[] = [];
  const missing: string[] = [];
  for (const identity of identities) {
    if (identity.kind === "native" && identity.pairId) {
      const loaded = await load.native(identity.pairId);
      if (!loaded) missing.push(identity.marketKey);
      else {
        markets.push(loaded.detail);
        comparisons.push(loaded.compared);
      }
    } else if (identity.kind === "external") {
      const loaded = await load.external(identity);
      if (!loaded) missing.push(identity.marketKey);
      else comparisons.push(loaded);
    }
  }
  const asOf = comparisons.map((row) => row.asOf).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
  const unavailable = comparisons.length === 0 && missing.length > 0;
  const incomplete = missing.length > 0 || comparisons.some((row) => row.coverage !== "complete" || row.freshness === "stale" || row.freshness === "unknown");
  return {
    markets,
    comparisons,
    missing,
    meta: provenance({
      chainId: identities.length === 1 ? identities[0].chainId : null,
      sources: [...new Set(comparisons.map((row) => row.source))],
      coverage: unavailable ? "unavailable" : incomplete ? "incomplete" : "complete",
      asOf,
      available: !unavailable,
      warnings: missing.map((key) => `Missing market ${key}`),
      now,
    }),
  };
}

export function identityFromHomeRow(row: { id: string; source: "pairfi" | "discovery"; chainId: number; venueId: string; venueLabel: string; pair: string }): MarketIdentity | null {
  if (row.source === "pairfi") {
    const pairId = row.id.startsWith("pairfi:") ? row.id.slice("pairfi:".length) : "";
    const parsed = parseNativePairId(pairId);
    return parsed.ok ? { ...parsed.identity, pairLabel: row.pair } : null;
  }
  const key = row.id.startsWith("discovery:") ? row.id.slice("discovery:".length) : "";
  const parsed = parseMarketKey(key);
  return parsed.ok ? { ...parsed.identity, pairLabel: row.pair, venueLabel: row.venueLabel } : null;
}

export function comparedFromValues(identity: MarketIdentity, values: {
  pairLabel?: string | null;
  priceUsd?: string | number | null;
  change24h?: string | number | null;
  relative24h?: string | number | null;
  liquidityUsd?: string | number | null;
  volume24hUsd?: string | number | null;
  trades?: number | null;
  lifetimeTrades?: number | null;
  createdAt?: string | null;
  liquidityBasis?: string | null;
  incomplete?: boolean;
  available?: boolean;
  asOf?: string | null;
  source: string;
}, now = Date.now()): ComparedMarket {
  const available = values.available !== false;
  return {
    identity: { ...identity, pairLabel: values.pairLabel ?? identity.pairLabel },
    pairLabel: values.pairLabel ?? identity.pairLabel ?? "—",
    priceUsd: presentMetric(values.priceUsd),
    change24h: presentMetric(values.change24h),
    relative24h: presentMetric(values.relative24h),
    liquidityUsd: presentMetric(values.liquidityUsd),
    volume24hUsd: presentMetric(values.volume24hUsd),
    trades: values.trades == null ? null : values.trades,
    lifetimeTrades: values.lifetimeTrades == null ? null : values.lifetimeTrades,
    createdAt: values.createdAt ?? null,
    liquidityBasis: values.liquidityBasis ?? null,
    coverage: classifyCoverage({ available, incomplete: values.incomplete }),
    freshness: classifyFreshness(values.asOf, available, now),
    asOf: values.asOf ?? null,
    source: values.source,
  };
}

export type AgentEvidenceView = {
  confidence: number | null;
  confidenceLabel: string;
  score: number | null;
  freshness: Freshness;
  coverage: Coverage;
  evidence: string[];
  missing: string[];
  risk: { level: "unknown" | "info" | "watch"; reasons: string[] };
};

/** Presents recorded evidence. Does not invent a risk score or a fresh timestamp. */
export function presentAgentEvidence(input: {
  confidence?: number | null;
  confidenceLabel?: string | null;
  score?: number | null;
  rationale?: string[];
  createdAt?: string | null;
  eligibility?: string | null;
  signalData?: Record<string, unknown> | null;
}, now = Date.now()): AgentEvidenceView {
  const data = input.signalData ?? null;
  const reasoning = data && typeof data.reasoning === "object" && data.reasoning ? data.reasoning as Record<string, unknown> : null;
  const missing = stringList(reasoning?.missing);
  const signals = Array.isArray(data?.signals) ? data.signals : null;
  const evidence = signals
    ? signals.flatMap((signal) => {
        if (!signal || typeof signal !== "object") return [];
        const row = signal as Record<string, unknown>;
        return typeof row.evidence === "string" && row.evidence ? [row.evidence] : [];
      })
    : [];
  const availableSignals = signals?.filter((signal) => signal && typeof signal === "object" && (signal as Record<string, unknown>).available === true).length ?? 0;
  const hasRecord = Boolean(data || (input.rationale && input.rationale.length));
  const incomplete = missing.length > 0 || (signals != null && availableSignals < signals.length);
  const action = typeof data?.suggestedAction === "string" ? data.suggestedAction : null;
  const riskReasons = action === "AVOID" ? (input.rationale?.length ? input.rationale : ["Recorded action is avoid."]) : ["A risk score is not available."];
  return {
    confidence: typeof input.confidence === "number" ? input.confidence : null,
    confidenceLabel: input.confidenceLabel || "unknown",
    score: typeof input.score === "number" ? input.score : null,
    freshness: classifyFreshness(input.createdAt, hasRecord, now),
    coverage: classifyCoverage({ available: hasRecord, incomplete }),
    evidence: evidence.length ? evidence : input.rationale ?? [],
    missing: missing.length ? missing : hasRecord ? [] : ["Evidence details were not recorded."],
    risk: {
      level: action === "AVOID" ? "watch" : input.eligibility === "Not eligible yet" ? "info" : "unknown",
      reasons: riskReasons,
    },
  };
}

export function previewTradingLocked(): boolean {
  return previewLockTrading();
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
}
