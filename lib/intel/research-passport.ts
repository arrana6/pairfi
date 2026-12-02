/**
 * DEXOMO DYOR Research Passport (Phase 1).
 *
 * A pure, deterministic projection of the validated ask-v1 report (`HostedDyorReport`).
 * It performs no I/O, calls no model and invents no values: every populated fact cites
 * evidence IDs from the source report, and anything the report does not establish is
 * returned as `unknown` with a reason. Timestamps come only from source evidence.
 */
import { z } from "zod";
import { assertNoInvestmentAdvice } from "./policy";
import type { HostedDyorReport } from "./report-contract";

export const RESEARCH_PASSPORT_VERSION = "research-passport-v1" as const;
/** Same freshness gate Ask uses for "now/currently" claims (lib/intel/ask.ts). */
export const PASSPORT_RECENT_MS = 900_000;
export const PASSPORT_LIMITS = { ledger: 300, swaps: 18, observations: 40, suggestions: 8, supports: 6, metricsPerMarket: 12 } as const;

/** Public explorer origins (mirrors lib/chain/config.ts). Reference links only, never evidence. */
export const PASSPORT_EXPLORERS = { 4663: "https://robinhoodchain.blockscout.com", 46630: "https://explorer.testnet.chain.robinhood.com" } as const;
const CHAIN_LABELS = { 4663: "Robinhood Chain · Discovery 4663", 46630: "Robinhood Chain Testnet · Native 46630" } as const;
const VENUE_LABELS: Record<string, string> = { "pairfi-native": "DEXOMO Native", "uniswap-v2": "Uniswap V2", "uniswap-v3": "Uniswap V3", "uniswap-v4": "Uniswap V4" };

/** Key metrics surfaced per market, in display order. Names follow the ask-v1 report. */
const KEY_METRICS = [
  ["current.priceUsd", "Price (USD)", "price"],
  ["current.priceQuote", "Price (quote asset)", "price"],
  ["current.liquidityUsd", "Liquidity (USD)", "liquidity"],
  ["current.volume24hUsd", "24h volume (USD)", "volume24h"],
  ["current.priceChange", "24h price change (%)", "change24h"],
  ["current.transactions", "24h swap events", "activity24h"],
  ["current.buys", "24h buy-side swaps", "activity24h"],
  ["current.sells", "24h sell-side swaps", "activity24h"],
  ["current.holders", "Holder count", "holders"],
  ["current.holderGrowth", "Holder growth (24h)", "holders"],
  ["current.marketAgeSeconds", "Market age (seconds)", "age"],
] as const;

const factState = z.enum(["verified", "partial", "unverified", "unknown"]);
const recency = z.enum(["recent", "historical", "unknown"]);
const ids = z.array(z.string().max(200)).max(200);
const short = z.string().max(600);
const long = z.string().max(4000);
const time = z.string().datetime().nullable();
const href = z.string().max(600).refine(v => (v.startsWith("/") && !v.startsWith("//")) || Object.values(PASSPORT_EXPLORERS).some(o => v.startsWith(`${o}/`)), "unsafe link");
const link = z.object({ label: short, href, kind: z.enum(["dexomo", "explorer"]) }).strict();
const fact = <T extends z.ZodTypeAny>(value: T) => z.object({ value: value.nullable(), state: factState, evidenceIds: ids, observedAt: time, reason: short.nullable() }).strict();
const metricRow = z.object({ name: short, label: short, group: short, value: z.string().max(200).nullable(), unit: short, state: factState, observedAt: time, recency, evidenceIds: ids, reason: short.nullable() }).strict();

export const researchPassportSchema = z.object({
  schemaVersion: z.literal(RESEARCH_PASSPORT_VERSION),
  basedOn: z.object({ schemaVersion: z.literal("ask-v1"), status: z.enum(["available", "partial", "unavailable"]), retrievedAt: z.string().datetime(), window: z.enum(["1h", "6h", "24h", "7d"]), external: z.boolean() }).strict(),
  method: z.object({ kind: z.literal("deterministic-evidence-rules"), description: short }).strict(),
  subject: z.object({ chainId: z.union([z.literal(4663), z.literal(46630)]), chainLabel: short, dataPlane: z.enum(["discovery", "native"]), tokenAddress: z.string().regex(/^0x[0-9a-f]{40}$/), scope: z.enum(["asset", "market"]), marketKey: short.nullable() }).strict(),
  recency: z.object({ label: recency, latestObservationAt: time, earliestObservationAt: time, ageSeconds: z.number().int().nonnegative().nullable(), note: short }).strict(),
  tokenIdentity: z.object({ chainId: z.number().int(), tokenAddress: z.string(), name: fact(short), symbol: fact(short), decimals: fact(z.string().max(10)), totalSupply: fact(z.string().max(200)), references: z.array(link).max(4) }).strict(),
  contractEvidence: z.object({ verifiedSource: fact(z.boolean()), creator: fact(short), checks: z.array(z.object({ id: short, label: short, state: factState, reason: short, evidenceIds: ids }).strict()).max(20) }).strict(),
  marketIntelligence: z.object({
    markets: z.array(z.object({ marketKey: short, venue: short, venueLabel: short, poolId: short, baseToken: z.string(), quoteToken: z.string(), assetSide: z.enum(["base", "quote"]), links: z.array(link).max(4), metrics: z.array(metricRow).max(PASSPORT_LIMITS.metricsPerMarket) }).strict()).max(3),
    observedSwaps: z.array(z.object({ marketKey: short, txHash: short.nullable(), blockNumber: short.nullable(), observedAt: time, side: z.enum(["buy-side", "sell-side", "unknown"]), evidenceId: short, explorerUrl: href.nullable() }).strict()).max(PASSPORT_LIMITS.swaps),
    activity: z.object({ swapCount: z.number().int().nullable(), buyCount: z.number().int().nullable(), sellCount: z.number().int().nullable(), availability: z.enum(["available", "partial", "unavailable"]), reason: short.nullable() }).strict(),
    coverage: z.object({ truncated: z.boolean(), selectionPolicy: long, limitations: z.array(long).max(60), gaps: z.array(long).max(200), contradictions: z.array(long).max(60) }).strict(),
  }).strict(),
  holderEvidence: z.object({ availability: z.enum(["available", "partial", "unavailable"]), holderCount: fact(z.string().max(200)), holderGrowth: fact(z.string().max(200)), sampleSize: fact(z.number().int()), concentration: fact(short), walletAttribution: z.literal("not-in-scope-phase-1"), note: short }).strict(),
  riskAndUncertainty: z.object({
    observations: z.array(z.object({ id: short, kind: z.enum(["historical_data", "missing_liquidity", "unavailable_24h_metric", "unverified_price", "missing_price", "holder_unknown", "contract_unknown", "truncated_scope", "source_unavailable", "contradiction", "external_disabled", "identity_unverified"]), severity: z.enum(["info", "caution"]), text: long, marketKey: short.nullable(), evidenceIds: ids }).strict()).max(PASSPORT_LIMITS.observations),
    unknowns: z.array(long).max(80),
  }).strict(),
  evidenceLedger: z.object({
    entries: z.array(z.object({ evidenceId: short, source: short, sourceType: short, chainId: z.number().int(), reference: z.object({ kind: z.enum(["transaction", "market", "contract", "external"]), value: short, url: href.nullable() }).strict(), blockNumber: short.nullable(), observedAt: time, retrievedAt: z.string().datetime(), verification: factState, supports: z.array(long).max(PASSPORT_LIMITS.supports) }).strict()).max(PASSPORT_LIMITS.ledger),
    sources: z.array(z.object({ id: short, status: short, sourceTimestamp: time, completeness: short, truncated: z.boolean(), reason: long.nullable(), watermarks: z.array(z.object({ name: short, blockNumber: short.nullable(), timestamp: time }).strict()).max(50) }).strict()).max(40),
    totalEvidence: z.number().int().nonnegative(), truncated: z.boolean(),
  }).strict(),
  suggestedResearch: z.array(z.object({ priority: z.number().int().positive(), question: short, whyItMatters: long, basis: z.object({ kind: z.enum(["evidence", "missing_data"]), evidenceIds: ids, reason: long }).strict(), link: link.nullable() }).strict()).max(PASSPORT_LIMITS.suggestions),
  execution: z.object({ trading: z.literal("locked"), signing: z.literal("locked") }).strict(),
  disclaimers: z.array(short).max(10),
}).strict();
export type ResearchPassport = z.infer<typeof researchPassportSchema>;
type FactState = z.infer<typeof factState>;
type Recency = z.infer<typeof recency>;
type Evidence = HostedDyorReport["evidence"][number];
type Metric = HostedDyorReport["metrics"][number];
type Link = z.infer<typeof link>;

/**
 * Null-safe threshold check. A null/unknown metric never satisfies a minimum: callers get
 * "unknown" and must treat it as not matched.
 */
export function compareToMinimum(value: string | null | undefined, minimum: number): "meets" | "below" | "unknown" {
  if (value === null || value === undefined || value === "" || !Number.isFinite(minimum)) return "unknown";
  const n = Number(value);
  if (!Number.isFinite(n)) return "unknown";
  return n >= minimum ? "meets" : "below";
}

export function recencyOf(observedAt: string | null, reference: string): { label: Recency; ageSeconds: number | null } {
  if (!observedAt) return { label: "unknown", ageSeconds: null };
  const t = Date.parse(observedAt), ref = Date.parse(reference);
  if (!Number.isFinite(t) || !Number.isFinite(ref)) return { label: "unknown", ageSeconds: null };
  // A source timestamp after retrieval (beyond 60 s clock skew) is not trusted for recency.
  if (t > ref + 60_000) return { label: "unknown", ageSeconds: null };
  const age = Math.max(0, Math.floor((ref - t) / 1000));
  return { label: ref - t <= PASSPORT_RECENT_MS ? "recent" : "historical", ageSeconds: age };
}

const isTime = (v: unknown): v is string => typeof v === "string" && Number.isFinite(Date.parse(v));
const iso = (v: string) => new Date(v).toISOString();
const maxTime = (values: (string | null | undefined)[]) => values.filter(isTime).map(iso).sort().at(-1) ?? null;
const minTime = (values: (string | null | undefined)[]) => values.filter(isTime).map(iso).sort()[0] ?? null;
const enc = encodeURIComponent;
const trunc = (s: string, n = 590) => s.length > n ? `${s.slice(0, n - 1)}…` : s;
const scalar = (v: unknown): string | null => typeof v === "string" && v.length && v.length <= 200 ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : null;

function evidenceState(e: Evidence | undefined): FactState {
  if (!e) return "unknown";
  if (e.completeness === "complete" && e.evidenceQuality === "high") return "verified";
  if (e.completeness === "partial" || e.evidenceQuality === "medium") return "partial";
  return "unverified";
}

function dexomoLinks(chainId: 4663 | 46630, token: string, market?: { venue: string; poolId: string }): Link[] {
  const out: Link[] = [];
  if (chainId === 4663) {
    out.push({ label: "Discovery asset", href: `/discovery/assets/${enc(token)}`, kind: "dexomo" });
    if (market) out.push({ label: "Discovery market", href: `/discovery/markets/4663/${enc(market.venue)}/${enc(market.poolId)}`, kind: "dexomo" });
  } else {
    out.push({ label: "Native token", href: `/tokens/${enc(token)}`, kind: "dexomo" });
    if (market) out.push({ label: "Native pair", href: `/pairs/${enc(market.poolId)}`, kind: "dexomo" });
  }
  return out;
}

/** Build a Research Passport from an already-validated ask-v1 report. Throws if the result fails the contract or the no-advice policy. */
export function buildResearchPassport(report: HostedDyorReport): ResearchPassport {
  const chainId = report.chainId;
  const token = report.tokenAddress;
  const explorer = PASSPORT_EXPLORERS[chainId];
  const ref = report.generatedAt;
  const byId = new Map(report.evidence.map(e => [e.id, e]));
  const observedAtOf = (evidenceIds: string[]) => maxTime(evidenceIds.map(id => byId.get(id)?.timestamp));
  const metric = (marketKey: string, name: string): Metric | undefined => report.metrics.find(m => m.marketKey === marketKey && m.name === name);

  const metricState = (m: Metric["metric"]): FactState => {
    if (m.value === null) return "unknown";
    const complete = m.evidenceIds.length > 0 && m.evidenceIds.every(id => byId.get(id)?.completeness === "complete");
    if (m.availability === "available" && m.confidence === "high" && complete) return "verified";
    return m.availability === "partial" ? "partial" : "unverified";
  };

  // ---------- Recency (source timestamps only; retrieval times are never treated as observations)
  const sourceTimes = [...report.evidence.filter(e => e.sourceType === "PAIRFI_INDEX" || e.sourceType === "ROBINHOOD_RPC").map(e => e.timestamp), ...report.sources.map(s => s.sourceTimestamp)];
  const latest = maxTime(sourceTimes), earliest = minTime(sourceTimes);
  const overall = recencyOf(latest, ref);
  const recencyNote = overall.label === "recent"
    ? `Latest source observation ${latest} is within 15 minutes of retrieval.`
    : overall.label === "historical"
      ? `Historical data: the latest source observation is ${latest}. These observations do not describe present market conditions.`
      : "No source observation timestamp is available; recency is unknown.";

  // ---------- External evidence (Blockscout) for identity / contract facts
  const blockscout = report.evidence.find(e => e.sourceType === "BLOCKSCOUT");
  const bs = (blockscout?.structuredFact ?? {}) as Record<string, unknown>;
  const external = <T>(value: T | null, what: string) => value === null || !blockscout
    ? { value: null, state: "unknown" as const, evidenceIds: [], observedAt: null, reason: `${what} not established by current sources.` }
    : { value, state: "partial" as const, evidenceIds: [blockscout.id], observedAt: null, reason: "Explorer record without a source snapshot timestamp; not independently verified onchain." };

  const holderSample = report.evidence.find(e => e.sourceName === "Native holder sample");
  const sampleFact = (holderSample?.structuredFact ?? {}) as Record<string, unknown>;
  const supplyFromBlockscout = scalar(bs.totalSupply);
  const supplyFromSample = scalar(sampleFact.totalSupply);
  const totalSupply = supplyFromBlockscout ? external(supplyFromBlockscout, "Total supply")
    : supplyFromSample && holderSample ? { value: supplyFromSample, state: "partial" as const, evidenceIds: [holderSample.id], observedAt: holderSample.timestamp ?? null, reason: "Reported with the Native holder sample; no snapshot timestamp." }
      : { value: null, state: "unknown" as const, evidenceIds: [], observedAt: null, reason: "Total supply not established by current sources." };

  const identityClaimIds = report.tokenIdentity.claims.flatMap(c => c.evidenceIds);
  const nameOrSymbol = (value: string | null, what: string, bsValue: string | null) => {
    if (value === null) return { value: null, state: "unknown" as const, evidenceIds: [], observedAt: null, reason: `${what} not reported by current sources.` };
    const agreeing = blockscout && bsValue !== null && bsValue === value ? blockscout : null;
    return { value: trunc(value, 200), state: agreeing ? "partial" as const : "unverified" as const, evidenceIds: agreeing ? [...identityClaimIds.slice(0, 3), agreeing.id] : identityClaimIds.slice(0, 3), observedAt: null,
      reason: agreeing ? "Index-reported and matched by the explorer record; not read from the contract in this report." : "Index-reported label; not confirmed onchain or by an explorer in this report." };
  };
  const tokenIdentity: ResearchPassport["tokenIdentity"] = {
    chainId, tokenAddress: token,
    name: nameOrSymbol(report.tokenIdentity.name, "Token name", scalar(bs.name)),
    symbol: nameOrSymbol(report.tokenIdentity.symbol, "Token symbol", scalar(bs.symbol)),
    decimals: external(scalar(bs.decimals), "Decimals"),
    totalSupply,
    references: [{ label: "Token on explorer", href: `${explorer}/token/${token}`, kind: "explorer" }, ...dexomoLinks(chainId, token)],
  };

  const verified = typeof bs.verified === "boolean" ? bs.verified : null;
  const contractEvidence: ResearchPassport["contractEvidence"] = {
    verifiedSource: external(verified, "Source-code verification status"),
    creator: external(scalar(bs.creator), "Contract creator"),
    checks: [
      ["owner_privileges", "Owner or admin privileges"], ["mint_authority", "Mint authority"], ["pause_blacklist", "Pause or blacklist functions"],
      ["upgradeability", "Upgradeable proxy"], ["transfer_fees", "Transfer tax or fee logic"],
    ].map(([id, label]) => ({ id, label, state: "unknown" as const, reason: "Not evaluated by current DEXOMO sources; requires contract-level review.", evidenceIds: [] })),
  };

  // ---------- Markets
  const markets = report.scope.contributingMarkets.map(m => ({
    marketKey: m.marketKey, venue: m.venue, venueLabel: VENUE_LABELS[m.venue] ?? m.venue, poolId: m.poolId, baseToken: m.baseToken, quoteToken: m.quoteToken, assetSide: m.assetSide,
    links: dexomoLinks(chainId, token, m),
    metrics: KEY_METRICS.flatMap(([name, label, group]) => {
      const row = metric(m.marketKey, name);
      if (!row) return [];
      const observedAt = observedAtOf(row.metric.evidenceIds);
      const state = metricState(row.metric);
      return [{ name, label, group, value: row.metric.value, unit: trunc(row.metric.unit, 200), state, observedAt, recency: recencyOf(observedAt, ref).label, evidenceIds: row.metric.evidenceIds.slice(0, 200),
        reason: row.metric.value === null ? trunc(row.metric.reason ?? "Not provided by the source for this market.") : state === "verified" ? null : "Value is reported, but its supporting evidence is incomplete or low quality." }];
    }),
  }));

  const swaps = report.evidence.filter(e => e.rawFact === "Observed swap in a bounded sample")
    .sort((a, b) => (b.timestamp ?? "").localeCompare(a.timestamp ?? "")).slice(0, PASSPORT_LIMITS.swaps)
    .map(e => {
      const sf = e.structuredFact as Record<string, unknown>;
      const market = report.scope.contributingMarkets.find(m => m.marketKey === e.marketKey);
      const side = sf.side === "BUY" || sf.side === "SELL" ? ((market?.assetSide ?? "base") === "base" ? sf.side === "BUY" : sf.side === "SELL") ? "buy-side" as const : "sell-side" as const : "unknown" as const;
      return { marketKey: e.marketKey ?? "", txHash: e.txHash, blockNumber: e.blockNumber, observedAt: isTime(e.timestamp) ? iso(e.timestamp) : null, side, evidenceId: e.id,
        explorerUrl: e.txHash && /^0x[0-9a-fA-F]{64}$/.test(e.txHash) ? `${explorer}/tx/${e.txHash}` : null };
    });

  // ---------- Holders
  const holderMetric = (name: string, label: string) => {
    const rows = report.scope.contributingMarkets.map(m => metric(m.marketKey, name)).filter((r): r is Metric => Boolean(r));
    const known = rows.find(r => r.metric.value !== null);
    if (!known) return { value: null, state: "unknown" as const, evidenceIds: [], observedAt: null, reason: `${label} not established by current sources.` };
    return { value: known.metric.value, state: metricState(known.metric), evidenceIds: known.metric.evidenceIds.slice(0, 200), observedAt: observedAtOf(known.metric.evidenceIds), reason: `Reported for ${known.marketKey}; may not cover every holder.` };
  };
  const sampleHolders = Array.isArray(sampleFact.holders) ? sampleFact.holders.length : null;
  const holderEvidence: ResearchPassport["holderEvidence"] = {
    availability: holderSample ? "partial" : report.holderIntelligence.availability,
    holderCount: holderMetric("current.holders", "Holder count"),
    holderGrowth: holderMetric("current.holderGrowth", "Holder growth"),
    sampleSize: holderSample && sampleHolders !== null ? { value: sampleHolders, state: "partial", evidenceIds: [holderSample.id], observedAt: null, reason: "Bounded public holder sample; not a complete census." }
      : { value: null, state: "unknown", evidenceIds: [], observedAt: null, reason: "No holder sample is available from current sources." },
    concentration: { value: null, state: "unknown", evidenceIds: [], observedAt: null, reason: "Holder concentration requires a complete holder census, which current sources do not provide." },
    walletAttribution: "not-in-scope-phase-1",
    note: "Holder data is shown only where sources support it. Wallet identities are not attributed in Phase 1.",
  };

  // ---------- Risk and uncertainty
  const observations: ResearchPassport["riskAndUncertainty"]["observations"] = [];
  const unknowns = new Set<string>();
  const observe = (o: Omit<ResearchPassport["riskAndUncertainty"]["observations"][number], "id">) => {
    if (observations.length < PASSPORT_LIMITS.observations) observations.push({ ...o, id: `${o.kind}:${o.marketKey ?? "asset"}:${observations.length}`, text: trunc(o.text, 3900) });
  };
  if (overall.label !== "recent") observe({ kind: "historical_data", severity: "caution", marketKey: null, evidenceIds: [], text: recencyNote });
  for (const m of markets) {
    const liq = metric(m.marketKey, "current.liquidityUsd");
    if (compareToMinimum(liq?.metric.value, 0) === "unknown") {
      observe({ kind: "missing_liquidity", severity: "caution", marketKey: m.marketKey, evidenceIds: liq?.metric.evidenceIds.slice(0, 20) ?? [], text: `Liquidity for ${m.marketKey} is unknown${m.venue === "uniswap-v3" ? " (concentrated-liquidity pools are not valued by the current source)" : ""}. Unknown liquidity is never treated as meeting any minimum.` });
      unknowns.add(`${m.marketKey}: liquidity`);
    }
    const missing24h = (["current.volume24hUsd", "current.priceChange", "current.transactions"] as const).filter(n => metric(m.marketKey, n)?.metric.value == null);
    if (missing24h.length) {
      observe({ kind: "unavailable_24h_metric", severity: "caution", marketKey: m.marketKey, evidenceIds: [], text: `Uncertified or unavailable 24h metrics for ${m.marketKey}: ${missing24h.map(n => n.replace("current.", "")).join(", ")}.` });
      missing24h.forEach(n => unknowns.add(`${m.marketKey}: ${n.replace("current.", "")}`));
    }
    const price = metric(m.marketKey, "current.priceUsd") ?? metric(m.marketKey, "current.priceQuote");
    if (!price || price.metric.value === null) {
      observe({ kind: "missing_price", severity: "info", marketKey: m.marketKey, evidenceIds: [], text: `No price observation is available for ${m.marketKey}${m.assetSide === "quote" ? " (quote-side asset; base-token prices cannot price it)" : ""}.` });
      unknowns.add(`${m.marketKey}: price`);
    } else if (metricState(price.metric) !== "verified") {
      observe({ kind: "unverified_price", severity: "caution", marketKey: m.marketKey, evidenceIds: price.metric.evidenceIds.slice(0, 20), text: `Price ${price.metric.value} ${price.metric.unit} for ${m.marketKey} has unverified provenance (incomplete or low-quality supporting evidence).` });
    }
  }
  if (tokenIdentity.name.state !== "verified" || tokenIdentity.symbol.state !== "verified") observe({ kind: "identity_unverified", severity: "info", marketKey: null, evidenceIds: identityClaimIds.slice(0, 5), text: "Token name and symbol are index-reported labels and were not read from the contract in this report." });
  observe({ kind: "holder_unknown", severity: "info", marketKey: null, evidenceIds: holderSample ? [holderSample.id] : [], text: "Holder concentration and complete holder count are unknown." });
  unknowns.add("Holder concentration"); if (holderEvidence.holderGrowth.state === "unknown") unknowns.add("Holder growth");
  observe({ kind: "contract_unknown", severity: "info", marketKey: null, evidenceIds: [], text: "Contract permissions (owner, mint, pause, upgradeability, fees) were not evaluated." });
  contractEvidence.checks.forEach(c => unknowns.add(`Contract: ${c.label}`));
  if (report.scope.truncated || report.scope.kind === "asset") observe({ kind: "truncated_scope", severity: "info", marketKey: null, evidenceIds: [], text: trunc(report.scope.selectionPolicy, 3900) });
  for (const s of report.sources.filter(s => s.status === "unavailable")) observe({ kind: "source_unavailable", severity: "info", marketKey: null, evidenceIds: [], text: `Source ${s.id} was unavailable: ${s.reason ?? "no reason given"}.` });
  for (const c of report.contradictions) observe({ kind: "contradiction", severity: "caution", marketKey: null, evidenceIds: [], text: c });
  if (!report.external) observe({ kind: "external_disabled", severity: "info", marketKey: null, evidenceIds: [], text: "External explorer and listing lookups were disabled for this request." });
  if (tokenIdentity.totalSupply.state === "unknown") unknowns.add("Total supply");
  if (contractEvidence.verifiedSource.state === "unknown") unknowns.add("Contract source verification");

  // ---------- Evidence ledger
  const supports = new Map<string, string[]>();
  const support = (id: string, text: string) => { const list = supports.get(id) ?? []; if (list.length < PASSPORT_LIMITS.supports && !list.includes(text)) list.push(trunc(text, 3900)); supports.set(id, list); };
  for (const section of [report.tokenIdentity, report.marketSummary, report.marketActivity, report.walletActivity, report.supplyActivity, report.holderIntelligence, report.liquidityActivity, report.developerActivity, report.recentChanges, report.externalPresence]) for (const c of section.claims) c.evidenceIds.forEach(id => support(id, c.text));
  for (const m of report.metrics) m.metric.evidenceIds.forEach(id => support(id, `Metric ${m.name} for ${m.marketKey}`));
  if (blockscout) support(blockscout.id, "Explorer token record (identity, supply, verification, creator)");
  const ordered = [...report.evidence].sort((a, b) => Number(supports.has(b.id)) - Number(supports.has(a.id)));
  const entries = ordered.slice(0, PASSPORT_LIMITS.ledger).map(e => ({
    evidenceId: e.id, source: trunc(e.sourceName), sourceType: e.sourceType, chainId: e.chainId,
    reference: e.txHash ? { kind: "transaction" as const, value: e.txHash, url: /^0x[0-9a-fA-F]{64}$/.test(e.txHash) ? `${explorer}/tx/${e.txHash}` : null }
      : e.marketKey ? { kind: "market" as const, value: e.marketKey, url: null }
        : e.url && Object.values(PASSPORT_EXPLORERS).some(o => e.url!.startsWith(`${o}/`)) ? { kind: "external" as const, value: trunc(e.url), url: e.url.length <= 600 ? e.url : null }
          : e.url ? { kind: "external" as const, value: trunc(e.url), url: null }
            : { kind: "contract" as const, value: token, url: `${explorer}/token/${token}` },
    blockNumber: e.blockNumber, observedAt: isTime(e.timestamp) ? iso(e.timestamp) : null, retrievedAt: e.retrievedAt, verification: evidenceState(e),
    supports: supports.get(e.id) ?? ["Context evidence; no claim in this passport depends on it alone."],
  }));
  const sources = report.sources.slice(0, 40).map(s => ({ id: trunc(s.id), status: s.status, sourceTimestamp: isTime(s.sourceTimestamp) ? iso(s.sourceTimestamp) : null, completeness: s.completeness, truncated: s.truncated, reason: s.reason, watermarks: s.watermarks.slice(0, 50).map(w => ({ name: trunc(w.name), blockNumber: w.blockNumber, timestamp: isTime(w.timestamp) ? iso(w.timestamp) : null })) }));

  // ---------- Suggested next research (deterministic, priority ordered, no recommendations)
  const suggestions: Omit<ResearchPassport["suggestedResearch"][number], "priority">[] = [];
  const firstMarket = markets[0];
  if (overall.label !== "recent") suggestions.push({ question: "Has there been market activity after the latest recorded observation?", whyItMatters: "Every figure in this passport is historical; conditions may have changed since the source timestamp.", basis: { kind: "missing_data", evidenceIds: [], reason: recencyNote }, link: firstMarket?.links[1] ?? firstMarket?.links[0] ?? null });
  const unverifiedPrice = observations.find(o => o.kind === "unverified_price");
  if (unverifiedPrice) suggestions.push({ question: "Can the reported price be confirmed from pool reserves or an onchain quote?", whyItMatters: "The price evidence is incomplete, so derived values (market value, changes) inherit that uncertainty.", basis: { kind: "evidence", evidenceIds: unverifiedPrice.evidenceIds, reason: unverifiedPrice.text }, link: markets.find(m => m.marketKey === unverifiedPrice.marketKey)?.links[1] ?? null });
  const noLiquidity = observations.find(o => o.kind === "missing_liquidity");
  if (noLiquidity) suggestions.push({ question: `What liquidity backs ${noLiquidity.marketKey}?`, whyItMatters: "Without liquidity evidence, slippage and the depth behind observed prices are unknown.", basis: { kind: "missing_data", evidenceIds: noLiquidity.evidenceIds, reason: noLiquidity.text }, link: markets.find(m => m.marketKey === noLiquidity.marketKey)?.links[1] ?? null });
  suggestions.push({ question: "Who controls the token contract, and which privileged functions exist?", whyItMatters: "Owner, mint, pause or upgrade powers can change supply or transferability; none were evaluated here.", basis: { kind: contractEvidence.verifiedSource.state === "unknown" ? "missing_data" : "evidence", evidenceIds: contractEvidence.verifiedSource.evidenceIds, reason: contractEvidence.verifiedSource.state === "unknown" ? "Contract verification and permissions are not established by current sources." : `Explorer reports source verification = ${String(contractEvidence.verifiedSource.value)}; permissions remain unevaluated.` }, link: tokenIdentity.references[0] });
  suggestions.push({ question: "How is supply distributed across holders?", whyItMatters: "Concentrated holdings can dominate liquidity and price; concentration is unknown in this passport.", basis: { kind: holderSample ? "evidence" : "missing_data", evidenceIds: holderSample ? [holderSample.id] : [], reason: holderEvidence.sampleSize.reason ?? "No holder census." }, link: chainId === 46630 && firstMarket ? firstMarket.links[1] ?? null : tokenIdentity.references[1] ?? null });
  if (swaps.length) suggestions.push({ question: "What do the cited swap transactions show on the explorer?", whyItMatters: "Reviewing the referenced transactions confirms timing, size and counterparties directly from the chain.", basis: { kind: "evidence", evidenceIds: swaps.slice(0, 5).map(s => s.evidenceId), reason: `${swaps.length} swap(s) observed in a bounded sample; full-window activity is not established.` }, link: swaps[0].explorerUrl ? { label: "First cited transaction", href: swaps[0].explorerUrl, kind: "explorer" } : null });
  const missing24 = observations.find(o => o.kind === "unavailable_24h_metric");
  if (missing24) suggestions.push({ question: "What was activity in the most recent complete window with certified coverage?", whyItMatters: "24h volume, price change or swap counts are uncertified, so recent-window activity cannot be assessed from this report.", basis: { kind: "missing_data", evidenceIds: [], reason: missing24.text }, link: markets.find(m => m.marketKey === missing24.marketKey)?.links[1] ?? null });
  if (chainId === 4663 && markets.length > 1) suggestions.push({ question: "How do the contributing markets differ in price, liquidity and activity?", whyItMatters: "Asset-level research samples up to three markets; differences between venues can explain inconsistent figures.", basis: { kind: "evidence", evidenceIds: report.marketSummary.claims.flatMap(c => c.evidenceIds).slice(0, 10), reason: `${markets.length} contributing markets were sampled.` }, link: { label: "Compare markets", href: `/discovery/compare?keys=${enc(markets.map(m => m.marketKey).join(","))}`, kind: "dexomo" } });

  const passport: ResearchPassport = {
    schemaVersion: RESEARCH_PASSPORT_VERSION,
    basedOn: { schemaVersion: report.schemaVersion, status: report.status, retrievedAt: report.generatedAt, window: report.requestedWindow, external: report.external },
    method: { kind: "deterministic-evidence-rules", description: "Assembled by deterministic rules from cited source evidence. No language model is used." },
    subject: { chainId, chainLabel: CHAIN_LABELS[chainId], dataPlane: chainId === 4663 ? "discovery" : "native", tokenAddress: token, scope: report.scope.kind, marketKey: report.scope.marketKey },
    recency: { label: overall.label, latestObservationAt: latest, earliestObservationAt: earliest, ageSeconds: overall.ageSeconds, note: trunc(recencyNote) },
    tokenIdentity, contractEvidence,
    marketIntelligence: {
      markets, observedSwaps: swaps,
      activity: { swapCount: report.marketActivity.swapCount, buyCount: report.marketActivity.buyCount, sellCount: report.marketActivity.sellCount, availability: report.marketActivity.availability, reason: report.marketActivity.unavailableReason ? trunc(report.marketActivity.unavailableReason) : null },
      coverage: { truncated: report.truncated, selectionPolicy: report.scope.selectionPolicy, limitations: report.limitations.slice(0, 60), gaps: report.gaps.slice(0, 200), contradictions: report.contradictions.slice(0, 60) },
    },
    holderEvidence,
    riskAndUncertainty: { observations, unknowns: [...unknowns].slice(0, 80) },
    evidenceLedger: { entries, sources, totalEvidence: report.evidence.length, truncated: report.evidence.length > entries.length },
    suggestedResearch: suggestions.slice(0, PASSPORT_LIMITS.suggestions).map((s, i) => ({ ...s, priority: i + 1 })),
    execution: { trading: "locked", signing: "locked" },
    disclaimers: [
      "Research only. DEXOMO does not provide investment advice or buy/sell recommendations.",
      "Assembled by deterministic rules from cited evidence; not generated by a language model.",
      "Historical observations are labelled with their source timestamps and do not describe present conditions.",
      "Unknown values are shown as unknown and never count as meeting a threshold.",
      "Trading and transaction signing are not available from this report.",
    ],
  };
  const parsed = researchPassportSchema.parse(passport);
  assertNoInvestmentAdvice(parsed);
  return parsed;
}
