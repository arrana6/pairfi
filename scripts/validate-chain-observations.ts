/**
 * Robinhood chain observation tests.
 * In-memory transfers and catalogs. No hosted database and no chain writes.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import path from "node:path";
import { encodeAbiParameters, encodeEventTopics, type Log } from "viem";
import { createMemoryScanStore } from "@/lib/agents/observations/memory-scan-store";
import { observeAssets, poolFromDiscoveryMarket, poolsFromNativeMarkets } from "@/lib/agents/observations/normalize";
import { planTransferScan, rewoundCursor } from "@/lib/agents/observations/scan-plan";
import { createObservationApi, emptyObservationCatalog } from "@/lib/agents/observations/service";
import { assetObservationRows, poolObservationRows, writeObservationSnapshots } from "@/lib/agents/observations/snapshots";
import { holderSnapshotFromTransfers, holderTrend } from "@/lib/agents/observations/holders";
import { OBSERVATION_SOURCE, WALLET_SIGNALS, type ObservationCatalog } from "@/lib/agents/observations/types";
import { deriveWalletSignals } from "@/lib/agents/observations/wallet-signals";
import { applyTransferToBalances, emptyBalanceMap } from "@/lib/agents/observations/balances";
import { assertReadOnlyScanClient, runTransferScan, type TransferReadClient } from "@/lib/agents/observations/transfer-scan";
import { ERC20_TRANSFER_EVENT } from "@/lib/intel/transfers/logs";
import type { DiscoveryMarketView } from "@/lib/discovery/view";
import type { TokenTransferFact } from "@/lib/intel/types";

const root = path.resolve(import.meta.dirname, "..");
const CHAIN = 4663;
const NATIVE_CHAIN = 46630;
const NOW = new Date("2026-10-05T12:00:00.000Z");
const TOKEN = "0x1111111111111111111111111111111111111111";
const QUOTE = "0x2222222222222222222222222222222222222222";
const OTHER = "0x3333333333333333333333333333333333333333";
const ZERO = "0x0000000000000000000000000000000000000000";
const ALICE = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const BOB = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function raw(tokens: number): string {
  return (BigInt(tokens) * 10n ** 18n).toString();
}

function hoursAgo(hours: number): string {
  return new Date(NOW.getTime() - hours * 3600_000).toISOString();
}

function transfer(input: { from: string; to: string; tokens: number; hoursAgo: number; i: number; logIndex?: number }): TokenTransferFact {
  return {
    chainId: CHAIN,
    tokenAddress: TOKEN,
    from: input.from,
    to: input.to,
    amount: raw(input.tokens),
    txHash: `0x${(input.i + 1).toString(16).padStart(64, "0")}`,
    logIndex: input.logIndex ?? 0,
    blockNumber: String(5000 + input.i),
    timestamp: hoursAgo(input.hoursAgo),
  };
}

function market(input: Partial<DiscoveryMarketView> & Pick<DiscoveryMarketView, "venueId" | "poolId">): DiscoveryMarketView {
  return {
    marketKey: `${CHAIN}:${input.venueId}:${input.poolId}`,
    chainId: CHAIN,
    venueName: input.venueId,
    protocol: input.venueId,
    classification: input.venueId,
    pair: "BASE/QUOTE",
    poolAddress: input.poolAddress ?? null,
    base: { address: TOKEN, normalizedAddress: TOKEN, name: "Base", symbol: "BASE", decimals: 18, totalSupply: raw(1000), metadataStatus: "RESOLVED", chainId: CHAIN },
    quote: { address: QUOTE, normalizedAddress: QUOTE, name: "Quote", symbol: "QUOTE", decimals: 18, totalSupply: raw(1000), metadataStatus: "RESOLVED", chainId: CHAIN },
    feeTier: 3000,
    hooks: null,
    tickSpacing: 60,
    createdBlock: "10",
    createdAt: hoursAgo(2),
    discoveredAt: hoursAgo(2),
    discoveryLagMs: 0,
    status: "ACTIVE",
    priceQuote: "1.25",
    priceUsd: "1.25",
    liquidity: null,
    liquidityUsd: "1000",
    volume24hUsd: "250",
    volume24hQuote: "250",
    tradeCount: 8,
    trades24h: 4,
    buys24h: 3,
    sells24h: 1,
    metricsCoverage: "complete",
    metricsAsOf: NOW.toISOString(),
    buyCount: 5,
    sellCount: 3,
    lastSwapAt: hoursAgo(1),
    ...input,
    liquidityEvidence: "historical",
  };
}

function catalog(extra: Partial<ObservationCatalog> = {}): ObservationCatalog {
  const base = emptyObservationCatalog(NOW, CHAIN, NATIVE_CHAIN);
  return { ...base, observedAt: NOW.toISOString(), ...extra, availability: { ...base.availability, ...extra.availability } };
}

function transferLog(input: { blockNumber: bigint; logIndex: number; txHash: `0x${string}`; from: `0x${string}`; to: `0x${string}`; value: bigint }): Log {
  const topics = encodeEventTopics({
    abi: [ERC20_TRANSFER_EVENT],
    eventName: "Transfer",
    args: { from: input.from, to: input.to },
  });
  return {
    address: TOKEN,
    topics,
    data: encodeAbiParameters([{ type: "uint256" }], [input.value]),
    blockNumber: input.blockNumber,
    transactionHash: input.txHash,
    logIndex: input.logIndex,
    blockHash: `0x${input.blockNumber.toString(16).padStart(64, "0")}`,
    removed: false,
    transactionIndex: 0,
  } as Log;
}

async function main() {
const signals = deriveWalletSignals({
  historyComplete: true,
  transfers: [
    transfer({ from: ZERO, to: ALICE, tokens: 20, hoursAgo: 30, i: 1 }),
    transfer({ from: ZERO, to: ALICE, tokens: 20, hoursAgo: 2, i: 2 }),
    transfer({ from: ZERO, to: ALICE, tokens: 20, hoursAgo: 1, i: 3 }),
    transfer({ from: ZERO, to: BOB, tokens: 40, hoursAgo: 30, i: 4 }),
    transfer({ from: BOB, to: ALICE, tokens: 15, hoursAgo: 3, i: 5 }),
    transfer({ from: BOB, to: ALICE, tokens: 15, hoursAgo: 2, i: 6 }),
    ...Array.from({ length: 6 }, (_, index) => transfer({ from: ZERO, to: OTHER, tokens: 1, hoursAgo: 1, i: 10 + index, logIndex: index })),
  ],
  now: NOW,
  decimals: 18,
  totalSupplyRaw: raw(1000),
});

const alice = signals.filter((row) => row.wallet === ALICE).map((row) => row.classification);
const bob = signals.filter((row) => row.wallet === BOB).map((row) => row.classification);
const other = signals.filter((row) => row.wallet === OTHER).map((row) => row.classification);
assert.ok(alice.includes("ACCUMULATING"));
assert.ok(alice.includes("LARGE_INFLOW"));
assert.equal(alice.includes("NEW_POSITION"), false);
assert.ok(bob.includes("DISTRIBUTING"));
assert.ok(bob.includes("LARGE_OUTFLOW"));
assert.ok(other.includes("HIGH_ACTIVITY"));
assert.ok(other.includes("NEW_POSITION"));
for (const row of signals) assert.ok((WALLET_SIGNALS as readonly string[]).includes(row.classification));
assert.equal(JSON.stringify(signals).includes("malicious"), false);

const balances = emptyBalanceMap();
const minted = transfer({ from: ZERO, to: ALICE, tokens: 10, hoursAgo: 1, i: 1 });
const spent = transfer({ from: ALICE, to: BOB, tokens: 4, hoursAgo: 1, i: 2 });
applyTransferToBalances(balances, minted);
applyTransferToBalances(balances, spent);
const aliceBalance = [...balances.values()].find((row) => row.wallet === ALICE);
const bobBalance = [...balances.values()].find((row) => row.wallet === BOB);
assert.equal(aliceBalance?.balance, sub(raw(10), raw(4)));
assert.equal(aliceBalance?.received, raw(10));
assert.equal(aliceBalance?.sent, raw(4));
assert.equal(aliceBalance?.balanceDerivable, true);
assert.equal(bobBalance?.balance, raw(4));
assert.equal(bobBalance?.inboundCount, 1);

const overspend = transfer({ from: BOB, to: ALICE, tokens: 9, hoursAgo: 1, i: 3 });
applyTransferToBalances(balances, overspend);
assert.equal([...balances.values()].find((row) => row.wallet === BOB)?.balanceDerivable, false);

const complete = holderSnapshotFromTransfers({
  chainId: CHAIN,
  tokenAddress: TOKEN,
  transfers: [transfer({ from: ZERO, to: ALICE, tokens: 60, hoursAgo: 5, i: 1 }), transfer({ from: ZERO, to: BOB, tokens: 40, hoursAgo: 4, i: 2 })],
  capturedAt: hoursAgo(2),
  decimals: 18,
  totalSupplyRaw: raw(100),
});
const later = holderSnapshotFromTransfers({
  chainId: CHAIN,
  tokenAddress: TOKEN,
  transfers: [
    transfer({ from: ZERO, to: ALICE, tokens: 60, hoursAgo: 5, i: 1 }),
    transfer({ from: ZERO, to: BOB, tokens: 40, hoursAgo: 4, i: 2 }),
    transfer({ from: ZERO, to: OTHER, tokens: 0, hoursAgo: 1, i: 3 }),
  ].filter((row) => row.amount !== "0"),
  capturedAt: NOW.toISOString(),
  decimals: 18,
  totalSupplyRaw: raw(100),
});
const grown = holderTrend({
  chainId: CHAIN,
  token: TOKEN,
  snapshots: [{ ...complete, holderCount: 2 }, { ...later, holderCount: 4, capturedAt: NOW.toISOString() }],
});
assert.equal(grown.holderCount, 4);
assert.equal(grown.growth, 2);
assert.equal(grown.concentration.available, true);
assert.ok(grown.snapshotTime);
const unavailable = holderTrend({
  chainId: CHAIN,
  token: TOKEN,
  snapshots: [{ ...complete, holderCount: 2, top10Concentration: null, top20Concentration: null, completeness: "partial" }],
});
assert.equal(unavailable.holderCount, 2);
assert.equal(unavailable.concentration.available, false);
assert.match(unavailable.concentration.reason ?? "", /unavailable/i);

const v4 = poolFromDiscoveryMarket(market({ venueId: "uniswap-v4", poolId: "0xabc", poolAddress: null }));
const v2 = poolFromDiscoveryMarket(market({ venueId: "uniswap-v2", poolId: "0xdef", poolAddress: "0xdefdefdefdefdefdefdefdefdefdefdefdefdefd", liquidityUsd: "50", volume24hUsd: "10", trades24h: 2 }));
const external = poolFromDiscoveryMarket(market({ venueId: "other-dex", poolId: "0xeee", base: { address: OTHER, normalizedAddress: OTHER, name: null, symbol: "NOPE", decimals: 18, totalSupply: null, metadataStatus: "UNSAFE", chainId: CHAIN } }));
assert.equal(v4.sourceType, OBSERVATION_SOURCE.ROBINHOOD_V4);
assert.equal(v2.sourceType, OBSERVATION_SOURCE.ROBINHOOD_V2);
assert.equal(external.sourceType, OBSERVATION_SOURCE.EXTERNAL_PROVIDER);
assert.equal(external.baseSymbol, null);
const nativePools = poolsFromNativeMarkets([{
  pairId: "0x" + "44".repeat(32),
  baseToken: TOKEN,
  baseSymbol: "BASE",
  quoteAsset: QUOTE,
  quoteSymbol: "QUOTE",
  status: "GRADUATED",
  isPrimary: true,
  volume24hUsd: "9",
  tradeCount: 3,
  buyCount: 2,
  sellCount: 1,
  priceUsd: "2",
  launchPriceUsd: "1",
  lastTradeAt: hoursAgo(1),
  creator: ALICE,
  createdAt: hoursAgo(5),
  txHash: "0x" + "11".repeat(32),
  liquidityUsd: "80",
}], NATIVE_CHAIN);
assert.equal(nativePools[0]?.sourceType, OBSERVATION_SOURCE.PAIRFI_NATIVE);
assert.equal(nativePools[0]?.liquidityUsd, "80");
assert.equal(nativePools[0]?.metadata?.buyCount, 2);

const observed = catalog({
  transferCoverage: { historyComplete: true, windowComplete: true, coveredFrom: hoursAgo(48), coveredTo: NOW.toISOString(), truncated: false },
  availability: { discovery: "available", native: "available", transfers: "available", snapshots: "available" },
  pools: [v4, v2, external, ...nativePools],
  assets: [{ chainId: CHAIN, token: TOKEN, sourceType: OBSERVATION_SOURCE.ROBINHOOD_V4, symbol: "BASE", name: "Base", symbolReliable: true, firstSeenAt: hoursAgo(10), category: "CRYPTO" }],
  transfers: [transfer({ from: ZERO, to: ALICE, tokens: 1, hoursAgo: 1, i: 1 }), transfer({ from: ALICE, to: BOB, tokens: 1, hoursAgo: 1, i: 2 })],
  holderSnapshots: [{ chainId: CHAIN, tokenAddress: TOKEN, capturedAt: NOW.toISOString(), holderCount: 2, top10Concentration: "0.5", top20Concentration: "0.8", completeness: "complete" }],
});
const assets = observeAssets(observed, NOW);
const baseAsset = assets.find((row) => row.chainId === CHAIN && row.token === TOKEN);
const nativeAsset = assets.find((row) => row.chainId === NATIVE_CHAIN && row.token === TOKEN);
const unsafe = assets.find((row) => row.token === OTHER);
assert.ok(baseAsset);
assert.equal(baseAsset?.pairFiNative, false);
assert.equal(baseAsset?.category, "CRYPTO");
assert.equal(baseAsset?.transferCount, 2);
assert.equal(baseAsset?.holderCount, 2);
assert.equal(baseAsset?.metadata.symbolReliable, true);
assert.ok(baseAsset?.sources.includes(OBSERVATION_SOURCE.ROBINHOOD_V4));
assert.ok(baseAsset?.sources.includes(OBSERVATION_SOURCE.ROBINHOOD_V2));
assert.equal(nativeAsset?.pairFiNative, true);
assert.equal(nativeAsset?.sourceType, OBSERVATION_SOURCE.PAIRFI_NATIVE);
assert.equal(unsafe?.symbol, null);
assert.equal(unsafe?.metadata.symbolReliable, false);
const robinhoodOnly = observeAssets(observed, NOW, { chainId: CHAIN }).map((row) => row.chainId);
assert.ok(robinhoodOnly.every((chainId) => chainId === CHAIN));

const api = createObservationApi(async () => observed, () => NOW);
const candidates = await api.listCandidateAssets();
assert.ok(candidates.some((row) => row.sourceType === OBSERVATION_SOURCE.PAIRFI_NATIVE));
assert.ok(candidates.some((row) => row.sources.includes(OBSERVATION_SOURCE.ROBINHOOD_V4)));
assert.ok(candidates.some((row) => row.sources.includes(OBSERVATION_SOURCE.EXTERNAL_PROVIDER)));
const one = await api.getAssetObservation(TOKEN, { chainId: CHAIN });
assert.equal(one?.token, TOKEN);
assert.equal(one?.priceUsd, "1.25");
const pools = await api.getPoolObservations({ chainId: CHAIN, token: TOKEN });
assert.ok(pools.some((row) => row.sourceType === OBSERVATION_SOURCE.ROBINHOOD_V4 && row.price === "1.25" && row.volumeUsd === "250" && row.liquidityUsd === "1000" && row.trades === 4));
assert.ok(pools.some((row) => row.sourceType === OBSERVATION_SOURCE.ROBINHOOD_V2));
assert.equal(pools.some((row) => row.sourceType === OBSERVATION_SOURCE.PAIRFI_NATIVE), false);
const v4Pool = pools.find((row) => row.sourceType === OBSERVATION_SOURCE.ROBINHOOD_V4);
assert.equal(v4Pool?.ageSeconds, 2 * 3600);
assert.equal(v4Pool?.lastActivityAt, hoursAgo(1));
const trend = await api.getHolderTrend(TOKEN, { chainId: CHAIN });
assert.equal(trend.holderCount, 2);
assert.equal(trend.concentration.available, true);
const wallets = await api.getWalletObservations(TOKEN, { chainId: CHAIN });
assert.ok(wallets.some((row) => row.classification === "NEW_POSITION"));
assert.equal(JSON.stringify(wallets).includes("malicious"), false);

const resumed = planTransferScan({ cursor: { chainId: CHAIN, tokenAddress: TOKEN, startBlock: 1000n, indexedToBlock: 1500n, coveredFrom: null, coveredTo: null, completeness: "partial" }, tokenStartBlock: 1000n, head: 1608n, confirmations: 8n, batchSize: 40n });
assert.equal(resumed.status, "scan");
if (resumed.status === "scan") {
  assert.equal(resumed.fullRescan, false);
  assert.equal(resumed.fromBlock, 1501n);
  assert.equal(resumed.ranges[0]?.from, 1501n);
  assert.ok(resumed.ranges.length > 1);
}
assert.equal(planTransferScan({ cursor: { chainId: CHAIN, tokenAddress: TOKEN, startBlock: 1000n, indexedToBlock: 1600n, coveredFrom: null, coveredTo: null, completeness: "complete" }, tokenStartBlock: 1000n, head: 1608n, confirmations: 8n, batchSize: 40n }).status, "caught_up");
const rewound = rewoundCursor({ chainId: CHAIN, tokenAddress: TOKEN, startBlock: 1000n, indexedToBlock: 1500n, coveredFrom: null, coveredTo: null, completeness: "complete" }, 1200n);
assert.equal(rewound.indexedToBlock, 1200n);
assert.equal(rewound.startBlock, 1000n);

let writes = 0;
let rawWrites = 0;
const calls: Array<{ from: bigint; to: bigint }> = [];
let head = 1030n;
const logs = [
  transferLog({ blockNumber: 1000n, logIndex: 0, txHash: `0x${"a".repeat(64)}`, from: ZERO, to: ALICE, value: 1000n }),
  transferLog({ blockNumber: 1000n, logIndex: 0, txHash: `0x${"a".repeat(64)}`, from: ZERO, to: ALICE, value: 1000n }),
  transferLog({ blockNumber: 1010n, logIndex: 1, txHash: `0x${"b".repeat(64)}`, from: ALICE, to: BOB, value: 400n }),
];
const client: TransferReadClient & { sendTransaction?: () => void; sendRawTransaction?: () => void } = {
  getChainId: async () => CHAIN,
  getBlockNumber: async () => head,
  getBlock: async ({ blockNumber }) => ({ timestamp: 1_700_000_000n + blockNumber, hash: `0x${blockNumber.toString(16).padStart(64, "0")}` }),
  getLogs: async ({ fromBlock, toBlock }) => {
    calls.push({ from: fromBlock, to: toBlock });
    return logs.filter((log) => log.blockNumber != null && log.blockNumber >= fromBlock && log.blockNumber <= toBlock);
  },
  sendTransaction: () => {
    writes += 1;
  },
};
assert.throws(() => assertReadOnlyScanClient(client), /refuses chain write method/);
delete client.sendTransaction;
client.sendRawTransaction = () => {
  rawWrites += 1;
};
assert.doesNotThrow(() => assertReadOnlyScanClient(client));
const store = createMemoryScanStore();
const first = await runTransferScan({
  client,
  chainId: CHAIN,
  tokenAddress: TOKEN,
  tokenStartBlock: 1000n,
  confirmations: 8n,
  batchSize: 50n,
  decimals: null,
  totalSupplyRaw: null,
  store,
  now: NOW,
});
assert.equal(first.chainWrites, 0);
assert.equal(first.fullRescan, false);
assert.equal(first.inserted, 2);
assert.equal(writes, 0);
assert.equal(store.snapshot().cursor?.indexedToBlock, 1022n);
assert.equal(store.snapshot().cursor?.startBlock, 1000n);
const firstBalance = store.snapshot().balances.get(`${CHAIN}:${TOKEN}:${ALICE}`);
assert.equal(firstBalance?.balance, "600");
assert.equal(store.snapshot().holderSnapshots.at(-1)?.completeness, "partial");
assert.equal(store.snapshot().holderSnapshots.at(-1)?.holderCount, null);
const duplicate = await runTransferScan({
  client,
  chainId: CHAIN,
  tokenAddress: TOKEN,
  tokenStartBlock: 1000n,
  confirmations: 8n,
  batchSize: 50n,
  decimals: null,
  totalSupplyRaw: null,
  store,
  now: NOW,
});
assert.equal(duplicate.status, "caught_up");
assert.equal(duplicate.inserted, 0);
assert.equal(store.snapshot().transfers.length, 2);
head = 1012n;
calls.length = 0;
const reorg = await runTransferScan({
  client,
  chainId: CHAIN,
  tokenAddress: TOKEN,
  tokenStartBlock: 1000n,
  confirmations: 8n,
  batchSize: 50n,
  decimals: null,
  totalSupplyRaw: null,
  store,
  now: NOW,
});
assert.equal(reorg.rewound, true);
assert.equal(reorg.fullRescan, true);
assert.equal(calls.length, 1);
assert.equal(store.snapshot().cursor?.startBlock, 1000n);
assert.equal(store.snapshot().cursor?.indexedToBlock, 1004n);
assert.equal(store.snapshot().transfers.some((row) => row.blockNumber === "1010"), false);
assert.equal(store.snapshot().balances.get(`${CHAIN}:${TOKEN}:${ALICE}`)?.balance, "1000");
head = 1030n;
calls.length = 0;
const resumedScan = await runTransferScan({
  client,
  chainId: CHAIN,
  tokenAddress: TOKEN,
  tokenStartBlock: 1000n,
  confirmations: 8n,
  batchSize: 50n,
  decimals: null,
  totalSupplyRaw: null,
  store,
  now: NOW,
});
assert.equal(resumedScan.fullRescan, false);
assert.equal(calls[0]?.from, 1005n);
assert.notEqual(calls[0]?.from, 1000n);
assert.equal(writes, 0);
assert.equal(rawWrites, 0);

const savedAssets: unknown[] = [];
const savedPools: unknown[] = [];
const written = await writeObservationSnapshots({
  assetObservation: { createMany: async ({ data }) => { savedAssets.push(...data); } },
  poolObservation: { createMany: async ({ data }) => { savedPools.push(...data); } },
}, { assets: candidates, pools });
assert.equal(written.assets, candidates.length);
assert.equal(written.pools, pools.length);
assert.equal(assetObservationRows(candidates).every((row) => row.sourceType.length > 0), true);
assert.equal(poolObservationRows(pools).every((row) => row.venue.length > 0), true);

const marketsPage = readFileSync(path.join(root, "app/(public)/markets/page.tsx"), "utf8");
const homeRoute = readFileSync(path.join(root, "app/api/home/markets/route.ts"), "utf8");
assert.match(marketsPage, /HomeMarkets/);
assert.doesNotMatch(marketsPage, /observations|uniswap-v4|discovery/);
assert.match(homeRoute, /DEXOMO-launched markets only/);
assert.doesNotMatch(homeRoute, /loadObservationCatalog|agentObservations/);
const changed = execSync("git diff --name-only && git ls-files --others --exclude-standard", { cwd: root, encoding: "utf8" });
assert.doesNotMatch(changed, /^contracts\//m);
assert.doesNotMatch(changed, /app\/\(public\)\/markets/);
const scanner = readFileSync(path.join(root, "lib/agents/observations/transfer-scan.ts"), "utf8");
assert.match(scanner, /refuses chain write method/);
assert.doesNotMatch(scanner, /client\.sendTransaction|writeContract\(/);
const indexer = readFileSync(path.join(root, "indexer/transfers/index.ts"), "utf8");
assert.match(indexer, /Never sends transactions/);
assert.doesNotMatch(indexer, /sendTransaction|writeContract/);
console.log("chain observations: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

function sub(left: string, right: string): string {
  return (BigInt(left) - BigInt(right)).toString();
}
