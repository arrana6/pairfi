/** Public read contract. This module is pure so clocks and failures are deterministic in fixtures. */
export const FRESH_MS = 60_000;
export const MAX_SNAPSHOT_MS = 300_000;
export const REQUEST_DEADLINE_MS = 10_000;
export type PublicState = "LOADING" | "SUCCESS_EMPTY" | "SUCCESS_DATA" | "NOT_FOUND" | "UPSTREAM_UNAVAILABLE" | "PARTIAL" | "STALE";
export type PublicMeta = {
  available?: boolean;
  source?: string;
  asOf?: string | null;
  coverage?: "complete" | "partial" | "unknown";
  scope?: string;
  issues?: string[];
};
export class PublicReadError extends Error {
  constructor(public status: number, public code = "UPSTREAM_UNAVAILABLE", public retryAt = 0, public identity?: string) {
    super(code);
  }
  get retryable() { return !["CAPABILITY_UNAVAILABLE", "INVALID_FILTER", "INVALID_QUERY", "ENTITY_NOT_FOUND"].includes(this.code) && this.status !== 400; }
}
export type ReadFacts = { empty: boolean; useful: boolean; meta: PublicMeta };
export type PublicView<T = unknown> = {
  state: PublicState; data?: T; empty: boolean; issues: string[]; source: string; scope: string;
  asOf: string | null; receivedAt: number; refreshing: boolean; retryable: boolean; retryAt: number; retryReady: boolean;
};

export function classifyRead<T>(input: {
  data?: T; facts?: ReadFacts; error?: unknown; fetching: boolean; receivedAt: number; now: number; identity?: string;
}): PublicView<T> {
  const { data, facts, error, fetching, receivedAt, now } = input;
  const failure = error instanceof PublicReadError ? error : undefined;
  const meta = facts?.meta;
  const asOf = meta?.asOf && Number.isFinite(Date.parse(meta.asOf)) ? meta.asOf : null;
  const age = now - Math.min(receivedAt || now, asOf ? Date.parse(asOf) : receivedAt || now);
  const issues = [...(meta?.issues ?? [])];
  if (meta?.coverage !== "complete") issues.push("Coverage is incomplete or unknown.");
  if (!asOf) issues.push("Source observation time is unavailable; receipt time does not establish freshness.");
  const usable = data !== undefined && facts && (facts.useful || (facts.empty && meta?.coverage === "complete")) && age <= MAX_SNAPSHOT_MS;
  const base = { empty: Boolean(facts?.empty), issues: [...new Set(issues)], source: meta?.source ?? "PairFi Native", scope: meta?.scope ?? "Requested query", asOf, receivedAt, refreshing: fetching, retryable: failure?.retryable ?? true, retryAt: failure?.retryAt ?? 0, retryReady: now >= (failure?.retryAt ?? 0) };
  // An endpoint 404 has no entity authority. Require the semantic code AND exact requested identity.
  if (failure?.status === 404 && failure.code === "ENTITY_NOT_FOUND" && failure.identity === input.identity && input.identity) {
    return { ...base, state: "NOT_FOUND", retryable: false };
  }
  if (failure?.code === "CAPABILITY_UNAVAILABLE") return { ...base, state: "UPSTREAM_UNAVAILABLE", retryable: false };
  if (usable && (error || age > FRESH_MS)) return { ...base, state: "STALE", data };
  if (usable) return { ...base, state: issues.length ? "PARTIAL" : facts.empty ? "SUCCESS_EMPTY" : "SUCCESS_DATA", data };
  return { ...base, state: fetching ? "LOADING" : "UPSTREAM_UNAVAILABLE", empty: false };
}

const record = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === "object" && !Array.isArray(v));
const array = (v: unknown): v is Record<string, unknown>[] => Array.isArray(v) && v.every(record);
export function readFacts(kind: string, value: unknown): ReadFacts {
  if (!record(value)) throw new PublicReadError(502, "INVALID_RESPONSE");
  const d = value;
  const oldMeta = record(d.meta) ? d.meta : {};
  const raw = record(d.publicData) ? d.publicData : {};
  const warnings = Array.isArray(oldMeta.warnings) ? oldMeta.warnings.filter((x): x is string => typeof x === "string") : [];
  const meta: PublicMeta = {
    available: d.available !== false && raw.available !== false,
    source: typeof raw.source === "string" ? raw.source : "PairFi Native",
    asOf: typeof raw.asOf === "string" ? raw.asOf : null,
    coverage: raw.coverage === "complete" ? "complete" : raw.coverage === "partial" ? "partial" : "unknown",
    scope: typeof raw.scope === "string" ? raw.scope : kind,
    // Do not expose raw provider/configuration diagnostics in public copy.
    issues: [...(warnings.length ? ["Some source data is unavailable."] : []), ...(Array.isArray(raw.issues) ? raw.issues.filter((x): x is string => typeof x === "string") : [])],
  };
  let rows: Record<string, unknown>[] | undefined;
  switch (kind) {
    case "markets": case "home-markets": rows = array(d.markets) ? d.markets : undefined; break;
    case "assets": rows = array(d.assets) ? d.assets : undefined; break;
    case "narratives": rows = array(d.narratives) ? d.narratives : undefined; break;
    case "chart":
      if (!array(d.tradeCandles)) throw new PublicReadError(502, "INVALID_RESPONSE");
      rows = array(d.candles) ? [...d.candles, ...d.tradeCandles] : undefined;
      if (d.history === "partial") meta.issues!.push("Partial history: only the returned observations are available.");
      break;
    case "holders": rows = array(d.holders) ? d.holders : undefined; break;
    case "market":
      if (!record(d.market) || typeof d.market.pairId !== "string" || !record(d.market.base) || !record(d.market.quote)) throw new PublicReadError(502, "INVALID_RESPONSE");
      rows = [d.market]; break;
    case "stats":
      if (!record(d.totals)) throw new PublicReadError(502, "INVALID_RESPONSE");
      rows = [d.totals]; break;
    case "leaderboard": {
      const boards = ["topTraders", "topCreators", "topRelative", "highestVolume", "bestRoi"];
      rows = boards.flatMap(k => array(d[k]) ? d[k] : []);
      const missing = boards.filter(k => !array(d[k]));
      if (missing.length === boards.length || !record(d.methodology)) throw new PublicReadError(502, "INVALID_RESPONSE");
      if (missing.length) { meta.coverage = "partial"; meta.issues!.push("Some ranking boards are unavailable."); }
      break;
    }
    default: throw new PublicReadError(502, "INVALID_RESPONSE");
  }
  if (!rows) throw new PublicReadError(502, "INVALID_RESPONSE");
  const numeric = (v: unknown) => v === null || ((typeof v === "number" || typeof v === "string") && v !== "" && Number.isFinite(Number(v)));
  const invalid = () => { throw new PublicReadError(502, "INVALID_RESPONSE"); };
  const market = (r: Record<string, unknown>) => typeof r.pairId === "string" && record(r.base) && typeof r.base.symbol === "string" && record(r.quote) && typeof r.quote.symbol === "string" && ["priceUsd", "volume24hUsd", "liquidityUsd", "change24h"].every(k => numeric(r[k]));
  if ((kind === "markets" || kind === "market") && !rows.every(market)) invalid();
  if (kind === "home-markets" && (!rows.every(r => r.native === true && r.source === "pairfi" && typeof r.href === "string" && record(r.base) && record(r.quote)) || !numeric(d.count) || !(d.nextOffset === null || Number.isSafeInteger(d.nextOffset)))) invalid();
  if (kind === "assets" && !rows.every(r => typeof r.address === "string" && typeof r.symbol === "string" && numeric(r.marketCount))) invalid();
  if (kind === "narratives" && !rows.every(r => typeof r.slug === "string" && typeof r.name === "string" && Number.isSafeInteger(r.marketCount) && numeric(r.volume24hUsd) && numeric(r.liquidityUsd) && numeric(r.index24h) && array(r.topMarkets) && r.topMarkets.every(market))) invalid();
  if (kind === "chart" && !rows.every(r => typeof r.t === "string" && Number.isFinite(Date.parse(r.t)) && ["o", "h", "l", "c", "cUsd", "v", "mcap"].every(k => numeric(r[k])))) invalid();
  if (kind === "holders" && (!numeric(d.totalSupply) || !rows.every(r => typeof r.wallet === "string" && numeric(r.balance) && numeric(r.share)))) invalid();
  if (kind === "stats" && !["volume24hUsd", "volumeTotalUsd", "tvlUsd", "markets", "tokens", "traders", "quoteAssets"].every(k => numeric(rows[0][k]))) invalid();
  if (kind === "leaderboard" && !rows.every(r => typeof r.wallet === "string")) invalid();
  if (d.nativeError || d.error || meta.available === false || oldMeta.sources && Array.isArray(oldMeta.sources) && oldMeta.sources.includes("none")) {
    if (!rows.length || kind === "stats" || kind === "narratives" && rows.every(r => r.marketCount === 0)) throw new PublicReadError(503, d.code === "CAPABILITY_UNAVAILABLE" ? d.code : "UPSTREAM_UNAVAILABLE");
    meta.coverage = "partial";
    meta.issues!.push("Some requested data is unavailable.");
  }
  if (kind === "narratives" && rows.some(r => Number(r.marketCount) > 0 && r.index24h == null)) meta.issues!.push("Some narrative indexes lack complete return history or positive liquidity weights.");
  if (rows.some(r => r.metricsCoverage === "incomplete")) meta.issues!.push("Some market metrics are unavailable.");
  if (!rows.length && (meta.coverage !== "complete" || warnings.length)) throw new PublicReadError(503, "COVERAGE_UNAVAILABLE");
  return { empty: rows.length === 0, useful: rows.length > 0, meta };
}
