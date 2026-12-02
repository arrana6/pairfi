import { reportClaims, ReportError, type HostedDyorReport } from "./report-contract";
import { EVIDENCE_QUALITY, type IntelWindowId } from "./constants";
import { parseWindowId } from "./math";
import type { AskAiDraft, AskContext, AskFact, AskIntent, DyorReport } from "./types";

const INTENT_PATTERNS: Array<{ intent: AskIntent; test: (q: string) => boolean }> = [
  { intent: "evidence", test: (q) => /\b(evidence|show me the evidence|sources?)\b/.test(q) },
  { intent: "deployer", test: (q) => /\b(dev(eloper)?|deployer|creator|what is the (dev|team) doing)\b/.test(q) },
  { intent: "concentration", test: (q) => /\b(concentration|top holders|top-10|top 10|holders own|holder count|percentage)\b/.test(q) },
  { intent: "accumulation", test: (q) => /\baccumulat/.test(q) },
  { intent: "buyers", test: (q) => /\b(who('s| is)? buying|buyers?)\b/.test(q) },
  { intent: "sellers", test: (q) => /\b(who('s| is)? selling|sellers?)\b/.test(q) },
  { intent: "supply", test: (q) => /\b(supply|holders?|where is supply)\b/.test(q) },
  { intent: "liquidity", test: (q) => /\b(liquidity|lp\b|pool (removed|created)|inactive market)\b/.test(q) },
  { intent: "changes", test: (q) => /\b(what changed|changed|last \d+\s*h|today|6h|24h|1h)\b/.test(q) },
  { intent: "markets", test: (q) => /\b(which market|strongest|markets?|venues?|pools?)\b/.test(q) },
  { intent: "external", test: (q) => /\b(coingecko|coinmarketcap|cmc|listed|twitter|github|website|x\.com|\bx\b)\b/.test(q) },
];

export function detectAskIntent(question: string): AskIntent {
  const q = question.toLowerCase();
  for (const row of INTENT_PATTERNS) {
    if (row.test(q)) return row.intent;
  }
  return "overview";
}

export function detectAskWindow(question: string, fallback: IntelWindowId = "24h"): IntelWindowId {
  const q = question.toLowerCase();
  if (/\b7d\b|7 days|week/.test(q)) return "7d";
  if (/\b24h\b|today|last day/.test(q)) return "24h";
  if (/\b6h\b|last 6/.test(q)) return "6h";
  if (/\b1h\b|last hour/.test(q)) return "1h";
  return parseWindowId(fallback);
}

export function buildAskContext(input: {
  report: DyorReport | HostedDyorReport;
  question: string;
  window?: IntelWindowId | string;
}): AskContext {
  if ("schemaVersion" in input.report) return buildHostedAskContext(input.report, input.question);
  const intent = detectAskIntent(input.question);
  const windowId = parseWindowId(input.window ?? detectAskWindow(input.question, input.report.window));
  const facts = selectFacts(input.report, intent);
  const evidenceIds = new Set(facts.flatMap((f) => f.evidenceIds));
  const evidence = input.report.evidence.filter((e) => evidenceIds.has(e.id));
  const unknowns = collectUnknowns(input.report, intent);
  return {
    question: input.question,
    intent,
    window: windowId,
    chainId: input.report.chainId,
    tokenAddress: input.report.tokenAddress,
    facts,
    evidence,
    unknowns,
    sources: evidence.map((e) => ({
      id: e.id,
      sourceType: e.sourceType,
      sourceName: e.sourceName,
      url: e.url,
    })),
  };
}

export function composeAskDraft(context: AskContext): AskAiDraft {
  const observations = context.facts.map((fact) => ({
    text: observedLanguage(fact.claim),
    evidenceQuality: fact.evidenceQuality ?? EVIDENCE_QUALITY.LOW,
    qualityReasons: fact.qualityReasons ?? ["Legacy evidence has no completeness or freshness certificate."],
    evidenceIds: fact.evidenceIds,
  }));
  const summary = context.facts[0]
    ? observedLanguage(context.facts[0].claim)
    : "Data is unavailable for this question in the selected window.";
  return {
    summary,
    observations,
    unknowns: context.unknowns,
    sources: context.sources,
  };
}

function observedLanguage(text: string): string {
  if (/^(Observed|(?:PairFi|DEXOMO) found|Available data shows|No evidence was found|Data is unavailable)/i.test(text)) {
    return text;
  }
  return `Available data shows: ${text}`;
}

function selectFacts(report: DyorReport, intent: AskIntent): AskFact[] {
  switch (intent) {
    case "buyers":
      return [
        ...report.walletActivity.claims.map(toFact("wallet")),
        ...report.marketActivity.claims.filter((c) => /buy-side/.test(c.text)).map(toFact("activity")),
        ...report.flowClassifications.claims.filter((c) => /repeated buy-side/.test(c.text)).map(toFact("classification")),
      ];
    case "sellers":
      return [
        ...report.walletActivity.claims.map(toFact("wallet")),
        ...report.marketActivity.claims.filter((c) => /sell-side/.test(c.text)).map(toFact("activity")),
        ...report.flowClassifications.claims.filter((c) => /repeated sell-side|large distribution|net outflow/.test(c.text)).map(toFact("classification")),
      ];
    case "accumulation":
      return report.flowClassifications.claims
        .filter((c) => /large accumulation|repeated buy-side|net inflow/.test(c.text))
        .map(toFact("accumulation"));
    case "concentration":
      return [
        ...report.holderIntelligence.claims.map(toFact("holders")),
        ...report.recentChanges.claims.filter((c) => /holder count|top-10 holder share/.test(c.text)).map(toFact("changes")),
      ];
    case "deployer":
      return report.developerActivity.claims.map(toFact("developer"));
    case "supply":
      return [
        ...report.supplyActivity.claims.map(toFact("supply")),
        ...report.supplyFlow.claims.map(toFact("supply-flow")),
      ];
    case "liquidity":
      return report.liquidityActivity.claims.map(toFact("liquidity"));
    case "changes":
      return report.recentChanges.claims.map(toFact("changes"));
    case "markets":
      return report.marketSummary.claims.map(toFact("markets"));
    case "external":
      return [
        presenceFact(report, "coingecko"),
        presenceFact(report, "coinmarketcap"),
        presenceFact(report, "x"),
        presenceFact(report, "website"),
        presenceFact(report, "github"),
      ].filter((f): f is AskFact => Boolean(f));
    case "evidence":
      return [
        ...report.tokenIdentity.claims,
        ...report.marketSummary.claims,
        ...report.marketActivity.claims,
      ].map(toFact("evidence"));
    default:
      return [
        ...report.tokenIdentity.claims.slice(0, 3),
        ...report.marketSummary.claims.slice(0, 2),
        ...report.recentChanges.claims.slice(0, 2),
      ].map(toFact("overview"));
  }
}

function toFact(topic: string) {
  return (claim: { text: string; evidenceIds: string[] }): AskFact => ({
    topic,
    claim: claim.text,
    evidenceIds: claim.evidenceIds,
  });
}

function presenceFact(report: DyorReport, key: keyof DyorReport["externalPresence"]): AskFact | null {
  const row = report.externalPresence[key];
  if (!row.evidenceIds.length) return null;
  return {
    topic: "external",
    claim: row.reason
      ? `Data is unavailable or limited for ${key}: ${row.reason}`
      : `DEXOMO found ${key} status ${row.status}.`,
    evidenceIds: row.evidenceIds,
  };
}

function collectUnknowns(report: DyorReport, intent: AskIntent): string[] {
  const out: string[] = [];
  const maybe = (cond: boolean, text: string) => {
    if (cond) out.push(text);
  };
  if (intent === "buyers" || intent === "sellers" || intent === "overview") {
    maybe(report.walletActivity.availability !== "available", "Wallet flow is not available for the selected window.");
    maybe(report.walletActivity.largeBuyerCount == null, "Large-buyer classification was not available.");
  }
  if (intent === "supply" || intent === "concentration" || intent === "overview") {
    maybe(report.holderIntelligence.availability !== "available" && report.supplyActivity.holderConcentration !== "available", "Holder concentration is not available.");
    maybe(report.holderIntelligence.holderCount == null && report.supplyActivity.holderCount == null, "Holder count is not available.");
    maybe(report.holderIntelligence.top10Concentration == null && report.supplyActivity.concentrationObservableTop10 == null, "Top-holder share of supply is not available.");
  }
  if (intent === "accumulation") {
    maybe(!report.flowClassifications.items.some((item) => item.classification === "large_accumulation"), "Evidence does not establish large accumulation in the selected window.");
  }
  if (intent === "deployer" || intent === "overview") {
    maybe(report.developerActivity.availability !== "available", "Deployer-associated activity is not available.");
    maybe(report.developerActivity.tokenMovements !== "available", "A complete transfer history for the deployer-associated address is not available.");
    maybe(report.developerActivity.observedSells === 0 && report.developerActivity.availability === "available", "No sell-side swap by the deployer-associated address was observed in the selected window.");
  }
  if (intent === "external") {
    maybe(report.externalPresence.coinmarketcap.status === "AUTH_REQUIRED", "CoinMarketCap requires CMC_API_KEY.");
    maybe(report.externalPresence.x.status === "AUTH_REQUIRED", "X posts require X_BEARER_TOKEN. DEXOMO does not scrape X.");
  }
  return out;
}

/** Compose only facts certified for the requested intent; never substitute an overview. */
function buildHostedAskContext(report: HostedDyorReport, question: string): AskContext {
  const intent = detectAskIntent(question);
  const marketSpecific = ["buyers", "sellers", "liquidity", "changes"].includes(intent) || /\b(this|selected|exact) (market|pool)\b|\b(price|volume|moving|pumping|dumping)\b/i.test(question);
  if (marketSpecific && report.scope.kind === "asset" && (report.scope.truncated || report.scope.contributingMarkets.length !== 1)) throw new ReportError(409, "AMBIGUOUS_MARKET");
  const now = Date.now();
  const evidenceById = new Map(report.evidence.map(e => [e.id, e]));
  const selected = reportClaims(report).filter(claim => {
    const relevant = claim.topic === intent || intent === "evidence" || (intent === "overview" && ["overview", "markets"].includes(claim.topic));
    if (!relevant) return false;
    const records = claim.evidenceIds.map(id => evidenceById.get(id));
    const latest = Math.max(...records.map(e => e?.timestamp ? Date.parse(e.timestamp) : -Infinity));
    return records.every(Boolean) && (!(claim.freshnessDependent || /\b(now|currently|right now)\b/i.test(question)) || (latest <= now && now - latest <= 900_000));
  });
  // An unrecognized market/causal question must not turn into a successful identity summary.
  const causal = /\bwhy\b|\bcause[ds]?\b|\bbecause\b/i.test(question);
  const unsupportedMarketQuestion = intent === "overview" && marketSpecific;
  const facts = (unsupportedMarketQuestion ? [] : selected).map(claim => ({ topic: claim.topic, claim: claim.text, evidenceIds: claim.evidenceIds,
    evidenceQuality: claim.evidenceQuality, qualityReasons: claim.qualityReasons }));
  const ids = new Set(facts.flatMap(f => f.evidenceIds));
  const evidence = report.evidence.filter(e => ids.has(e.id)).map(e => ({ ...e, marketKey: e.marketKey ?? undefined, timestamp: e.timestamp ?? undefined, txHash: e.txHash ?? undefined, blockNumber: e.blockNumber ?? undefined }));
  const { schemaVersion, status, generatedAt, scope, requestedWindow, effectiveWindow, sources, completeness, gaps, truncated, contradictions, limitations, dataAvailability } = report;
  return { question, intent, window: report.requestedWindow, chainId: report.chainId, tokenAddress: report.tokenAddress, facts, evidence,
    reportMetadata: { schemaVersion, status, generatedAt, scope, requestedWindow, effectiveWindow, sources, completeness, gaps, truncated, contradictions, limitations, dataAvailability },
    unknowns: [...new Set([...limitations, ...gaps, ...contradictions, ...(causal ? ["The cause is unknown; observed changes do not establish causation."] : []),
      ...sources.filter(s => s.status === "unavailable" || s.status === "partial").map(s => s.reason ?? `${s.id} evidence is incomplete.`),
      ...(selected.length < reportClaims(report).filter(c => c.topic === intent).length ? ["Stale or undated evidence cannot support current claims."] : [])])],
    sources: evidence.map(e => ({ id: e.id, sourceType: e.sourceType, sourceName: e.sourceName, url: e.url })) };
}
