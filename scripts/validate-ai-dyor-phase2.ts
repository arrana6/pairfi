/**
 * PairFi AI DYOR phase 2 tests.
 * Deterministic transfer fixtures. No hosted Neon, no chain rescan, no investment advice.
 */
import assert from "node:assert/strict";
import { getAddress } from "viem";
import { buildDyorReport } from "@/lib/intel/aggregator";
import { buildAskContext, composeAskDraft, detectAskIntent } from "@/lib/intel/ask";
import { AVAILABILITY, PROVIDER_STATUS } from "@/lib/intel/constants";
import { claimsMissingEvidence } from "@/lib/intel/evidence";
import { dedupeTransfers, replayLedgers, selectNewTransfers, transferKey } from "@/lib/intel/phase2/model";
import { planTransferRanges } from "@/lib/intel/transfers/logs";
import { forbiddenFieldHits, forbiddenPhraseHits } from "@/lib/intel/policy";
import { providerResult } from "@/lib/intel/providers/types";
import type { DyorBundle, TokenTransferFact } from "@/lib/intel/types";

const CHAIN = 4663;
const NOW = new Date("2026-09-20T12:00:00.000Z");
const TOKEN = getAddress("0x1111111111111111111111111111111111111111").toLowerCase();
const H1 = getAddress("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa").toLowerCase();
const H2 = getAddress("0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb").toLowerCase();
const DEPLOYER = getAddress("0xdddddddddddddddddddddddddddddddddddddddd").toLowerCase();
const H13 = getAddress("0x1313131313131313131313131313131313131313").toLowerCase();
const POOL = getAddress("0x9999999999999999999999999999999999999999").toLowerCase();
const BUYER = getAddress("0xcccccccccccccccccccccccccccccccccccccccc").toLowerCase();

function hourAgo(hours: number): string {
  return new Date(NOW.getTime() - hours * 3600_000).toISOString();
}

function raw(tokens: number): string {
  return (BigInt(tokens) * 10n ** 18n).toString();
}

function transfer(input: {
  from: string;
  to: string;
  tokens: number;
  hoursAgo: number;
  i: number;
  logIndex?: number;
}): TokenTransferFact {
  return {
    chainId: CHAIN,
    tokenAddress: TOKEN,
    from: input.from,
    to: input.to,
    amount: raw(input.tokens),
    txHash: `0x${(input.i + 1).toString(16).padStart(64, "0")}`,
    logIndex: input.logIndex ?? 0,
    blockNumber: String(5000 + input.i),
    timestamp: hourAgo(input.hoursAgo),
  };
}

function baseBundle(extra: Partial<DyorBundle> = {}): DyorBundle {
  return {
    chainId: CHAIN,
    tokenAddress: TOKEN,
    now: NOW,
    asset: {
      id: `${CHAIN}:${TOKEN}`,
      chainId: CHAIN,
      address: TOKEN,
      normalizedAddress: TOKEN,
      name: "Phase",
      symbol: "P2",
      decimals: 18,
      totalSupply: raw(100),
      firstSeenBlock: "100",
      firstSeenAt: hourAgo(90),
      source: "discovery",
      metadataStatus: "RESOLVED",
    },
    pairFiToken: {
      address: TOKEN,
      name: "Phase",
      symbol: "P2",
      totalSupply: raw(100),
      creator: DEPLOYER,
      createdAt: hourAgo(90),
      txHash: `0x${"ab".repeat(32)}`,
      blockNumber: "100",
    },
    pairFiMetadata: null,
    pairFiHolders: null,
    markets: [
      {
        id: "m1",
        chainId: CHAIN,
        marketKey: `${CHAIN}:uniswap-v2:${POOL}`,
        venueId: "uniswap-v2",
        venueName: "Uniswap V2",
        classification: "OTHER_SUPPORTED_DEX",
        poolId: POOL,
        poolAddress: POOL,
        baseAssetId: `${CHAIN}:${TOKEN}`,
        quoteAssetId: `${CHAIN}:quote`,
        quoteAddress: getAddress("0x2222222222222222222222222222222222222222").toLowerCase(),
        quoteSymbol: "WETH",
        quoteDecimals: 18,
        createdBlock: "200",
        createdAt: hourAgo(80),
        status: "ACTIVE",
        liquidity: "10",
        priceQuote: "1",
        priceUsd: null,
        liquidityUsd: null,
        tradeCount: 1,
        lastSwapAt: hourAgo(1),
        createdTxHash: `0x${"cd".repeat(32)}`,
      },
    ],
    swaps: [
      {
        id: "s1",
        marketId: "m1",
        marketKey: `${CHAIN}:uniswap-v2:${POOL}`,
        txHash: `0x${"11".repeat(32)}`,
        logIndex: 1,
        blockNumber: "6001",
        timestamp: hourAgo(1),
        trader: DEPLOYER,
        sender: DEPLOYER,
        baseAmount: raw(1),
        quoteAmount: raw(1),
        priceQuote: "1",
        priceUsd: null,
        side: "SELL",
      },
      {
        id: "s2",
        marketId: "m1",
        marketKey: `${CHAIN}:uniswap-v2:${POOL}`,
        txHash: `0x${"22".repeat(32)}`,
        logIndex: 2,
        blockNumber: "6002",
        timestamp: hourAgo(2),
        trader: BUYER,
        sender: BUYER,
        baseAmount: raw(1),
        quoteAmount: raw(1),
        priceQuote: "1",
        priceUsd: null,
        side: "BUY",
      },
      {
        id: "s3",
        marketId: "m1",
        marketKey: `${CHAIN}:uniswap-v2:${POOL}`,
        txHash: `0x${"33".repeat(32)}`,
        logIndex: 3,
        blockNumber: "6003",
        timestamp: hourAgo(3),
        trader: BUYER,
        sender: BUYER,
        baseAmount: raw(1),
        quoteAmount: raw(1),
        priceQuote: "1",
        priceUsd: null,
        side: "BUY",
      },
    ],
    candles: [],
    liquiditySnapshots: [],
    ...extra,
  };
}

function distribution(): TokenTransferFact[] {
  const rows: TokenTransferFact[] = [
    transfer({ from: "0x0000000000000000000000000000000000000000", to: H1, tokens: 40, hoursAgo: 72, i: 1 }),
    transfer({ from: "0x0000000000000000000000000000000000000000", to: H2, tokens: 20, hoursAgo: 72, i: 2 }),
    transfer({ from: "0x0000000000000000000000000000000000000000", to: DEPLOYER, tokens: 4, hoursAgo: 72, i: 3 }),
  ];
  for (let n = 0; n < 9; n += 1) {
    const wallet = getAddress(`0x${(n + 1).toString(16).padStart(40, "4")}`).toLowerCase();
    rows.push(transfer({ from: "0x0000000000000000000000000000000000000000", to: wallet, tokens: 4, hoursAgo: 72, i: 10 + n }));
  }
  const move = transfer({ from: H1, to: H13, tokens: 36, hoursAgo: 2, i: 40 });
  rows.push(transfer({ from: DEPLOYER, to: POOL, tokens: 2, hoursAgo: 5, i: 30 }));
  rows.push(move);
  rows.push({ ...move });
  return rows;
}

function completeBundle(): DyorBundle {
  return baseBundle({
    transfers: distribution(),
    transferCoverage: {
      completeness: "complete",
      mode: "full_replay",
      coveredFrom: hourAgo(72),
      coveredTo: NOW.toISOString(),
      truncated: false,
    },
    knownPoolAddresses: [POOL],
  });
}

function assertSafe(value: unknown, label: string) {
  assert.deepEqual(forbiddenFieldHits(value), [], `${label} forbidden fields`);
  assert.deepEqual(forbiddenPhraseHits(value), [], `${label} forbidden phrases`);
  assert.deepEqual(claimsMissingEvidence(value), [], `${label} claims missing evidence`);
  const text = JSON.stringify(value).toLowerCase();
  assert.equal(text.includes("investment score"), false, label);
  assert.equal(text.includes("risk score"), false, label);
  assert.equal(text.includes("price prediction"), false, label);
  assert.equal(/\b(safe token|scam)\b/.test(text), false, label);
}

function testDedupe() {
  const rows = distribution();
  const unique = dedupeTransfers(rows);
  assert.equal(unique.length, rows.length - 1);
  const duplicate = rows[rows.length - 1]!;
  assert.equal(unique.filter((row) => transferKey(row) === transferKey(duplicate)).length, 1);
  const again = selectNewTransfers(rows, unique.map((row) => transferKey(row)));
  assert.equal(again.length, 0);
  const ledgers = replayLedgers(rows);
  assert.equal(ledgers.get(H13)?.balance, raw(36));
  assert.equal(ledgers.get(H1)?.balance, raw(4));
  assert.equal(ledgers.get(H13)?.derivable, true);
}

function testRanges() {
  const ranges = planTransferRanges(10n, 25n, 10n);
  assert.deepEqual(ranges, [
    { from: 10n, to: 19n },
    { from: 20n, to: 25n },
  ]);
}

function testWalletFlows() {
  const report = buildDyorReport({ bundle: completeBundle(), window: "24h" });
  const h13 = report.transferActivity.wallets.find((row) => row.wallet === H13);
  const h1 = report.transferActivity.wallets.find((row) => row.wallet === H1);
  assert.equal(report.transferActivity.availability, AVAILABILITY.AVAILABLE);
  assert.ok(h13);
  assert.equal(h13?.received, "36");
  assert.equal(h13?.sent, "0");
  assert.equal(h13?.netFlow, "36");
  assert.equal(h13?.observableBalance, "36");
  assert.equal(h1?.sent, "36");
  assert.equal(h1?.netFlow, "-36");
  assert.equal(h1?.observableBalance, "4");
  assert.ok(h1?.firstObservedAt && Date.parse(h1.firstObservedAt) < Date.parse(hourAgo(24)));
  assert.ok(h13?.latestObservedAt);
  assert.match(h13?.label ?? "", /^wallet 0x/);
  assertSafe(report, "flows");
}

function testWindows() {
  const mint = transfer({ from: "0x0000000000000000000000000000000000000000", to: H1, tokens: 10, hoursAgo: 24 * 10, i: 1 });
  const older = transfer({ from: H1, to: H2, tokens: 3, hoursAgo: 3, i: 2 });
  const recent = transfer({ from: "0x0000000000000000000000000000000000000000", to: H1, tokens: 5, hoursAgo: 0.5, i: 3 });
  const bundle = baseBundle({
    transfers: [mint, older, recent],
    transferCoverage: {
      completeness: "complete",
      mode: "full_replay",
      coveredFrom: hourAgo(24 * 10),
      coveredTo: NOW.toISOString(),
      truncated: false,
    },
    swaps: [],
    pairFiToken: null,
  });
  const hour = buildDyorReport({ bundle, window: "1h" }).transferActivity.wallets.find((row) => row.wallet === H1);
  const six = buildDyorReport({ bundle, window: "6h" }).transferActivity.wallets.find((row) => row.wallet === H1);
  const day = buildDyorReport({ bundle, window: "24h" }).transferActivity.wallets.find((row) => row.wallet === H1);
  const week = buildDyorReport({ bundle, window: "7d" }).transferActivity.wallets.find((row) => row.wallet === H1);
  assert.equal(hour?.netFlow, "5");
  assert.equal(six?.netFlow, "2");
  assert.equal(day?.netFlow, "2");
  assert.equal(week?.netFlow, "2");
  assert.equal(week?.observableBalance, "12");
}

function testHoldersAndConcentration() {
  const report = buildDyorReport({ bundle: completeBundle(), window: "24h" });
  assert.equal(report.holderIntelligence.availability, AVAILABILITY.AVAILABLE);
  assert.equal(report.holderIntelligence.holderCount, 14);
  assert.equal(report.holderIntelligence.top10Concentration, "0.88");
  assert.equal(report.holderIntelligence.top20Concentration, "1");
  assert.equal(report.holderIntelligence.topHolders[0]?.wallet, H13);
  assert.ok(report.holderIntelligence.newLargeHolders.some((row) => row.wallet === H13));
  const day = report.recentChanges.windows.find((row) => row.window === "24h");
  assert.equal(day?.holderCountChange?.current, 14);
  assert.equal(day?.holderCountChange?.previous, 12);
  assert.equal(day?.top10ConcentrationChange?.current, "0.88");
  assert.equal(day?.top10ConcentrationChange?.previous, "0.92");
  assert.equal(day?.largeWalletEntries?.current, 1);
  assert.equal(day?.largeWalletExits?.current, 0);
  assertSafe(report, "holders");
}

function testAccumulationAndDistribution() {
  const report = buildDyorReport({ bundle: completeBundle(), window: "24h" });
  const kinds = report.flowClassifications.items;
  assert.ok(kinds.some((row) => row.classification === "large_accumulation" && row.wallet === H13));
  assert.ok(kinds.some((row) => row.classification === "large_distribution" && row.wallet === H1));
  assert.ok(kinds.some((row) => row.classification === "net_inflow" && row.wallet === H13));
  assert.ok(kinds.some((row) => row.classification === "net_outflow" && row.wallet === H1));
  assert.ok(kinds.some((row) => row.classification === "repeated_buying" && row.wallet === BUYER));
  assert.equal(kinds.some((row) => row.wallet === POOL), false);
  assert.equal(report.supplyFlow.availability, AVAILABILITY.AVAILABLE);
  assert.ok(report.supplyFlow.largeWalletInflows.some((row) => row.wallet === H13 && row.txHash));
  assert.ok(report.supplyFlow.knownPoolInteractions.some((row) => row.wallet === POOL || row.counterparty === DEPLOYER));
  assert.equal(JSON.stringify(report.flowClassifications).toLowerCase().includes("smart money"), false);
}

function testDeployer() {
  const report = buildDyorReport({ bundle: completeBundle(), window: "24h" });
  assert.equal(report.developerActivity.address, DEPLOYER);
  assert.equal(report.developerActivity.relationship, "pairfi_indexed_creator");
  assert.ok(report.developerActivity.observedSells >= 1);
  assert.equal(report.developerActivity.tokenMovements, AVAILABILITY.AVAILABLE);
  assert.equal(report.developerActivity.liquidityInteractions, AVAILABILITY.AVAILABLE);
  const text = report.developerActivity.claims.map((claim) => claim.text).join(" ");
  assert.match(text, /PairFi-indexed creator address/);
  assert.match(text, /not assumed to be the current project team/);
  assert.match(text, /sell-side/);
  assert.match(text, /token transfer/);
  assert.equal(/the current project team is/i.test(text), false);

  const associated = buildDyorReport({
    bundle: baseBundle({
      pairFiToken: null,
      transfers: [transfer({ from: DEPLOYER, to: H1, tokens: 1, hoursAgo: 1, i: 9 })],
      transferCoverage: {
        completeness: "complete",
        mode: "full_replay",
        coveredFrom: hourAgo(2),
        coveredTo: NOW.toISOString(),
        truncated: false,
      },
      swaps: [],
      markets: [],
    }),
    externals: {
      blockscout: providerResult("blockscout", PROVIDER_STATUS.FOUND, AVAILABILITY.FOUND, {
        data: { name: null, symbol: null, decimals: 18, totalSupply: raw(100), verified: null, creator: DEPLOYER, explorerUrl: "https://robinhoodchain.blockscout.com" },
        url: "https://robinhoodchain.blockscout.com",
      }),
      coingecko: providerResult("coingecko", PROVIDER_STATUS.UNAVAILABLE, AVAILABILITY.UNAVAILABLE),
      coinmarketcap: providerResult("coinmarketcap", PROVIDER_STATUS.AUTH_REQUIRED, AVAILABILITY.AUTH_REQUIRED),
      x: providerResult("x", PROVIDER_STATUS.AUTH_REQUIRED, AVAILABILITY.AUTH_REQUIRED),
      website: providerResult("website", PROVIDER_STATUS.NOT_FOUND, AVAILABILITY.NOT_FOUND),
      github: providerResult("github", PROVIDER_STATUS.NOT_FOUND, AVAILABILITY.NOT_FOUND),
    },
  });
  const associatedText = associated.developerActivity.claims.map((claim) => claim.text).join(" ");
  assert.equal(associated.developerActivity.relationship, "deployer_associated");
  assert.match(associatedText, /deployer-associated address/);
  assert.match(associated.developerActivity.label ?? "", /^wallet 0x/);
  assertSafe(associated, "deployer-associated");
}

function testMissingHolders() {
  const report = buildDyorReport({
    bundle: baseBundle({
      transfers: [transfer({ from: H1, to: H2, tokens: 1, hoursAgo: 1, i: 1 })],
      transferCoverage: {
        completeness: "partial",
        mode: "window_only",
        coveredFrom: hourAgo(2),
        coveredTo: NOW.toISOString(),
        truncated: false,
      },
      swaps: [],
      pairFiToken: null,
    }),
    window: "24h",
  });
  assert.equal(report.holderIntelligence.availability, AVAILABILITY.NOT_AVAILABLE);
  assert.equal(report.holderIntelligence.holderCount, null);
  assert.equal(report.holderIntelligence.top10Concentration, null);
  assert.equal(report.holderIntelligence.claims.length, 0);
  const day = report.recentChanges.windows.find((row) => row.window === "24h");
  assert.equal(day?.holderCountChange, undefined);
  assert.equal(day?.top10ConcentrationChange, undefined);
  assertSafe(report, "missing holders");
}

function testEvidenceAndQuestions() {
  const report = buildDyorReport({ bundle: completeBundle(), window: "24h" });
  const flow = report.transferActivity.wallets.find((row) => row.wallet === H13);
  assert.ok(flow);
  const evidence = report.evidence.find((row) => flow?.evidenceIds.includes(row.id));
  assert.ok(evidence);
  assert.ok(evidence?.txHash);
  assert.equal(evidence?.walletAddress, H13);
  assert.ok(evidence?.blockNumber);
  assert.ok(evidence?.timestamp);
  assert.equal(evidence?.tokenAddress, TOKEN);
  assert.equal(evidence?.sourceType, "PAIRFI_INDEX");

  const questions: Array<{ q: string; intent: string; match: RegExp }> = [
    { q: "Who is buying this token?", intent: "buyers", match: /buy-side|repeated buy-side/ },
    { q: "Who is selling?", intent: "sellers", match: /sell-side|distribution|outflow/ },
    { q: "Which large wallets are accumulating?", intent: "accumulation", match: /large accumulation/ },
    { q: "Where is supply moving?", intent: "supply", match: /inflow|pool|supply/ },
    { q: "What percentage do the top holders own?", intent: "concentration", match: /0\.88|88%/ },
    { q: "Did holder concentration increase?", intent: "concentration", match: /0\.88/ },
    { q: "Did the deployer sell?", intent: "deployer", match: /sell-side/ },
    { q: "What has the deployer-associated wallet done?", intent: "deployer", match: /transfer|sell-side|creator|deployer-associated/ },
    { q: "What changed in the last 24 hours?", intent: "changes", match: /holder count 14/ },
  ];
  for (const question of questions) {
    assert.equal(detectAskIntent(question.q), question.intent, question.q);
    const context = buildAskContext({ report, question: question.q });
    assert.equal(context.intent, question.intent, question.q);
    assert.ok(context.facts.length > 0, question.q);
    assert.ok(context.facts.every((fact) => fact.evidenceIds.length > 0), question.q);
    const joined = context.facts.map((fact) => fact.claim).join(" ");
    assert.match(joined, question.match, `${question.q} => ${joined}`);
    const draft = composeAskDraft(context);
    assertSafe(draft, question.q);
    assert.equal(draft.observations.every((row) => row.evidenceIds.length > 0), true);
  }
  assertSafe(report, "phase2 report");
}

function main() {
  testDedupe();
  testRanges();
  testWalletFlows();
  testWindows();
  testHoldersAndConcentration();
  testAccumulationAndDistribution();
  testDeployer();
  testMissingHolders();
  testEvidenceAndQuestions();
  console.log("validate:ai-dyor-phase2 passed");
}

main();
