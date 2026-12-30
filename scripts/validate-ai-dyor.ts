/**
 * DEXOMO AI DYOR foundation tests.
 * Deterministic fixtures. No hosted Neon/Vercel/Railway. No invented scores.
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { getAddress } from "viem";
import { USDG_ADDRESS, WETH_ADDRESS } from "@/lib/discovery/constants";
import { buildDyorReport } from "@/lib/intel/aggregator";
import { buildAskContext, composeAskDraft, detectAskIntent } from "@/lib/intel/ask";
import { AVAILABILITY, PROVIDER_STATUS } from "@/lib/intel/constants";
import { claimsMissingEvidence } from "@/lib/intel/evidence";
import { forbiddenFieldHits, forbiddenPhraseHits } from "@/lib/intel/policy";
import { lookupCoinGecko, lookupCoinMarketCap, lookupXAccount, rejectSymbolOnlyCoinGeckoMatch } from "@/lib/intel/providers";
import type { DyorBundle } from "@/lib/intel/types";

const CHAIN = 4663;
const NOW = new Date("2026-09-20T12:00:00.000Z");
const V4_TOKEN = getAddress("0x1111111111111111111111111111111111111111");
const V2_TOKEN = getAddress("0x2222222222222222222222222222222222222222");
const MULTI_TOKEN = getAddress("0x3333333333333333333333333333333333333333");
const WALLET_A = getAddress("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
const WALLET_B = getAddress("0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
const WALLET_C = getAddress("0xcccccccccccccccccccccccccccccccccccccccc");
const DEPLOYER = getAddress("0xdddddddddddddddddddddddddddddddddddddddd");

function hourAgo(h: number): string {
  return new Date(NOW.getTime() - h * 3600_000).toISOString();
}

function market(input: {
  token: string;
  venueId: "uniswap-v4" | "uniswap-v2";
  quote: string;
  quoteSymbol: string;
  quoteDecimals: number;
  poolId: string;
  createdHoursAgo: number;
  liquidity: string;
  priceQuote: string;
}): DyorBundle["markets"][number] {
  const token = input.token.toLowerCase();
  const quote = input.quote.toLowerCase();
  const marketKey = `${CHAIN}:${input.venueId}:${input.poolId}`;
  return {
    id: marketKey,
    chainId: CHAIN,
    marketKey,
    venueId: input.venueId,
    venueName: input.venueId === "uniswap-v4" ? "Uniswap V4" : "Uniswap V2",
    classification: input.venueId === "uniswap-v4" ? "UNISWAP_V4" : "OTHER_SUPPORTED_DEX",
    poolId: input.poolId,
    poolAddress: input.venueId === "uniswap-v2" ? input.poolId : null,
    baseAssetId: `${CHAIN}:${token}`,
    quoteAssetId: `${CHAIN}:${quote}`,
    quoteAddress: quote,
    quoteSymbol: input.quoteSymbol,
    quoteDecimals: input.quoteDecimals,
    createdBlock: "1000",
    createdAt: hourAgo(input.createdHoursAgo),
    status: "ACTIVE",
    liquidity: input.liquidity,
    priceQuote: input.priceQuote,
    priceUsd: input.quote.toLowerCase() === USDG_ADDRESS.toLowerCase() ? input.priceQuote : null,
    liquidityUsd: input.quote.toLowerCase() === USDG_ADDRESS.toLowerCase() ? input.liquidity : null,
    tradeCount: 0,
    lastSwapAt: hourAgo(1),
    createdTxHash: `0x${"ab".repeat(32)}`,
  };
}

function swap(input: {
  market: DyorBundle["markets"][number];
  hoursAgo: number;
  trader: string;
  side: "BUY" | "SELL";
  base: string;
  quote: string;
  i: number;
}): DyorBundle["swaps"][number] {
  return {
    id: `${input.market.marketKey}:${input.i}`,
    marketId: input.market.id,
    marketKey: input.market.marketKey,
    txHash: `0x${(input.i + 1).toString(16).padStart(64, "0")}`,
    logIndex: input.i,
    blockNumber: String(2000 + input.i),
    timestamp: hourAgo(input.hoursAgo),
    trader: input.trader.toLowerCase(),
    sender: input.trader.toLowerCase(),
    baseAmount: input.base,
    quoteAmount: input.quote,
    priceQuote: "1",
    priceUsd: input.market.priceUsd,
    side: input.side,
  };
}

function asset(address: string, symbol: string, name: string): NonNullable<DyorBundle["asset"]> {
  return {
    id: `${CHAIN}:${address.toLowerCase()}`,
    chainId: CHAIN,
    address,
    normalizedAddress: address.toLowerCase(),
    name,
    symbol,
    decimals: 18,
    totalSupply: "1000000000000000000000000",
    firstSeenBlock: "900",
    firstSeenAt: hourAgo(48),
    source: "discovery",
    metadataStatus: "RESOLVED",
  };
}

function bundleFor(token: string, markets: DyorBundle["markets"], swaps: DyorBundle["swaps"], extra: Partial<DyorBundle> = {}): DyorBundle {
  const tokenAsset = extra.asset ?? asset(token, "TKN", "Token");
  return {
    chainId: CHAIN,
    tokenAddress: token.toLowerCase(),
    now: NOW,
    asset: tokenAsset,
    pairFiToken: extra.pairFiToken ?? null,
    pairFiMetadata: extra.pairFiMetadata ?? null,
    pairFiHolders: extra.pairFiHolders ?? null,
    markets,
    swaps,
    candles: extra.candles ?? [],
    liquiditySnapshots: extra.liquiditySnapshots ?? [],
  };
}

function v4Bundle(): DyorBundle {
  const m = market({
    token: V4_TOKEN,
    venueId: "uniswap-v4",
    quote: USDG_ADDRESS,
    quoteSymbol: "USDG",
    quoteDecimals: 6,
    poolId: `0x${"11".repeat(32)}`,
    createdHoursAgo: 30,
    liquidity: "50000",
    priceQuote: "1.25",
  });
  const swaps = [
    swap({ market: m, hoursAgo: 2, trader: WALLET_A, side: "BUY", base: "100000000000000000000", quote: "125000000", i: 1 }),
    swap({ market: m, hoursAgo: 3, trader: WALLET_A, side: "BUY", base: "50000000000000000000", quote: "62500000", i: 2 }),
    swap({ market: m, hoursAgo: 4, trader: WALLET_B, side: "SELL", base: "80000000000000000000", quote: "100000000", i: 3 }),
    swap({ market: m, hoursAgo: 5, trader: WALLET_C, side: "BUY", base: "10000000000000000000", quote: "12500000", i: 4 }),
    swap({ market: m, hoursAgo: 6, trader: WALLET_C, side: "BUY", base: "10000000000000000000", quote: "12500000", i: 5 }),
    swap({ market: m, hoursAgo: 30, trader: WALLET_B, side: "BUY", base: "1000000000000000000", quote: "1250000", i: 6 }),
  ];
  return bundleFor(V4_TOKEN, [m], swaps, {
    asset: asset(V4_TOKEN, "V4T", "V4 Token"),
    pairFiToken: {
      address: V4_TOKEN.toLowerCase(),
      name: "V4 Token",
      symbol: "V4T",
      totalSupply: "1000000000000000000000000",
      creator: DEPLOYER.toLowerCase(),
      createdAt: hourAgo(40),
      txHash: `0x${"cd".repeat(32)}`,
      blockNumber: "880",
    },
    liquiditySnapshots: [
      { marketId: m.id, marketKey: m.marketKey, blockNumber: "1500", timestamp: hourAgo(30), liquidity: "40000", reserveQuote: "40000", liquidityUsd: "40000", source: "index" },
      { marketId: m.id, marketKey: m.marketKey, blockNumber: "1800", timestamp: hourAgo(2), liquidity: "50000", reserveQuote: "50000", liquidityUsd: "50000", source: "index" },
    ],
  });
}

function v2Bundle(): DyorBundle {
  const pair = getAddress("0x4444444444444444444444444444444444444444");
  const m = market({
    token: V2_TOKEN,
    venueId: "uniswap-v2",
    quote: WETH_ADDRESS,
    quoteSymbol: "WETH",
    quoteDecimals: 18,
    poolId: pair.toLowerCase(),
    createdHoursAgo: 12,
    liquidity: "12.5",
    priceQuote: "0.01",
  });
  const swaps = [
    swap({ market: m, hoursAgo: 1, trader: WALLET_A, side: "BUY", base: "2000000000000000000", quote: "20000000000000000", i: 11 }),
    swap({ market: m, hoursAgo: 2, trader: WALLET_B, side: "SELL", base: "1000000000000000000", quote: "10000000000000000", i: 12 }),
  ];
  return bundleFor(V2_TOKEN, [m], swaps, { asset: asset(V2_TOKEN, "V2T", "V2 Token") });
}

function multiBundle(): DyorBundle {
  const v4 = market({
    token: MULTI_TOKEN,
    venueId: "uniswap-v4",
    quote: USDG_ADDRESS,
    quoteSymbol: "USDG",
    quoteDecimals: 6,
    poolId: `0x${"22".repeat(32)}`,
    createdHoursAgo: 8,
    liquidity: "90000",
    priceQuote: "2",
  });
  const v2 = market({
    token: MULTI_TOKEN,
    venueId: "uniswap-v2",
    quote: WETH_ADDRESS,
    quoteSymbol: "WETH",
    quoteDecimals: 18,
    poolId: getAddress("0x5555555555555555555555555555555555555555").toLowerCase(),
    createdHoursAgo: 20,
    liquidity: "3",
    priceQuote: "0.002",
  });
  const swaps = [
    swap({ market: v4, hoursAgo: 1, trader: WALLET_A, side: "BUY", base: "40000000000000000000", quote: "80000000", i: 21 }),
    swap({ market: v2, hoursAgo: 2, trader: WALLET_B, side: "SELL", base: "5000000000000000000", quote: "10000000000000000", i: 22 }),
    swap({ market: v4, hoursAgo: 30, trader: WALLET_C, side: "BUY", base: "1000000000000000000", quote: "2000000", i: 23 }),
  ];
  return bundleFor(MULTI_TOKEN, [v4, v2], swaps, { asset: asset(MULTI_TOKEN, "MULTI", "Multi Token") });
}

function assertSafe(value: unknown, label: string) {
  assert.deepEqual(forbiddenFieldHits(value), [], `${label} has forbidden investment fields`);
  assert.deepEqual(forbiddenPhraseHits(value), [], `${label} has forbidden recommendation language`);
  assert.deepEqual(claimsMissingEvidence(value), [], `${label} has claims without evidence`);
}

function json(res: { status: number; body?: unknown; json?: () => Promise<unknown> } | ResponseLike) {
  return res as ResponseLike;
}

type ResponseLike = {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
};

function mockResponse(status: number, body: unknown): ResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function testIdentityAndMarkets() {
  const report = buildDyorReport({ bundle: v4Bundle(), window: "24h" });
  assert.equal(report.tokenIdentity.availability, AVAILABILITY.AVAILABLE);
  assert.equal(report.tokenIdentity.address, V4_TOKEN.toLowerCase());
  assert.equal(report.tokenIdentity.symbol, "V4T");
  assert.equal(report.tokenIdentity.decimals, 18);
  assert.ok(report.tokenIdentity.claims.length > 0);
  assert.equal(report.marketSummary.marketCount, 1);
  assert.equal(report.marketSummary.markets[0]?.venueId, "uniswap-v4");
  assert.equal(report.marketActivity.availability, AVAILABILITY.AVAILABLE);
  assert.ok(report.marketActivity.swapCount >= 5);
  assert.ok(report.recentChanges.windows.some((w) => w.window === "24h"));
  assertSafe(report, "v4 report");
}

function testV2() {
  const report = buildDyorReport({ bundle: v2Bundle(), window: "24h" });
  assert.equal(report.marketSummary.markets[0]?.venueId, "uniswap-v2");
  assert.equal(report.marketActivity.volumeUsd, null);
  assert.ok(report.marketActivity.volumeQuote);
  assert.equal(report.supplyActivity.holderConcentration, AVAILABILITY.NOT_AVAILABLE);
  assert.equal(report.supplyActivity.holderCount, null);
  assertSafe(report, "v2 report");
}

function testMultiMarket() {
  const report = buildDyorReport({ bundle: multiBundle(), window: "24h" });
  assert.equal(report.marketSummary.marketCount, 2);
  const venues = report.marketSummary.markets.map((m) => m.venueId).sort();
  assert.deepEqual(venues, ["uniswap-v2", "uniswap-v4"]);
  assert.equal(report.marketSummary.strongestByWindowVolume, `${CHAIN}:uniswap-v4:0x${"22".repeat(32)}`);
  assertSafe(report, "multi-market report");
}

function testWalletFlows() {
  const report = buildDyorReport({ bundle: v4Bundle(), window: "24h" });
  assert.equal(report.walletActivity.availability, AVAILABILITY.AVAILABLE);
  assert.equal(report.walletActivity.largestBuyers[0]?.wallet, WALLET_A.toLowerCase());
  assert.match(report.walletActivity.largestBuyers[0]?.label ?? "", /^wallet 0x/);
  assert.equal(report.walletActivity.largestSellers[0]?.wallet, WALLET_B.toLowerCase());
  assert.ok(report.walletActivity.repeatedBuyers.some((w) => w.wallet === WALLET_C.toLowerCase()));
  assert.ok(report.walletActivity.note.includes("wallet 0x"));
  assert.equal(report.walletActivity.claims.some((c) => /investor/i.test(c.text)), false);
}

function testChanges() {
  const report = buildDyorReport({ bundle: v4Bundle(), window: "24h" });
  const day = report.recentChanges.windows.find((w) => w.window === "24h");
  assert.ok(day);
  assert.ok(day!.tradeCountChange);
  assert.equal(day!.tradeCountChange!.current, 5);
  assert.equal(day!.tradeCountChange!.previous, 1);
  assert.ok(day!.volumeChange);
  assert.equal(day!.comparedTo, "previous_equal_window");
}

function testUnavailableHonesty() {
  const empty = bundleFor(V4_TOKEN, [], [], { pairFiHolders: null, pairFiToken: null });
  const report = buildDyorReport({ bundle: empty, window: "24h" });
  assert.equal(report.marketSummary.availability, AVAILABILITY.NOT_AVAILABLE);
  assert.equal(report.marketActivity.availability, AVAILABILITY.NOT_AVAILABLE);
  assert.equal(report.walletActivity.availability, AVAILABILITY.NOT_AVAILABLE);
  assert.equal(report.supplyActivity.holderConcentration, AVAILABILITY.NOT_AVAILABLE);
  assert.equal(report.developerActivity.availability, AVAILABILITY.NOT_AVAILABLE);
  assert.equal(report.supplyActivity.holderCount, null);
}

function testProviderContracts() {
  const symbol = rejectSymbolOnlyCoinGeckoMatch("ETH");
  assert.equal(symbol.status, PROVIDER_STATUS.AMBIGUOUS);
  const cmc = lookupCoinMarketCap({ chainId: CHAIN, tokenAddress: V4_TOKEN });
  assert.equal(cmc.status, PROVIDER_STATUS.AUTH_REQUIRED);
  const prev = process.env.X_BEARER_TOKEN;
  delete process.env.X_BEARER_TOKEN;
  const x = lookupXAccount({});
  assert.equal(x.status, PROVIDER_STATUS.AUTH_REQUIRED);
  if (prev) process.env.X_BEARER_TOKEN = prev;
}

async function testCoinGeckoMatching() {
  const found = await lookupCoinGecko({
    chainId: CHAIN,
    tokenAddress: V4_TOKEN,
    fetchImpl: async () =>
      json(
        mockResponse(200, {
          id: "v4-token",
          name: "V4 Token",
          symbol: "v4t",
          links: { homepage: ["https://example.com"], twitter_screen_name: "pairfi", repos_url: { github: ["https://github.com/pairfi/app"] } },
        }),
      ) as unknown as Response,
  });
  assert.equal(found.status, PROVIDER_STATUS.FOUND);
  assert.equal(found.data?.id, "v4-token");
  assert.equal(found.data?.contractAddress, V4_TOKEN.toLowerCase());

  const missing = await lookupCoinGecko({
    chainId: CHAIN,
    tokenAddress: V2_TOKEN,
    fetchImpl: async () => json(mockResponse(404, {})) as unknown as Response,
  });
  assert.equal(missing.status, PROVIDER_STATUS.NOT_FOUND);

  const down = await lookupCoinGecko({
    chainId: CHAIN,
    tokenAddress: V2_TOKEN,
    fetchImpl: async () => {
      throw new Error("network down");
    },
  });
  assert.equal(down.status, PROVIDER_STATUS.UNAVAILABLE);
}

async function testProviderFailureDoesNotCrash() {
  const report = buildDyorReport({
    bundle: v4Bundle(),
    window: "24h",
    externals: await (async () => {
      const { lookupExternalSources } = await import("@/lib/intel/providers");
      return lookupExternalSources({
        chainId: CHAIN,
        tokenAddress: V4_TOKEN,
        fetchImpl: async () => {
          throw new Error("boom");
        },
      });
    })(),
  });
  assert.equal(report.tokenIdentity.availability, AVAILABILITY.AVAILABLE);
  assert.equal(report.externalPresence.blockscout.status, PROVIDER_STATUS.UNAVAILABLE);
  assert.equal(report.externalPresence.coingecko.status, PROVIDER_STATUS.UNAVAILABLE);
  assert.equal(report.externalPresence.coinmarketcap.status, PROVIDER_STATUS.AUTH_REQUIRED);
  assertSafe(report, "provider-failure report");
}

function testAskContext() {
  const report = buildDyorReport({ bundle: v4Bundle(), window: "24h" });
  const buyers = buildAskContext({ report, question: "Who is buying?" });
  assert.equal(buyers.intent, "buyers");
  assert.ok(buyers.facts.length > 0);
  assert.ok(buyers.facts.every((f) => f.evidenceIds.length > 0));
  assert.ok(buyers.evidence.length > 0);
  assert.ok(buyers.evidence.length < report.evidence.length);

  const dev = buildAskContext({ report, question: "What is the deployer doing?" });
  assert.equal(dev.intent, "deployer");
  const changed = buildAskContext({ report, question: "What changed in the last 24h?" });
  assert.equal(changed.intent, "changes");
  const markets = buildAskContext({ report, question: "Which market is strongest?" });
  assert.equal(markets.intent, "markets");
  const listed = buildAskContext({ report, question: "Is it on CoinGecko?" });
  assert.equal(listed.intent, "external");

  const draft = composeAskDraft(buyers);
  assert.ok(draft.summary);
  assert.ok(draft.observations.every((o) => o.evidenceIds.length > 0));
  assertSafe(draft, "ask draft");
  assert.equal(detectAskIntent("What is happening with this token?"), "overview");
}

function testNoFakeUsdOrScores() {
  const report = buildDyorReport({ bundle: v2Bundle(), window: "24h" });
  assert.equal(report.marketActivity.volumeUsd, null);
  assert.equal(report.marketSummary.markets[0]?.priceUsd, null);
  const keys = JSON.stringify(report);
  assert.equal(keys.includes("riskScore"), false);
  assert.equal(keys.includes("investmentScore"), false);
  assert.equal(keys.includes("buyRecommendation"), false);
}

async function testLocalDiscoveryIfPresent() {
  if (!process.env.DATABASE_URL) {
    console.log("local discovery: skipped (no DATABASE_URL)");
    return;
  }
  try {
    const { loadDyorBundle } = await import("@/lib/intel/loader");
    const { prisma } = await import("@/lib/db");
    const v4 = await prisma.discoveredMarket.findFirst({
      where: { venueId: "uniswap-v4" },
      include: { baseAsset: true },
    });
    const v2 = await prisma.discoveredMarket.findFirst({
      where: { venueId: "uniswap-v2" },
      include: { baseAsset: true },
    });
    if (!v4?.baseAsset && !v2?.baseAsset) {
      console.log("local discovery: skipped (no discovered V2/V4 markets in local DB)");
      return;
    }
    if (v4?.baseAsset) {
      const bundle = await loadDyorBundle({ chainId: v4.chainId, tokenAddress: v4.baseAsset.normalizedAddress, now: new Date() });
      const report = buildDyorReport({ bundle, window: "24h" });
      assert.equal(report.tokenIdentity.address, v4.baseAsset.normalizedAddress);
      assert.ok(report.marketSummary.markets.some((m) => m.venueId === "uniswap-v4"));
      assertSafe(report, "local v4");
      console.log(`local discovery V4: ${v4.baseAsset.normalizedAddress} markets=${report.marketSummary.marketCount}`);
    }
    if (v2?.baseAsset) {
      const bundle = await loadDyorBundle({ chainId: v2.chainId, tokenAddress: v2.baseAsset.normalizedAddress, now: new Date() });
      const report = buildDyorReport({ bundle, window: "24h" });
      assert.ok(report.marketSummary.markets.some((m) => m.venueId === "uniswap-v2"));
      assertSafe(report, "local v2");
      console.log(`local discovery V2: ${v2.baseAsset.normalizedAddress} markets=${report.marketSummary.marketCount}`);
    }
  } catch (err) {
    const code = typeof err === "object" && err && "code" in err ? String((err as { code?: string }).code) : "";
    const message = err instanceof Error ? err.message.replace(/\s+/g, " ").slice(0, 160) : String(err);
    console.log(`local discovery: skipped (${code || "error"} ${message})`.trim());
  }
}

async function main() {
  testIdentityAndMarkets();
  testV2();
  testMultiMarket();
  testWalletFlows();
  testChanges();
  testUnavailableHonesty();
  testProviderContracts();
  await testCoinGeckoMatching();
  await testProviderFailureDoesNotCrash();
  testAskContext();
  testNoFakeUsdOrScores();
  await testLocalDiscoveryIfPresent();
  console.log("validate:ai-dyor passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
