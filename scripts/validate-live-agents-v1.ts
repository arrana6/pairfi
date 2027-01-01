import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { decideAdminReview, decideApproval, displayProposalStatus, V1_APPROVAL_POLICY } from "../lib/agents/live/builder/approval";
import { evaluatePreflight, type ChainSnapshot } from "../lib/agents/live/builder/preflight";
import { secondaryPairPath } from "../lib/agents/live/builder/handoff";
import { pairFiSecondaryPairStrategy, strategyFor } from "../lib/agents/live/builder/strategy";
import { dyorContextFromQuery, dyorHref, dyorMissingContext, DYOR_MODE } from "../lib/agents/live/dyor/context";
import { generatePairScoutSuggestions, SUGGESTION_TTL_MS } from "../lib/agents/live/scout/generate";
import type { NativePairSignal, QuoteCandidate } from "../lib/agents/live/scout/signals";
import { createExternalStockTrendProvider, missingExternalStockTrend, parseTrendSignals } from "../lib/agents/live/trends/external-stock";
import { withSuggestionExpiry } from "../lib/agents/live/types";
import { TRADE_COPILOT, AUTONOMOUS_TRADER } from "../lib/agents/catalog";

const now = new Date("2026-09-29T12:00:00.000Z");
const base = "0x1111111111111111111111111111111111111111";
const weth = "0x2222222222222222222222222222222222222222";
const usdg = "0x3333333333333333333333333333333333333333";
const creator = "0x4444444444444444444444444444444444444444";

function pair(overrides: Partial<NativePairSignal> = {}): NativePairSignal {
  return {
    pairId: "pair-1",
    baseToken: base,
    baseSymbol: "PAIR",
    quoteAsset: weth,
    quoteSymbol: "WETH",
    status: "GRADUATED",
    isPrimary: true,
    volume24hUsd: "1200",
    tradeCount: 12,
    buyCount: 8,
    sellCount: 4,
    priceUsd: "0.2",
    launchPriceUsd: "0.1",
    lastTradeAt: "2026-09-29T11:00:00.000Z",
    creator,
    ...overrides,
  };
}

function quote(overrides: Partial<QuoteCandidate> = {}): QuoteCandidate {
  return { address: usdg, symbol: "USDG", status: "ACTIVE", oracleStatus: "HEALTHY", type: "STABLECOIN", ...overrides };
}

const unavailableTrend = { available: false as const, provider: "external-stock-trend", reason: "External stock trend API credentials are not configured." };

function snapshot(overrides: Partial<ChainSnapshot> = {}): ChainSnapshot {
  return {
    chainId: 46630,
    expectedChainId: 46630,
    baseToken: base,
    quoteAsset: usdg,
    caller: creator,
    pairFiNative: true,
    indexedToken: true,
    creator,
    primaryRead: "ok",
    primaryPairId: "0xabc",
    primaryStatus: "GRADUATED",
    primaryGraduationRequired: true,
    quoteStatus: "ACTIVE",
    quoteOracleHealthy: true,
    duplicatePair: false,
    callerIsCreator: true,
    callerIsAssetManager: false,
    callerIsSuperAdmin: false,
    totalSupply: "1000000000000000000000000000",
    minSeed: "50000000000000000000000000",
    seedBps: 500,
    tokenBalance: "60000000000000000000000000",
    activationFee: "1000000",
    feeBalance: "2000000",
    secondaryGraduationTarget: "424242",
    simulationPrepared: true,
    simulationError: null,
    agentSignerRequested: false,
    ...overrides,
  };
}

const scoutSource = readFileSync(new URL("../lib/agents/live/scout/generate.ts", import.meta.url), "utf8");
const signalsSource = readFileSync(new URL("../lib/agents/live/scout/signals.ts", import.meta.url), "utf8");
const preflightSource = readFileSync(new URL("../lib/agents/live/builder/preflight.ts", import.meta.url), "utf8");
const strategySource = readFileSync(new URL("../lib/agents/live/builder/strategy.ts", import.meta.url), "utf8");
const chainSource = readFileSync(new URL("../lib/agents/live/builder/chain-reader.ts", import.meta.url), "utf8");
const dyorRoute = readFileSync(new URL("../app/api/intel/dyor/[chainId]/[address]/route.ts", import.meta.url), "utf8");
const approveRoute = readFileSync(new URL("../app/api/agents/suggestions/[id]/approve/route.ts", import.meta.url), "utf8");
const rejectRoute = readFileSync(new URL("../app/api/agents/suggestions/[id]/reject/route.ts", import.meta.url), "utf8");
const home = readFileSync(new URL("../components/home-view.tsx", import.meta.url), "utf8");
const creatorPage = readFileSync(new URL("../app/(public)/creator/page.tsx", import.meta.url), "utf8");
const agentsPage = readFileSync(new URL("../app/(public)/agents/page.tsx", import.meta.url), "utf8");
const copilotDetail = readFileSync(new URL("../components/agents/agent-detail.tsx", import.meta.url), "utf8");
const header = readFileSync(new URL("../components/site-header.tsx", import.meta.url), "utf8");
const scoutPanel = readFileSync(new URL("../components/agents/live/pair-scout-panel.tsx", import.meta.url), "utf8");
const builderPanel = readFileSync(new URL("../components/agents/live/pair-builder-panel.tsx", import.meta.url), "utf8");
const dyorPanel = readFileSync(new URL("../components/agents/live/dyor-panel.tsx", import.meta.url), "utf8");
const creatorSuggestions = readFileSync(new URL("../components/agents/live/creator-suggestions.tsx", import.meta.url), "utf8");
const tokenPage = readFileSync(new URL("../app/(public)/tokens/[address]/page.tsx", import.meta.url), "utf8");
const handoff = readFileSync(new URL("../components/secondary-pair-handoff.tsx", import.meta.url), "utf8");
const addPairPanel = readFileSync(new URL("../components/add-pair-panel.tsx", import.meta.url), "utf8");
const catalogSource = readFileSync(new URL("../lib/agents/catalog.ts", import.meta.url), "utf8");

const generated = generatePairScoutSuggestions({ now, pairs: [pair()], quotes: [quote()], trends: unavailableTrend });
assert.equal(generated.suggestions.length, 1);
const suggestion = generated.suggestions[0];
assert.equal(suggestion.baseSymbol, "PAIR");
assert.equal(suggestion.quoteSymbol, "USDG");
const unread = generatePairScoutSuggestions({
  now,
  pairs: [pair({ baseSymbol: "" })],
  quotes: [quote({ symbol: "" })],
  trends: unavailableTrend,
});
assert.equal(unread.suggestions[0]?.baseSymbol, "Symbol unavailable");
assert.equal(unread.suggestions[0]?.quoteSymbol, "Symbol unavailable");
assert.ok(unread.suggestions[0]?.rationale.some((line) => line.includes("Symbol unavailable")));
assert.equal(suggestion.eligibility, "Eligible now");
assert.equal(suggestion.status, "SUGGESTED");
assert.equal((suggestion.signalData.external as { available: boolean }).available, false);
assert.equal(suggestion.signalData.volumeChange, null);
assert.ok(suggestion.rationale.some((line) => line.includes("12 indexed trades")));
assert.ok(!suggestion.rationale.some((line) => /volume spike/i.test(line)));
assert.equal(Date.parse(suggestion.expiresAt) - Date.parse(suggestion.createdAt), SUGGESTION_TTL_MS);

const quiet = generatePairScoutSuggestions({
  now,
  pairs: [pair({ tradeCount: 0, buyCount: 0, sellCount: 0, volume24hUsd: "0" })],
  quotes: [quote()],
  trends: unavailableTrend,
});
assert.equal(quiet.suggestions.length, 0);

const missing = generatePairScoutSuggestions({
  now,
  pairs: [pair({ tradeCount: null, buyCount: null, sellCount: null, volume24hUsd: null })],
  quotes: [quote()],
  trends: unavailableTrend,
});
assert.equal(missing.suggestions.length, 0);

const blocked = generatePairScoutSuggestions({
  now,
  pairs: [pair({ status: "ACTIVE_CURVE" })],
  quotes: [quote()],
  trends: unavailableTrend,
});
assert.equal(blocked.suggestions[0].eligibility, "Not eligible yet");
assert.match(blocked.suggestions[0].eligibilityReason ?? "", /Primary market must graduate/);
assert.equal(blocked.suggestions[0].status, "NOT_ELIGIBLE");

const stale = generatePairScoutSuggestions({
  now,
  pairs: [pair({ lastTradeAt: "2026-09-01T11:00:00.000Z" })],
  quotes: [quote()],
  trends: unavailableTrend,
});
assert.equal(stale.suggestions[0].signalData.stale, true);
assert.equal(stale.suggestions[0].confidenceLabel, "low");

const expired = withSuggestionExpiry(suggestion, new Date(Date.parse(suggestion.expiresAt) + 1));
assert.equal(expired.status, "EXPIRED");

const provider = missingExternalStockTrend({});
assert.equal(provider?.available, false);
assert.equal(createExternalStockTrendProvider({}).id, "external-stock-trend");
assert.equal(parseTrendSignals({ not: "signals" }), null);
assert.doesNotMatch(scoutSource + signalsSource, /viem|wagmi|writeContract|launchSecondaryPair|privateKey/);

const ready = evaluatePreflight(snapshot());
assert.equal(ready.eligible, true);
assert.equal(ready.checks.find((check) => check.id === "primary-graduated")?.state, "pass");
assert.match(ready.checks.find((check) => check.id === "seed-requirement")?.detail ?? "", /50000000000000000000000000/);
assert.match(ready.checks.find((check) => check.id === "seed-requirement")?.detail ?? "", /5% of live total supply/);
assert.match(ready.checks.find((check) => check.id === "activation-fee")?.detail ?? "", /1000000/);
assert.match(ready.checks.find((check) => check.id === "secondary-target")?.detail ?? "", /424242/);
assert.doesNotMatch(preflightSource, /1000|1_000|50000000|0\.3125|\$1/);

const otherBps = evaluatePreflight(snapshot({ seedBps: 1000, minSeed: "10" }));
assert.match(otherBps.checks.find((check) => check.id === "seed-requirement")?.detail ?? "", /10% of live total supply/);
assert.match(otherBps.checks.find((check) => check.id === "seed-requirement")?.detail ?? "", /minimum seed is 10/);

const notGraduated = evaluatePreflight(snapshot({ primaryStatus: "ACTIVE_CURVE" }));
assert.equal(notGraduated.eligible, false);
assert.equal(notGraduated.checks.find((check) => check.id === "primary-graduated")?.state, "fail");

const duplicate = evaluatePreflight(snapshot({ duplicatePair: true }));
assert.equal(duplicate.checks.find((check) => check.id === "duplicate-pair")?.state, "fail");

const inactiveQuote = evaluatePreflight(snapshot({ quoteStatus: "PAUSED" }));
assert.equal(inactiveQuote.checks.find((check) => check.id === "quote-active")?.state, "fail");
const unhealthy = evaluatePreflight(snapshot({ quoteOracleHealthy: false }));
assert.equal(unhealthy.checks.find((check) => check.id === "quote-oracle")?.state, "fail");

const poorSeed = evaluatePreflight(snapshot({ tokenBalance: "1" }));
assert.equal(poorSeed.checks.find((check) => check.id === "token-balance")?.state, "fail");
const poorFee = evaluatePreflight(snapshot({ feeBalance: "1" }));
assert.equal(poorFee.checks.find((check) => check.id === "fee-balance")?.state, "fail");
assert.match(poorFee.checks.find((check) => check.id === "fee-balance")?.detail ?? "", /insufficient/);

const wrongChain = evaluatePreflight(snapshot({ chainId: 1 }));
assert.equal(wrongChain.checks.find((check) => check.id === "chain")?.state, "fail");

const prepared = pairFiSecondaryPairStrategy.prepare({ baseToken: base, quoteAsset: usdg, seedAmount: ready.checks ? "500" : null, eligible: ready.eligible });
assert.equal(prepared.method, "launchSecondaryPair");
assert.equal(prepared.signer, "creator-wallet");
assert.equal(prepared.agentWallet, null);
assert.equal(prepared.autoSubmit, false);
assert.equal(prepared.calldataReady, true);
assert.doesNotMatch(JSON.stringify(prepared), /privateKey|mnemonic/);
assert.doesNotMatch(strategySource, /walletClient|privateKey|writeContract|sendTransaction/);
assert.doesNotMatch(chainSource, /writeContract|sendTransaction|walletClient|privateKey/);
assert.match(chainSource, /simulateContract/);

const external = strategyFor("external").prepare({ baseToken: base, quoteAsset: usdg, seedAmount: "1", eligible: true });
assert.equal(external.assumesBondingCurve, false);
assert.equal(external.method, null);
assert.equal(external.calldataReady, false);
const routed = strategyFor("routed").prepare({ baseToken: base, quoteAsset: usdg, seedAmount: "1", eligible: true });
assert.equal(routed.assumesPairFiCreator, false);
assert.equal(routed.assumesGraduation, false);
assert.equal(routed.assumesNativeForever, false);

const manual = decideApproval({ eligible: true, category: "other", policy: V1_APPROVAL_POLICY, expired: false });
assert.equal(manual.status, "AWAITING_APPROVAL");
assert.equal(manual.creatorMustSign, true);
assert.equal(decideAdminReview({ current: "AWAITING_APPROVAL", eligible: true, action: "approve" }), "AWAITING_CREATOR");
assert.equal(decideAdminReview({ current: "AWAITING_APPROVAL", eligible: true, action: "reject" }), "REJECTED");
assert.throws(() => decideAdminReview({ current: "AWAITING_APPROVAL", eligible: false, action: "approve" }));
assert.equal(decideApproval({ eligible: false, category: "stock_related", policy: { stock_related: "AUTO_APPROVE", other: "HUMAN_REVIEW" }, expired: false }).status, "ELIGIBILITY_CHECKED");
const auto = decideApproval({ eligible: true, category: "stock_related", policy: { stock_related: "AUTO_APPROVE", other: "HUMAN_REVIEW" }, expired: false });
assert.equal(auto.status, "AWAITING_CREATOR");
assert.equal(auto.skippedAdminReview, true);
assert.notEqual(auto.status, "CREATED");
assert.equal(displayProposalStatus("AWAITING_CREATOR", true, false), "READY_TO_CREATE");
assert.equal(displayProposalStatus("AWAITING_CREATOR", true, true), "CREATED");

assert.equal(DYOR_MODE, "read-only");
// Hosted public DYOR must use the validated remote boundary; the old local
// loader assertion would require restoring the forbidden web-tier DB path.
assert.match(dyorRoute, /readRemoteDyorReport/);
assert.match(dyorRoute, /parseReportRequest/);
assert.doesNotMatch(dyorRoute, /gatherDyorReport|loadDyorBundle|lib\/db|prisma/i);
assert.doesNotMatch(dyorRoute, /writeContract|sendTransaction|privateKey/);
const context = dyorContextFromQuery({ baseToken: base, quoteAsset: usdg, pairId: "pair-1", proposalId: "proposal-1" });
assert.equal(context.baseToken, base);
assert.match(dyorHref(context), /baseToken=/);
assert.match(dyorMissingContext(dyorContextFromQuery({})) ?? "", /will not invent a report/);

assert.match(approveRoute, /adminRoute\(\["SUPER_ADMIN", "ASSET_MANAGER"\]/);
assert.match(rejectRoute, /adminRoute\(\["SUPER_ADMIN", "ASSET_MANAGER"\]/);
assert.doesNotMatch(approveRoute + rejectRoute, /privateKey|writeContract/);
assert.match(agentsPage, /AgentsDirectory/);
assert.match(home, /TerminalAgents/);
assert.match(readFileSync(new URL("../components/terminal/terminal-agents.tsx", import.meta.url), "utf8"), /SuggestionCard/);
assert.match(creatorPage, /CreatorSuggestions/);
const shellNav = readFileSync(new URL("../lib/product/shell-nav.ts", import.meta.url), "utf8");
assert.match(header, /SHELL_NAV/);
assert.match(header, /TERMINAL_HOME_HREF/);
assert.match(shellNav, /id: "terminal", href: "\/", label: "Terminal"/);
assert.match(shellNav, /href: "\/markets"/);
assert.match(shellNav, /label: "Markets"/);
assert.match(readFileSync(new URL("../app/(public)/markets/page.tsx", import.meta.url), "utf8"), /href: "\/launch"/);
assert.match(shellNav, /href: "\/agents", label: "Agents"/);
assert.match(shellNav, /href: "\/portfolio", label: "Portfolio"/);
assert.match(shellNav, /href: "\/docs", label: "Docs"/);
assert.match(shellNav, /href: "\/launchpad"/);
assert.match(shellNav, /label: "Launchpad"/);
assert.match(shellNav, /href: "\/more", label: "More"/);
assert.doesNotMatch(header, /Create Pair|Instant Pair|href: "\/create-pair"/);
assert.match(scoutPanel, /Potential secondary pair/);
assert.match(scoutPanel, /Run DYOR/);
assert.match(scoutPanel, /Review in Pair Builder/);
assert.doesNotMatch(scoutPanel, /create-pair|Create Pair|Instant Pair|launchSecondaryPair|writeContract/);
assert.match(dyorPanel, /read-only/);
assert.doesNotMatch(dyorPanel, /writeContract|launchSecondaryPair|Create Pair|Instant Pair/);
assert.match(builderPanel, /secondaryPairHref/);
assert.match(builderPanel, /Create Secondary Pair/);
assert.match(builderPanel, /unreadPairSymbol/);
assert.match(builderPanel, /readAgentErrorResponse/);
assert.doesNotMatch(builderPanel, /create-pair|Create Pair|Instant Pair|writeContract|launchSecondaryPair/);
assert.match(readFileSync(new URL("../lib/agents/live/service.ts", import.meta.url), "utf8"), /baseSymbol: unreadPairSymbol\(row\.baseSymbol\)/);
assert.match(readFileSync(new URL("../lib/agents/live/review/service.ts", import.meta.url), "utf8"), /unreadPairSymbol\(rev\.baseSymbol\)/);
assert.match(readFileSync(new URL("../components/agents/live/review/review-queue.tsx", import.meta.url), "utf8"), /unreadPairSymbol/);
assert.match(creatorSuggestions, /readAgentErrorResponse/);
assert.match(creatorSuggestions, /unreadPairSymbol/);
assert.match(readFileSync(new URL("../components/agents/live/home-pair-ideas.tsx", import.meta.url), "utf8"), /feed\.reason/);
assert.match(scoutPanel, /unreadPairSymbol/);
assert.match(creatorSuggestions, /Suggested by Pair Scout/);
assert.match(creatorSuggestions, /Run DYOR/);
assert.match(creatorSuggestions, /Review Secondary Pair/);
assert.match(creatorSuggestions, /Waiting for primary graduation/);
assert.doesNotMatch(creatorSuggestions, /create-pair|Create Pair|Instant Pair|launchSecondaryPair/);
assert.match(tokenPage, /SecondaryPairHandoff/);
assert.match(tokenPage, /id="secondary-pairs"/);
assert.match(handoff, /AddPairPanel/);
assert.match(handoff, /secondaryPairHref/);
assert.doesNotMatch(handoff, /launchSecondaryPair|privateKey|writeContract/);
assert.match(addPairPanel, /functionName: "launchSecondaryPair"/);
assert.match(addPairPanel, /Add market/);
assert.match(addPairPanel, /Create secondary pair/);
assert.equal(existsSync(new URL("../app/(public)/create-pair/page.tsx", import.meta.url)), false);
assert.equal(existsSync(new URL("../components/create-pair-flow.tsx", import.meta.url)), false);
assert.doesNotMatch(catalogSource + scoutPanel + builderPanel + creatorSuggestions + handoff, /Instant Pair|Instant Pairs|Create Instant Pair/);
const handoffHref = secondaryPairPath({ baseToken: base, quoteAsset: usdg, proposalId: "proposal-1" });
assert.equal(handoffHref, `/tokens/${base}?quote=${usdg}&proposal=proposal-1#secondary-pairs`);
assert.equal(secondaryPairPath({ baseToken: base, quoteAsset: usdg, proposalId: null }), `/tokens/${base}?quote=${usdg}#secondary-pairs`);
assert.match(copilotDetail, /Coming Soon/);
assert.match(copilotDetail, /Coming Later/);
assert.equal(TRADE_COPILOT.statusLabel, "Coming Soon");
assert.equal(AUTONOMOUS_TRADER.statusLabel, "Coming Later");
assert.equal(TRADE_COPILOT.canExecute, false);
assert.equal(AUTONOMOUS_TRADER.canExecute, false);

console.log("live agents v1: ok");
