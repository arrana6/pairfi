/**
 * Offline Alchemy Free request-count checks for Discovery catch-up.
 * No live RPC, no production database, and no writer process.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PublicClient } from "viem";

import {
  GetLogsInconsistentError,
  getLogsSafe,
} from "../lib/discovery/adaptive-logs";
import {
  planAlchemyFreeCatchUp,
  planAlchemyFreeMovingHeadCatchUp,
  planTenBlockCapFallback,
  RECORDED_V2_PAIR_COUNT,
  TOPIC_SCAN_LIVE_PROBED,
} from "../lib/discovery/alchemy-catchup-budget";
import { ROBINHOOD_V2_VENUE } from "../lib/discovery/constants";
import { V2_SWAP_EVENT, V2_SYNC_EVENT } from "../lib/discovery/events";
import { LiveCatalogStore } from "../lib/discovery/live-catalog";
import {
  fetchV2RangeLogs,
  getV2NearHeadPairLogs,
  V2_PAIR_LOG_CHUNK,
  v2NearHeadUsesTopicScan,
} from "../lib/discovery/live";
import { isAddressFilterTooLarge } from "../lib/discovery/rpc";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { CONTRACT_DISCOVERY_INDEXER_ENABLED } from "../lib/discovery/contract-creation";
import { DISCOVERY_HEAD_PUBLICATION_ENABLED } from "../lib/discovery/head-publication";
import { CONTRACT_SEARCH_READER_CONFIGURED } from "../lib/discovery/ca-search-integration";
import { WRITER_COMMIT_FENCE_MIGRATION_APPLIED } from "../lib/discovery/writer-commit-fence";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";
import { ALCHEMY_FREE_GETLOGS_BLOCKS } from "../lib/discovery/writer-rpc";

const DEDICATED = "https://robinhood-mainnet.g.alchemy.com/v2/test-not-a-secret";
const HASH = `0x${"11".repeat(32)}`;
const PAIR = "0x1111111111111111111111111111111111111111";
const OTHER = "0x2222222222222222222222222222222222222222";
const UNKNOWN = "0x3333333333333333333333333333333333333333";

type Fixture = {
  confirmedHead: string;
  v2ResumeFrom: string;
  v4ResumeFrom: string;
  v2Span: number;
  v4Span: number;
  v2PairCount: number;
  previousV2PairChunks: number;
};

function fixture(): Fixture {
  return JSON.parse(
    readFileSync(new URL("../fixtures/discovery/alchemy-free-catchup.json", import.meta.url), "utf8"),
  ) as Fixture;
}

function pair(n: number): `0x${string}` {
  return `0x${n.toString(16).padStart(40, "0")}`;
}

function withEnv(vars: Record<string, string | undefined>, run: () => Promise<void> | void) {
  const saved: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) {
    saved[key] = process.env[key];
    const value = vars[key];
    if (value == null) delete process.env[key];
    else process.env[key] = value;
  }
  const restore = () => {
    for (const key of Object.keys(vars)) {
      const value = saved[key];
      if (value == null) delete process.env[key];
      else process.env[key] = value;
    }
  };
  try {
    const result = run();
    if (result && typeof (result as Promise<void>).then === "function") {
      return (result as Promise<void>).finally(restore);
    }
    restore();
  } catch (error) {
    restore();
    throw error;
  }
}

function catalog(pairs: `0x${string}`[]) {
  return new LiveCatalogStore(4663, "uniswap-v2", {
    markets: async () => [],
    assets: async () => [],
    quoteReference: async () => [],
    checkpoint: async () => undefined,
    async *v2PairAddresses() {
      for (const address of pairs) yield address;
    },
  });
}

async function testFlagsStayFalse() {
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(WRITER_COMMIT_FENCE_MIGRATION_APPLIED, false);
  assert.equal(CONTRACT_SEARCH_READER_CONFIGURED, false);
  assert.equal(CONTRACT_DISCOVERY_INDEXER_ENABLED, false);
  assert.equal(DISCOVERY_HEAD_PUBLICATION_ENABLED, false);
}

async function testReconcileStillTriplesAndFailsClosed() {
  const seen: Array<{ from: bigint; to: bigint }> = [];
  const consistent = {
    getLogs: async (params: { fromBlock: bigint; toBlock: bigint }) => {
      seen.push({ from: params.fromBlock, to: params.toBlock });
      return [];
    },
  } as unknown as PublicClient;
  await getLogsSafe(consistent, {
    events: [V2_SWAP_EVENT, V2_SYNC_EVENT],
    fromBlock: 10n,
    toBlock: 19n,
    retry: { retries: 0, sleep: async () => undefined },
  });
  assert.equal(seen.length, 3);
  assert.deepEqual(seen[0], { from: 10n, to: 19n });

  await assert.rejects(
    () => getLogsSafe({
      getLogs: async (params: { fromBlock: bigint; toBlock: bigint }) => {
        if (params.fromBlock === 10n && params.toBlock === 19n) return [];
        return [{
          address: PAIR,
          blockNumber: 12n,
          blockHash: HASH,
          logIndex: 0,
          transactionHash: `0x${"ab".repeat(32)}`,
          topics: [],
        }];
      },
    } as unknown as PublicClient, {
      events: [V2_SWAP_EVENT, V2_SYNC_EVENT],
      fromBlock: 10n,
      toBlock: 19n,
      retry: { retries: 0, sleep: async () => undefined },
    }),
    (error: unknown) => error instanceof GetLogsInconsistentError,
  );
}

async function testAlchemyTopicScanRequestCount() {
  await withEnv({ DISCOVERY_RPC_URL: DEDICATED, DISCOVERY_GETLOGS_MAX_BLOCKS: undefined }, async () => {
    assert.equal(ALCHEMY_FREE_GETLOGS_BLOCKS, 10n);
    assert.equal(v2NearHeadUsesTopicScan(V2_PAIR_LOG_CHUNK), false);
    assert.equal(v2NearHeadUsesTopicScan(V2_PAIR_LOG_CHUNK + 1), true);

    const pairs = Array.from({ length: V2_PAIR_LOG_CHUNK + 1 }, (_, index) => pair(index + 1));
    const queries: Array<{ address?: string | string[]; names: string[]; from: bigint; to: bigint }> = [];
    const client = {
      getLogs: async (params: {
        address?: string | string[];
        events: Array<{ name?: string }>;
        fromBlock: bigint;
        toBlock: bigint;
      }) => {
        queries.push({
          address: params.address,
          names: params.events.map((event) => event.name ?? ""),
          from: params.fromBlock,
          to: params.toBlock,
        });
        if (params.events.some((event) => event.name === "PairCreated")) return [];
        return [
          {
            address: pairs[0],
            blockNumber: params.fromBlock,
            blockHash: HASH,
            logIndex: 0,
            transactionHash: `0x${"ab".repeat(32)}`,
            topics: [],
          },
          {
            address: UNKNOWN,
            blockNumber: params.fromBlock,
            blockHash: HASH,
            logIndex: 1,
            transactionHash: `0x${"cd".repeat(32)}`,
            topics: [],
          },
        ];
      },
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
        number: blockNumber,
        timestamp: 1_700_000_000n,
        hash: HASH,
        parentHash: `0x${"22".repeat(32)}`,
      }),
    } as unknown as PublicClient;

    const fetched = await fetchV2RangeLogs(client, catalog(pairs), 100n, 109n, false);
    const swapQueries = queries.filter((query) => query.names.includes("Swap"));
    assert.equal(swapQueries.length, 3);
    assert.ok(swapQueries.every((query) => query.address == null));
    assert.ok(swapQueries.every((query) => query.to - query.from + 1n <= 10n));
    assert.equal(fetched.pairLogs?.length, 1);
    assert.equal(fetched.pairLogs?.[0]?.address.toLowerCase(), pairs[0]!.toLowerCase());
    assert.equal(queries.filter((query) => query.names.includes("PairCreated")).length, 3);
    assert.equal(String(queries[0]?.address).toLowerCase(), ROBINHOOD_V2_VENUE.factory.toLowerCase());
  });
}

async function testSmallCatalogKeepsAddressFilter() {
  await withEnv({ DISCOVERY_RPC_URL: DEDICATED, DISCOVERY_GETLOGS_MAX_BLOCKS: undefined }, async () => {
    const queries: Array<string | string[] | undefined> = [];
    await fetchV2RangeLogs({
      getLogs: async (params: { address?: string | string[]; events: Array<{ name?: string }> }) => {
        if (params.events.some((event) => event.name === "Swap")) queries.push(params.address);
        return [];
      },
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
        number: blockNumber,
        timestamp: 1n,
        hash: HASH,
        parentHash: `0x${"22".repeat(32)}`,
      }),
    } as unknown as PublicClient, catalog([PAIR as `0x${string}`]), 20n, 21n, false);
    assert.equal(queries.length, 3);
    assert.deepEqual(queries[0], [PAIR]);
  });
}

async function testTopicScanFallsBackWhenCapped() {
  await withEnv({ DISCOVERY_RPC_URL: DEDICATED, DISCOVERY_GETLOGS_MAX_BLOCKS: undefined }, async () => {
    const pairs = Array.from({ length: V2_PAIR_LOG_CHUNK + 1 }, (_, index) => pair(index + 1));
    let addressQueries = 0;
    const logs = await getV2NearHeadPairLogs({
      getLogs: async (params: { address?: string | string[]; fromBlock: bigint; toBlock: bigint }) => {
        if (params.address == null) {
          return Array.from({ length: 10_000 }, (_, index) => ({
            address: pairs[0],
            blockNumber: params.fromBlock,
            blockHash: HASH,
            logIndex: index,
            transactionHash: `0x${(index + 1).toString(16).padStart(64, "0")}`,
            topics: [],
          }));
        }
        addressQueries += 1;
        return [];
      },
      getBlockReceipts: async () => [],
    } as unknown as PublicClient, pairs, 50n, 50n);
    assert.deepEqual(logs, []);
    assert.ok(addressQueries >= 2);
  });
}

async function testAddressLimitSplitsChunk() {
  assert.equal(isAddressFilterTooLarge({ message: "exceed max addresses or topics per search position" }), true);
  const pairs = [PAIR, OTHER] as `0x${string}`[];
  const widths: number[] = [];
  const logs = await getV2NearHeadPairLogs({
    getLogs: async (params: { address?: string | string[] }) => {
      const width = Array.isArray(params.address) ? params.address.length : 0;
      widths.push(width);
      if (width > 1) throw new Error("exceed max addresses or topics per search position");
      return [];
    },
    getBlockReceipts: async () => [],
  } as unknown as PublicClient, pairs, 1n, 1n);
  assert.deepEqual(logs, []);
  assert.ok(widths.includes(2));
  assert.ok(widths.includes(1));
}

async function testTopicScanEmptyPageStillReconcilesAndFailsClosed() {
  await withEnv({ DISCOVERY_RPC_URL: DEDICATED, DISCOVERY_GETLOGS_MAX_BLOCKS: undefined }, async () => {
    const pairs = Array.from({ length: V2_PAIR_LOG_CHUNK + 1 }, (_, index) => pair(index + 1));
    const seen: Array<{ from: bigint; to: bigint; address?: string | string[] }> = [];
    const logs = await getV2NearHeadPairLogs({
      getLogs: async (params: { address?: string | string[]; fromBlock: bigint; toBlock: bigint }) => {
        seen.push({ from: params.fromBlock, to: params.toBlock, address: params.address });
        return [];
      },
      getBlockReceipts: async () => [],
    } as unknown as PublicClient, pairs, 50n, 59n);
    assert.deepEqual(logs, []);
    assert.equal(seen.length, 3);
    assert.ok(seen.every((query) => query.address == null));

    await assert.rejects(
      () => getV2NearHeadPairLogs({
        getLogs: async () => null,
        getBlockReceipts: async () => [],
      } as unknown as PublicClient, pairs, 50n, 59n),
      /non-array payload/,
    );

    await assert.rejects(
      () => getV2NearHeadPairLogs({
        getLogs: async (params: { fromBlock: bigint; toBlock: bigint }) => {
          if (params.fromBlock === 50n && params.toBlock === 59n) return [];
          return [{
            address: pairs[0],
            blockNumber: 52n,
            blockHash: HASH,
            logIndex: 0,
            transactionHash: `0x${"ab".repeat(32)}`,
            topics: [],
          }];
        },
        getBlockReceipts: async () => [],
      } as unknown as PublicClient, pairs, 50n, 59n),
      (error: unknown) => error instanceof GetLogsInconsistentError,
    );
    assert.equal(TOPIC_SCAN_LIVE_PROBED, false);
  });
}

async function testBudgetFromFixture() {
  const recorded = fixture();
  const previous = planAlchemyFreeCatchUp({ v2TopicScan: false });
  const revised = planAlchemyFreeCatchUp({ v2TopicScan: true });
  const moving = planAlchemyFreeMovingHeadCatchUp({ v2TopicScan: true });
  const fallback = planTenBlockCapFallback({ v2TopicScan: true });
  assert.equal(revised.confirmedHead.toString(), recorded.confirmedHead);
  assert.equal(revised.v2.resumeFrom.toString(), recorded.v2ResumeFrom);
  assert.equal(revised.v4.resumeFrom.toString(), recorded.v4ResumeFrom);
  assert.equal(Number(revised.v2.span), recorded.v2Span);
  assert.equal(Number(revised.v4.span), recorded.v4Span);
  assert.equal(revised.v2PairChunks, recorded.previousV2PairChunks);
  assert.equal(previous.v2.tenBlockChunks, 305);
  assert.equal(previous.v2PairGetLogs, 305 * recorded.previousV2PairChunks * 3);
  assert.equal(revised.v2PairGetLogs, 305 * 3);
  assert.equal(revised.v2PairQueriesPerChunk, 1);
  assert.equal(revised.reconcileMultiplier, 3);
  assert.ok(revised.v2PairGetLogs < previous.v2PairGetLogs / 100);
  assert.equal(revised.catchUpCu, 5_280_820);
  assert.equal(Number((revised.catchUpSeconds / 3600).toFixed(2)), 4.89);
  assert.equal(RECORDED_V2_PAIR_COUNT, recorded.v2PairCount);
  assert.ok(moving.growthBlocksDuringFrozenSnapshot >= 114_000);
  assert.ok(moving.growthBlocksDuringFrozenSnapshot < 115_000);
  assert.ok(moving.movingCatchUpCu > revised.catchUpCu);
  assert.ok(moving.movingCatchUpHours > revised.catchUpSeconds / 3600);
  assert.equal(moving.paidUpgradeRequiredForFrozenCatchUp, false);
  assert.equal(moving.movingHeadConvergesAtFreeRate, false);
  assert.equal(moving.paidUpgradeRequiredForMovingHeadCatchUp, true);
  assert.equal(moving.paidUpgradeRequiredToStayLive, true);
  assert.equal(fallback.v2PairChunks, recorded.previousV2PairChunks);
  assert.equal(fallback.addressChunkGetLogs, recorded.previousV2PairChunks * 3);
  assert.ok(fallback.fallbackCu > fallback.tenBlockTopicGetLogs * 60);
  assert.ok(fallback.allFrozenV2WindowsFallbackCu > revised.catchUpCu);
  console.log(JSON.stringify({
    frozenHead: {
      previousCatchUpCu: previous.catchUpCu,
      catchUpCu: revised.catchUpCu,
      catchUpHours: Number((revised.catchUpSeconds / 3600).toFixed(2)),
      v2PairGetLogs: revised.v2PairGetLogs,
      v4GetLogs: revised.v4GetLogs,
      paidUpgradeRequiredForCatchUp: moving.paidUpgradeRequiredForFrozenCatchUp,
    },
    movingHead: {
      growthBlocksDuringFrozenSnapshot: moving.growthBlocksDuringFrozenSnapshot,
      growthGetLogs: moving.growthGetLogs,
      extraHeadReads: moving.extraHeadReads,
      v4TxLookups: moving.v4TxLookups,
      timestampReads: moving.timestampReads,
      omittedFrozenLiveLoopCu: moving.omittedFrozenLiveLoopCu,
      growthIndexCu: moving.growthIndexCu,
      catchUpCu: moving.movingCatchUpCu,
      catchUpCuWithRetry: moving.movingCatchUpCuWithRetry,
      catchUpHoursAtFreeRate: Number(moving.movingCatchUpHours.toFixed(2)),
      convergesAtFreeRate: moving.movingHeadConvergesAtFreeRate,
      paidUpgradeRequiredForCatchUp: moving.paidUpgradeRequiredForMovingHeadCatchUp,
    },
    stayLive: {
      dailyCu: moving.stayLiveDailyCu,
      cuPerSecond: Number(moving.stayLiveCuPerSecond.toFixed(2)),
      fitsCuPerSecond: moving.stayLiveFitsCuPerSecond,
      fitsMonthlyAllowance: moving.stayLiveFitsMonthlyAllowance,
      paidUpgradeRequired: moving.paidUpgradeRequiredToStayLive,
    },
    capFallback: fallback,
    topicScanLiveProbed: moving.topicScanLiveProbed,
    previousV2PairGetLogs: previous.v2PairGetLogs,
    searchDailyCu: revised.searchDailyCu,
  }));
}

async function main() {
  await testFlagsStayFalse();
  await testReconcileStillTriplesAndFailsClosed();
  await testAlchemyTopicScanRequestCount();
  await testSmallCatalogKeepsAddressFilter();
  await testTopicScanFallsBackWhenCapped();
  await testAddressLimitSplitsChunk();
  await testTopicScanEmptyPageStillReconcilesAndFailsClosed();
  await testBudgetFromFixture();
  console.log("PASS discovery Alchemy Free request counts, V2 topic scan, and reconcile fail-closed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
