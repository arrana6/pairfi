/**
 * Offline canonical and freshness checks.
 * The rewind fixture is an in-process mock, not PostgreSQL.
 * No Robinhood RPC and no production database.
 */
import assert from "node:assert/strict";
import { PrismaClient } from "@/lib/generated/prisma/client";
import { canonicalJournal } from "@/lib/discovery/canonical-journal";
import { CanonicalAdvanceRefused, assessIndexerWindow } from "@/lib/discovery/canonical-advance";
import { rewindDiscoveryEvidence } from "@/lib/discovery/canonical-rewind";
import { planLegacyCheckpointResync } from "@/lib/discovery/canonical-store";
import {
  inspectLegacyCheckpoint,
  planLegacyCheckpointRecovery,
  verifyCanonicalReconstruction,
  CanonicalRecoveryRefused,
} from "@/lib/discovery/canonical-recovery";
import { rebuildOverlappingAggregates } from "@/lib/discovery/canonical-rebuild";
import { classifyIndexingFreshness, freshnessFromCheckpoints } from "@/lib/discovery/chain-freshness";
import { setDiscoveryDatabaseForTests } from "@/lib/discovery/db";
import { DISCOVERY_HEAD_PUBLICATION_ENABLED, planHeadPublication } from "@/lib/discovery/head-publication";
import {
  WriterFenceRequired,
  WriterFenceStale,
  bindWriterFence,
  requireDiscoveryFence,
  resetDiscoveryFenceForTests,
  type WriterFence,
} from "@/lib/discovery/writer-fence";
import {
  canonicalHeaderNumbers,
  canonicalSpanCoverage,
  extensionStatus,
  locateCommonAncestor,
  type CanonicalHeader,
} from "@/lib/indexer/canonical";

function hash(n: number, salt = 1): string {
  return `0x${(salt * 1_000_000 + n).toString(16).padStart(64, "0")}`;
}

function series(from: number, to: number, salt = 1): CanonicalHeader[] {
  const rows: CanonicalHeader[] = [];
  for (let n = from; n <= to; n += 1) {
    rows.push({ number: BigInt(n), hash: hash(n, salt), parentHash: hash(n - 1, salt) });
  }
  return rows;
}

function diverge(from: number, to: number, parentSalt: number, salt: number): CanonicalHeader[] {
  const rows: CanonicalHeader[] = [];
  for (let n = from; n <= to; n += 1) {
    rows.push({
      number: BigInt(n),
      hash: hash(n, salt),
      parentHash: n === from ? hash(n - 1, parentSalt) : hash(n - 1, salt),
    });
  }
  return rows;
}

type Snapshot = { id: string; marketId: string; blockNumber: bigint; source: string };
type Swap = {
  id: string;
  marketId: string;
  side: string;
  blockNumber: bigint;
  logIndex: number;
  timestamp: Date;
  priceQuote: string | null;
  priceUsd: string | null;
};

function whereMatch(row: { marketId: string; blockNumber: bigint }, where: {
  marketId?: { startsWith?: string; in?: string[] };
  blockNumber?: { gt?: bigint; lte?: bigint };
}): boolean {
  if (where.marketId?.startsWith && !row.marketId.startsWith(where.marketId.startsWith)) return false;
  if (where.marketId?.in && !where.marketId.in.includes(row.marketId)) return false;
  if (where.blockNumber?.gt != null && !(row.blockNumber > where.blockNumber.gt)) return false;
  if (where.blockNumber?.lte != null && !(row.blockNumber <= where.blockNumber.lte)) return false;
  return true;
}

async function main() {
  canonicalJournal.reset();
  const stored = series(1, 10);
  const next = series(11, 12);
  assert.equal(extensionStatus(stored[9]!, next), "extend");
  assert.equal(canonicalSpanCoverage(11n, 12n, next), "full");
  const wide = canonicalHeaderNumbers(1n, 200n, null);
  assert.equal(canonicalSpanCoverage(1n, 200n, wide.map((number) => ({
    number,
    hash: hash(Number(number)),
    parentHash: hash(Number(number) - 1),
  }))), "tail");
  canonicalJournal.record("discovery:4663:uniswap-v2", [...stored, ...next]);
  assert.equal(canonicalJournal.tip("discovery:4663:uniswap-v2")?.number, 12n);
  assert.equal(canonicalJournal.tip("discovery:4663:uniswap-v2")?.hash, hash(12));

  const mismatched = [{ ...next[0]!, parentHash: hash(10, 9) }, next[1]!];
  assert.equal(extensionStatus(stored[9]!, mismatched), "parent_mismatch");

  const shallowObserved = [...series(1, 7), ...diverge(8, 12, 1, 2)];
  const shallow = locateCommonAncestor(stored, shallowObserved);
  assert.ok(!("error" in shallow));
  if ("error" in shallow) return;
  assert.equal(shallow.ancestor.number, 7n);
  assert.deepEqual(shallow.orphanNumbers, [8n, 9n, 10n]);

  const deepStored = series(1, 80);
  const deepObserved = diverge(16, 80, 2, 2);
  const deep = locateCommonAncestor(deepStored, deepObserved);
  assert.deepEqual(deep, { error: "unbounded" });

  const marketId = "4663:uniswap-v2:0x1111111111111111111111111111111111111111";
  const snapshots: Snapshot[] = [
    { id: "keep", marketId, blockNumber: 7n, source: "v2-sync:1" },
    { id: "orphan-a", marketId, blockNumber: 10n, source: "v2-sync:1" },
    { id: "orphan-b", marketId, blockNumber: 10n, source: "v2-sync:4" },
  ];
  const swaps: Swap[] = [
    { id: "swap-old", marketId, side: "BUY", blockNumber: 7n, logIndex: 1, timestamp: new Date("2026-01-01T00:00:00Z"), priceQuote: "1", priceUsd: "1" },
    { id: "swap-new", marketId, side: "SELL", blockNumber: 10n, logIndex: 2, timestamp: new Date("2026-01-02T00:00:00Z"), priceQuote: "2", priceUsd: "2" },
  ];
  let checkpoint = { id: "4663:uniswap-v2", lastBlock: 10n, safeBlock: 10n };
  let cursor = { id: "4663:uniswap-v2", lastBlock: 10n };
  let candleDeletes = 0;
  let canonicalDeletes = 0;
  const markets = [{ id: marketId, tradeCount: 4, buyCount: 3, sellCount: 1 }];
  const tx = {
    $queryRaw: async (strings?: TemplateStringsArray) => {
      const sql = Array.isArray(strings) ? strings.join(" ") : "";
      if (sql.includes("discovery_writer_fence")) return [{ epoch: 1n }];
      return [];
    },
    $executeRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join(" ");
      if (sql.includes("DiscoveredCandle")) candleDeletes += 1;
      if (sql.includes("CanonicalBlock")) canonicalDeletes += 1;
      return 1;
    },
    discoveredSwap: {
      findMany: async (args: { where: Parameters<typeof whereMatch>[1] }) => swaps.filter((row) => whereMatch(row, args.where)),
      deleteMany: async (args: { where: { id: { in: string[] } } }) => {
        const ids = new Set(args.where.id.in);
        const before = swaps.length;
        for (let i = swaps.length - 1; i >= 0; i -= 1) if (ids.has(swaps[i]!.id)) swaps.splice(i, 1);
        return { count: before - swaps.length };
      },
    },
    liquiditySnapshot: {
      findMany: async (args: { where: Parameters<typeof whereMatch>[1] }) => snapshots.filter((row) => whereMatch(row, args.where)),
      deleteMany: async (args: { where: { id: { in: string[] } } }) => {
        const ids = new Set(args.where.id.in);
        const before = snapshots.length;
        for (let i = snapshots.length - 1; i >= 0; i -= 1) if (ids.has(snapshots[i]!.id)) snapshots.splice(i, 1);
        return { count: before - snapshots.length };
      },
    },
    discoveredCandle: { deleteMany: async () => { candleDeletes += 1; return { count: 1 }; } },
    discoveryMetricBucket: { deleteMany: async () => ({ count: 1 }) },
    discoveryMetricCursor: {
      findUnique: async () => cursor,
      update: async (args: { data: { lastBlock: bigint } }) => { cursor = { ...cursor, lastBlock: args.data.lastBlock }; },
    },
    discoveryIndexerState: {
      findUnique: async () => checkpoint,
      update: async (args: { data: { lastBlock: bigint; safeBlock: bigint } }) => {
        checkpoint = { ...checkpoint, ...args.data };
      },
    },
    discoveredMarket: {
      findMany: async () => markets,
      update: async (args: { data: { tradeCount: number; liquidityUsd: null } }) => {
        markets[0]!.tradeCount = args.data.tradeCount;
        assert.equal(args.data.liquidityUsd, null);
      },
    },
  };
  const removed = await bindWriterFence(
    { chainId: 4663, role: "discovery-4663", epoch: 1n, ownerPid: 1 },
    () => rewindDiscoveryEvidence(tx as never, {
    chainId: 4663,
    venueId: "uniswap-v2",
    ancestor: shallow.ancestor,
    orphanNotBefore: new Date("2026-01-01T12:00:00Z"),
  }));
  assert.equal(removed.snapshots, 2);
  assert.equal(removed.swaps, 1);
  assert.deepEqual(snapshots.map((row) => row.id), ["keep"]);
  assert.deepEqual(swaps.map((row) => row.id), ["swap-old"]);
  assert.equal(checkpoint.lastBlock, 7n);
  assert.equal(checkpoint.safeBlock, 7n);
  assert.equal(cursor.lastBlock, 7n);
  assert.equal(candleDeletes, 1);
  assert.equal(canonicalDeletes, 1);
  assert.equal(markets[0]!.tradeCount, 3);

  canonicalJournal.reset();
  canonicalJournal.record("discovery:4663:uniswap-v2", stored);
  const restarted = extensionStatus(canonicalJournal.tip("discovery:4663:uniswap-v2"), series(11, 12));
  assert.equal(restarted, "extend");
  assert.equal(canonicalJournal.tip("discovery:4663:uniswap-v2")?.number, 10n);

  canonicalJournal.reset();
  await assert.rejects(
    () => assessIndexerWindow({
      chainId: 4663,
      venueId: "uniswap-v2",
      from: 11n,
      to: 12n,
      checkpointBlock: 10n,
      readHeader: async () => { throw new Error("header read is not identity"); },
    }),
    (err: unknown) => err instanceof CanonicalAdvanceRefused && err.reason === "unverified" && /do not invent one/i.test(err.message),
  );
  const legacy = planLegacyCheckpointResync(100n);
  assert.equal(legacy.writes, false);
  assert.equal(legacy.fromBlock, 36n);
  assert.equal(legacy.toBlock, 100n);
  const legacyMissing = inspectLegacyCheckpoint({ chainId: 4663, venueId: "uniswap-v2", checkpointBlock: 100n, stored: [] });
  assert.equal(legacyMissing.ready, false);
  assert.equal(legacyMissing.missingNumbers.length, 65);
  assert.equal(legacyMissing.missingNumbers[0], 36n);
  assert.equal(legacyMissing.missingNumbers[64], 100n);
  assert.equal(legacyMissing.checkpointHash, null);
  const recovery = planLegacyCheckpointRecovery(legacyMissing);
  assert.equal(recovery.writes, false);
  assert.equal(recovery.authorization, "required");
  assert.equal(recovery.action, "manual-resync");
  const linked = series(36, 100);
  assert.equal(verifyCanonicalReconstruction({
    chainId: 4663, venueId: "uniswap-v2", checkpointBlock: 100n, stored: [], proposed: linked,
  }).length, 65);
  assert.throws(
    () => verifyCanonicalReconstruction({
      chainId: 4663, venueId: "uniswap-v2", checkpointBlock: 100n, stored: [], proposed: series(50, 100),
    }),
    (err: unknown) => err instanceof CanonicalRecoveryRefused && err.reason === "insufficient-history",
  );
  assert.throws(
    () => verifyCanonicalReconstruction({
      chainId: 4663, venueId: "uniswap-v2", checkpointBlock: 100n, stored: linked, proposed: series(36, 100).map((header) => ({ ...header, hash: hash(Number(header.number), 2) })),
    }),
    (err: unknown) => err instanceof CanonicalRecoveryRefused && err.reason === "hash-mismatch",
  );
  const open = new Date("2026-01-01T00:00:00Z");
  const keptSwap = {
    marketId, blockNumber: 7n, logIndex: 1, timestamp: open, side: "BUY",
    quoteAmount: "5", baseAmount: "1", priceQuote: "2", priceUsd: null,
  };
  const rebuilt = rebuildOverlappingAggregates({
    orphanNotBefore: new Date(open.getTime() + 30_000),
    ancestorBlock: 7n,
    coverageSince: open,
    marketIds: [marketId],
    swaps: [keptSwap, { ...keptSwap, blockNumber: 10n, logIndex: 2, side: "SELL", quoteAmount: "9" }],
  });
  assert.equal(rebuilt.metrics.length, 1);
  assert.equal(rebuilt.metrics[0]!.trades, 1);
  assert.equal(rebuilt.metrics[0]!.buys, 1);
  assert.equal(rebuilt.metrics[0]!.quoteAmount, "5");
  assert.equal(rebuilt.candles.filter((candle) => candle.interval === "5m")[0]?.txCount, 1);
  const again = rebuildOverlappingAggregates({
    orphanNotBefore: new Date(open.getTime() + 30_000),
    ancestorBlock: 7n,
    coverageSince: open,
    marketIds: [marketId],
    swaps: [keptSwap, { ...keptSwap, blockNumber: 10n, logIndex: 2, side: "SELL", quoteAmount: "9" }],
  });
  assert.deepEqual(again.metrics, rebuilt.metrics);
  const gap = rebuildOverlappingAggregates({
    orphanNotBefore: new Date(open.getTime() + 30_000),
    ancestorBlock: 7n,
    coverageSince: null,
    marketIds: [marketId],
    swaps: [keptSwap],
  });
  assert.equal(gap.metrics.length, 0);
  assert.equal(gap.candles.length, 0);
  assert.ok(gap.incomplete.some((row) => row.reason === "insufficient-swap-coverage"));

  const now = Date.parse("2026-12-12T00:00:00Z");
  const recent = new Date(now - 1_000).toISOString();
  assert.equal(DISCOVERY_HEAD_PUBLICATION_ENABLED, false);
  assert.deepEqual(
    planHeadPublication({ enabled: DISCOVERY_HEAD_PUBLICATION_ENABLED, chainId: 4663, fenceEpoch: 7n, safeHead: 10n, rawHead: 18n, current: null }),
    { action: "reject", reason: "disabled" },
  );
  const disabled = classifyIndexingFreshness({
    checkpoints: [{ venueId: "uniswap-v2", lastBlock: 10n, safeBlock: 2n, updatedAt: recent }],
    observedHead: 18n,
    safeHead: 10n,
    observedAt: recent,
    headPublicationEnabled: false,
    nowMs: now,
  });
  assert.equal(disabled.classification, "unverified");
  assert.equal(disabled.reason, "head-publication-disabled");
  assert.equal(disabled.observedHead, null);
  assert.equal(disabled.lagBlocks, null);
  assert.equal(disabled.indexedBlock, "10");
  const missing = freshnessFromCheckpoints([], now);
  assert.equal(missing.classification, "unavailable");
  assert.equal(missing.reason, "checkpoint-missing");
  const staleHead = classifyIndexingFreshness({
    checkpoints: [{ venueId: "uniswap-v4", lastBlock: 10n, safeBlock: 2n, updatedAt: recent }],
    observedHead: 10n,
    safeHead: 10n,
    observedAt: new Date(now - 120_000).toISOString(),
    headPublicationEnabled: true,
    nowMs: now,
  });
  assert.equal(staleHead.classification, "unverified");
  assert.equal(staleHead.reason, "head-stale");
  assert.equal(staleHead.lagBlocks, null);

  canonicalJournal.reset();
  canonicalJournal.record("discovery:4663:uniswap-v2", stored);
  requireDiscoveryFence();
  const fence: WriterFence = { chainId: 4663, role: "discovery-4663", epoch: 7n, ownerPid: 1 };
  let epoch = 1n;
  let opened = false;
  const db = {
    $transaction: async (fn: (client: { $queryRaw: typeof txQuery }) => Promise<unknown>) => {
      opened = true;
      return fn({ ...tx, $queryRaw: txQuery });
    },
  };
  function txQuery(strings: TemplateStringsArray) {
    const sql = strings.join(" ");
    if (sql.includes("discovery_writer_fence")) return Promise.resolve(epoch == null ? [] : [{ epoch }]);
    return Promise.resolve([]);
  }
  setDiscoveryDatabaseForTests(db as unknown as PrismaClient);
  checkpoint = { id: "4663:uniswap-v2", lastBlock: 10n, safeBlock: 10n };
  await assert.rejects(
    () => bindWriterFence(fence, () => assessIndexerWindow({
      chainId: 4663,
      venueId: "uniswap-v2",
      from: 11n,
      to: 12n,
      checkpointBlock: 10n,
      readHeader: async (number) => {
        const row = shallowObserved.find((header) => header.number === number);
        return row ? { ...row, timestamp: 1_700_000_000n } : { number, hash: null, parentHash: null, timestamp: null };
      },
    })),
    (err: unknown) => err instanceof WriterFenceStale,
  );
  assert.equal(opened, true);
  assert.equal(checkpoint.lastBlock, 10n);

  await assert.rejects(
    () => assessIndexerWindow({
      chainId: 4663,
      venueId: "uniswap-v2",
      from: 11n,
      to: 12n,
      checkpointBlock: 10n,
      readHeader: async (number) => {
        const row = shallowObserved.find((header) => header.number === number);
        return row ? { ...row, timestamp: 1_700_000_000n } : { number, hash: null, parentHash: null, timestamp: null };
      },
    }),
    (err: unknown) => err instanceof WriterFenceRequired,
  );
  assert.equal(checkpoint.lastBlock, 10n);

  console.log("validate-discovery-canonical: ok (in-process mock, no PostgreSQL, no RPC)");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
}).finally(() => {
  canonicalJournal.reset();
  setDiscoveryDatabaseForTests(null);
  resetDiscoveryFenceForTests();
});
