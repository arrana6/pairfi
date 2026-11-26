/**
 * Crash-replay and bounded reorg checks for Robinhood Chain 4663 and 46630.
 * Uses the canonical projector. It does not open a database or submit a transaction.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bucketStart } from "@/lib/analytics/math";
import { cursorParentClaim, rewoundCursor } from "@/lib/agents/observations/scan-plan";
import { affectedCandleOpens, candleIsSuppressed, candleReplayPlan, gapsForOrphan } from "@/lib/discovery/history-gap";
import { legacySwapId, swapId } from "@/lib/discovery/identity";
import { applyDiscoveryReceipts, planSwapWrite, SwapIdentityError } from "@/lib/discovery/receipts";
import { backfillChain, mayDropUnscopedUnique } from "@/lib/discovery/swap-identity";
import { isTransientDbError } from "@/lib/discovery/db-retry";
import { restoreMarketFields } from "@/lib/discovery/market-state";
import { cursorFailure, cursorRowDecision, encodeSwapCursor, readSwapCursor, swapCursorFilter } from "@/lib/discovery/swap-cursor";
import { homeCatalogQuery } from "@/lib/home/catalog-query";
import {
  chartHistoryAfterSuppression,
  combinedRecoveryView,
  gapsAfterObservation,
  recoveryHidesPostAncestor,
  snapshotWritePlan,
  suppressGappedCandles,
  tradeFallsInGap,
  tradeIsCanonical,
} from "@/lib/indexer/chart-gaps";
import { forkCoverage, ingestionAllowed, retainCanonicalFacts } from "@/lib/indexer/fork-reconcile";
import { isQuarantineStorageError, quarantineHidesMarket } from "@/lib/indexer/public-quarantine";
import {
  automaticAncestor,
  assessRecoveryAncestor,
  isRecoveryStorageError,
  episodesFromLegacy,
  openQuarantineEpisode,
  pairIsCanonical,
  planQuarantine,
  planQuarantineRelease,
  releaseQuarantineEpisode,
  planRecoveryApplication,
  projectorFailureClass,
  QuarantineStorageHalt,
  recoveryBlocksProjector,
  recoveryWriteTarget,
  resumeBlock,
  verificationPersists,
  type StoredRecovery,
} from "@/lib/indexer/recovery";
import type { DiscoverySwapRecord } from "@/lib/discovery/types";
import {
  applyDiscoverySwap,
  applyHolderEffect,
  CANONICAL_REORG_BOUND,
  claimFee,
  commitRange,
  emptyProjector,
  eventIdentity,
  extensionStatus,
  foldPositions,
  locateCommonAncestor,
  canonicalHeaderNumbers,
  catchUpExtension,
  overlappingExtension,
  rebuildAggregates,
  recoverReorg,
  type CanonicalHeader,
  type RangeBatch,
} from "@/lib/indexer/canonical";
import { DiscoveryEngine, MemoryDiscoveryStore } from "@/lib/discovery/engine";

const CHAINS = [4663, 46630] as const;

function hash(chainId: number, n: number, salt = "a"): string {
  const body = `${chainId.toString(16).padStart(8, "0")}${n.toString(16).padStart(8, "0")}`.padEnd(64, salt);
  return `0x${body.slice(0, 64)}`;
}

function chain(chainId: number, from: number, count: number, salt = "a"): CanonicalHeader[] {
  const headers: CanonicalHeader[] = [];
  for (let i = 0; i < count; i++) {
    const number = from + i;
    const parent = number === 0 ? `0x${"0".repeat(64)}` : headers[i - 1]?.hash ?? hash(chainId, number - 1, salt);
    headers.push({ number: BigInt(number), hash: hash(chainId, number, salt), parentHash: parent });
  }
  return headers;
}

function batch(headers: CanonicalHeader[], extra: Omit<RangeBatch, "headers"> = {}): RangeBatch {
  return { headers, ...extra };
}

function remediation() {
  assert.notEqual(swapId(4663, "0xabc", 1), swapId(46630, "0xabc", 1));
  assert.equal(legacySwapId("0xabc", 1), "0xabc:1");
  const pending = { chainId: null, marketChainId: 4663, txHash: "0xabc", logIndex: 1 };
  assert.equal(backfillChain(pending), 4663);
  assert.throws(() => backfillChain({ ...pending, chainId: 46630 }));
  const backfilled = { ...pending, chainId: 4663 };
  assert.equal(mayDropUnscopedUnique([pending]), false);
  assert.equal(mayDropUnscopedUnique([backfilled]), true);
  assert.equal(mayDropUnscopedUnique([{ ...backfilled, chainId: 46630 }]), false);
  assert.equal(mayDropUnscopedUnique([backfilled, backfilled]), false);
  assert.equal(planSwapWrite(4663, null), "insert");
  assert.equal(planSwapWrite(4663, { chainId: 4663, txHash: "0xabc", logIndex: 1 }), "replay");
  assert.throws(() => planSwapWrite(4663, { chainId: null, txHash: "0xabc", logIndex: 1 }), SwapIdentityError);
  assert.throws(() => planSwapWrite(4663, { chainId: 46630, txHash: "0xabc", logIndex: 1 }), SwapIdentityError);

  const at = new Date("2026-11-05T12:07:00.000Z");
  assert.equal(bucketStart(at, "1h").toISOString(), "2026-11-05T12:00:00.000Z");
  assert.equal(bucketStart(at, "1d").toISOString(), "2026-11-05T00:00:00.000Z");
  assert.equal(affectedCandleOpens(at, at, "1h")[0]?.toISOString(), "2026-11-05T12:00:00.000Z");
  assert.equal(affectedCandleOpens(at, at, "1d")[0]?.toISOString(), "2026-11-05T00:00:00.000Z");
  assert.equal(affectedCandleOpens(at, at, "5m")[0]?.toISOString(), "2026-11-05T12:05:00.000Z");
  assert.equal(candleReplayPlan(true), "suppress");
  assert.equal(candleReplayPlan(false), "replace-from-retained");

  const storedLate = chain(4663, 100, 10);
  const forkedLate = storedLate.map((header) => ({ ...header, hash: hash(4663, Number(header.number), "d"), parentHash: hash(4663, Number(header.number) - 1, "d") }));
  assert.deepEqual(automaticAncestor(storedLate, forkedLate), { error: "unbounded" });
  const proposal = { number: 90n, hash: hash(4663, 90), parentHash: hash(4663, 89) };
  const refused = assessRecoveryAncestor(proposal, { ...proposal, hash: hash(4663, 90, "e") });
  assert.equal(refused.status, "refused");
  assert.throws(() => resumeBlock(refused));
  const verified = assessRecoveryAncestor(proposal, proposal);
  assert.equal(verified.status, "verified");
  assert.equal(resumeBlock(verified), 91n);

  const quarantine = planQuarantine(null, { pairId: "0xpair", isPrimary: true });
  assert.equal(quarantine.deletePair, false);
  assert.equal(quarantine.isPrimary, true);
  assert.equal(planQuarantine({ pairId: "0xpair" }, { pairId: "0xpair", isPrimary: true }).write, false);
  assert.equal(pairIsCanonical({ releasedAt: null }), false);
  assert.equal(pairIsCanonical({ releasedAt: new Date(0) }), true);
  assert.equal(planQuarantineRelease({ txHash: "0xaaa", blockHash: "0xbbb", isPrimary: true }, { txHash: "0xaaa", blockHash: "0xbbb" }).status, "released");
  assert.equal(planQuarantineRelease({ txHash: "0xaaa", blockHash: "0xbbb", isPrimary: false }, { txHash: "0xccc", blockHash: "0xbbb" }).status, "refused");

  assert.equal(cursorParentClaim({}, null), "absent");
  assert.equal(cursorParentClaim({ indexedParentHash: "0xparent" }, null), "rescan");
  assert.equal(cursorParentClaim({ indexedParentHash: "0xparent" }, "0xparent"), "verified");
  const rewound = rewoundCursor({
    chainId: 4663,
    tokenAddress: "0x" + "11".repeat(20),
    startBlock: 1n,
    indexedToBlock: 10n,
    coveredFrom: null,
    coveredTo: null,
    completeness: "partial",
    indexedBlockHash: "0xhash",
    indexedParentHash: "0xparent",
    historyComplete: false,
  }, 4n);
  assert.equal(rewound.indexedBlockHash, null);
  assert.equal(rewound.indexedParentHash, null);

  const root = new URL("..", import.meta.url);
  const read = (name: string) => readFileSync(new URL(name, root), "utf8");
  const prismaMigration = read("prisma/migrations/20261105110000_canonical_indexing/migration.sql");
  const discoverySql = read("prisma/operational/pairfi_discovery_canonical.sql");
  const nativeSql = read("prisma/operational/pairfi_native_46630_canonical.sql");
  const identitySql = read("prisma/operational/pairfi_discovery_swap_identity.sql");
  const transferSql = read("prisma/operational/transfer_cursor_no_change.sql");
  assert.equal(prismaMigration.includes('ALTER TABLE "TokenTransferCursor"'), false);
  assert.equal(prismaMigration.includes("DROP INDEX"), false);
  assert.equal(discoverySql.includes('ALTER TABLE "TokenTransferCursor"'), false);
  assert.equal(nativeSql.includes('ALTER TABLE "DiscoveredSwap"'), false);
  assert.ok(nativeSql.includes("SET ROLE pairfi_native_owner"));
  assert.ok(nativeSql.includes("TO pairfi_native_app"));
  const proof = identitySql.indexOf("chain backfill is incomplete");
  const drop = identitySql.indexOf('DROP INDEX IF EXISTS "DiscoveredSwap_txHash_logIndex_key"');
  assert.ok(proof > 0 && drop > proof);
  assert.ok(transferSql.includes("No transfer DDL"));
  console.log("PASS canonical remediation identity, recovery, and migration guards");
}

async function receiptConsistency() {
  const writes: string[] = [];
  let counters = 0;
  const raw = new Map<string, { chainId: number | null; txHash: string; logIndex: number }>();
  const receipts = new Set<string>();
  const db = {
    async discoveredSwapFind(txHash: string, logIndex: number) {
      return [...raw.values()].find((row) => row.txHash === txHash && row.logIndex === logIndex) ?? null;
    },
  };
  const writer = {
    discoveredSwap: {
      findFirst: async ({ where }: { where: { txHash: string; logIndex: number } }) => db.discoveredSwapFind(where.txHash, where.logIndex),
      create: async ({ data }: { data: { id: string; chainId: number | null; txHash: string; logIndex: number } }) => {
        if ([...raw.values()].some((row) => row.txHash === data.txHash && row.logIndex === data.logIndex)) {
          const error = new Error("unique") as Error & { code?: string };
          error.code = "P2002";
          throw error;
        }
        raw.set(data.id, data);
        writes.push(`raw:${data.id}`);
      },
    },
    discoverySwapReceipt: {
      findUnique: async ({ where }: { where: { chainId_txHash_logIndex: { chainId: number; txHash: string; logIndex: number } } }) => {
        const key = `${where.chainId_txHash_logIndex.chainId}:${where.chainId_txHash_logIndex.txHash}:${where.chainId_txHash_logIndex.logIndex}`;
        return receipts.has(key) ? { chainId: where.chainId_txHash_logIndex.chainId } : null;
      },
      create: async ({ data }: { data: { chainId: number; txHash: string; logIndex: number } }) => {
        const key = `${data.chainId}:${data.txHash}:${data.logIndex}`;
        if (receipts.has(key)) {
          const error = new Error("unique") as Error & { code?: string };
          error.code = "P2002";
          throw error;
        }
        receipts.add(key);
        writes.push(`receipt:${key}`);
      },
    },
    discoveredMarket: {
      update: async () => {
        counters += 1;
      },
    },
  };
  const row = (chainId: number): DiscoverySwapRecord => ({
    id: legacySwapId("0xabc", 7),
    marketId: `${chainId}:uniswap-v2:0x${"ab".repeat(20)}`,
    txHash: "0xabc",
    logIndex: 7,
    blockNumber: 3n,
    timestamp: new Date("2026-11-05T12:07:00.000Z"),
    trader: null,
    sender: null,
    amount0: "1",
    amount1: "1",
    baseAmount: "1",
    quoteAmount: "1",
    priceQuote: "1",
    priceUsd: null,
    side: "BUY",
    sqrtPriceX96: null,
    liquidity: null,
  });
  await applyDiscoveryReceipts(writer as never, [row(4663)], [row(4663)]);
  assert.equal(counters, 1);
  assert.equal(raw.size, 1);
  await applyDiscoveryReceipts(writer as never, [row(4663)], [row(4663)]);
  assert.equal(counters, 1, "replay does not count");
  raw.set(legacySwapId("0xdef", 8), { chainId: 46630, txHash: "0xdef", logIndex: 8 });
  const other = { ...row(4663), txHash: "0xdef", logIndex: 8, marketId: row(4663).marketId };
  await assert.rejects(() => applyDiscoveryReceipts(writer as never, [other], [other]), SwapIdentityError);
  assert.equal(counters, 1, "rejected raw insert does not count");
  assert.equal(receipts.has("4663:0xdef:8"), false);
  console.log("PASS discovery receipt and raw swap consistency");
}

function prompt2d() {
  assert.equal(quarantineHidesMarket({ releasedAt: null }, null), true);
  assert.equal(quarantineHidesMarket(null, { releasedAt: null }), true);
  assert.equal(quarantineHidesMarket({ releasedAt: new Date(0) }, { releasedAt: new Date(0) }), false);
  assert.equal(quarantineHidesMarket(null, null), false);
  const catalog = JSON.stringify(homeCatalogQuery({
    board: "liquidity",
    venue: "all",
    offset: 0,
    limit: 25,
    native: true,
    discovery: false,
    chainId: 46630,
    usdQuote: "0x0",
    now: new Date("2026-11-05T00:00:00.000Z"),
  }));
  assert.match(catalog, /PairQuarantine/);
  assert.match(catalog, /TokenQuarantine/);
  assert.match(catalog, /releasedAt/);

  const at = new Date("2026-11-05T12:07:00.000Z");
  for (const bucket of ["5m", "1h", "1d"] as const) {
    const open = bucketStart(at, bucket);
    const gaps = [{ bucket, openTime: open }];
    assert.equal(suppressGappedCandles(bucket, [{ t: open.toISOString() }], gaps).length, 0);
    const kept = new Date(open.getTime() - (bucket === "1d" ? 86_400_000 : bucket === "1h" ? 3_600_000 : 300_000));
    assert.equal(suppressGappedCandles(bucket, [{ t: kept.toISOString() }], gaps).length, 1);
  }
  const five = bucketStart(at, "5m");
  const shared = [{ bucket: "5m", openTime: five }];
  assert.equal(suppressGappedCandles("5m", [{ t: five.toISOString() }], shared).length, 0);
  assert.equal(suppressGappedCandles("5m", [{ t: five.toISOString() }], shared).length, 0);
  assert.equal(snapshotWritePlan("5m", five, shared), "skip-gapped");
  assert.equal(gapsAfterObservation(shared).length, 1);
  assert.equal(snapshotWritePlan("1h", bucketStart(at, "1h"), shared), "write");
  assert.equal(tradeFallsInGap(at, shared), true);
  const openRecovery = { status: "open", proposedNumber: 100n };
  assert.equal(tradeIsCanonical(101n, openRecovery), false);
  assert.equal(tradeIsCanonical(100n, openRecovery), true);
  assert.equal(tradeIsCanonical(101n, { status: "verified", proposedNumber: 100n }), false);
  assert.equal(recoveryHidesPostAncestor({ status: "verified", proposedNumber: 100n }), true);
  assert.equal(chartHistoryAfterSuppression({ gaps: 1, recoveryOpen: true, dropped: true }), "incomplete");

  const checkpoint = { number: 200n, hash: hash(4663, 200), parentHash: hash(4663, 199) };
  const ancestor = { number: 120n, hash: hash(4663, 120), parentHash: hash(4663, 119) };
  const verified: StoredRecovery = {
    projector: "native",
    chainId: 46630,
    status: "verified",
    checkpointNumber: checkpoint.number,
    checkpointHash: checkpoint.hash,
    checkpointParentHash: checkpoint.parentHash,
    proposedNumber: ancestor.number,
    proposedHash: ancestor.hash,
    proposedParentHash: ancestor.parentHash,
  };
  const applied = planRecoveryApplication(verified, checkpoint);
  assert.equal(applied.status, "applied");
  if (applied.status === "applied") {
    assert.equal(applied.checkpoint.number, 120n);
    assert.equal(applied.resumeFrom, 121n);
    assert.equal(applied.idempotent, false);
    const again = planRecoveryApplication({ ...verified, status: "applied" }, applied.checkpoint);
    assert.equal(again.status, "applied");
    if (again.status === "applied") assert.equal(again.idempotent, true);
  }
  const moved = planRecoveryApplication(verified, { ...checkpoint, hash: hash(4663, 200, "z") });
  assert.equal(moved.status, "failed");
  assert.equal(recoveryBlocksProjector("verified"), true);
  assert.equal(recoveryBlocksProjector("applied"), false);
  const decision = assessRecoveryAncestor(ancestor, ancestor);
  const persisted = verificationPersists(decision);
  assert.equal(persisted.status, "verified");
  if (persisted.status === "verified") assert.equal(persisted.checkpointUpdated, false);
  assert.equal(recoveryWriteTarget("native"), "IndexerState");
  assert.equal(recoveryWriteTarget("discovery:4663:uniswap-v2"), "DiscoveryIndexerState");
  assert.notEqual(recoveryWriteTarget("native"), recoveryWriteTarget("discovery:4663:uniswap-v2"));
  const missingRecovery = { code: "P2021", message: "The table public.CanonicalRecovery does not exist" };
  assert.equal(isRecoveryStorageError(missingRecovery), true);
  assert.equal(projectorFailureClass(missingRecovery), "halt");
  assert.equal(isTransientDbError(missingRecovery), false);
  const missingQuarantine = { code: "P2021", message: "The table public.PairQuarantine does not exist" };
  assert.equal(isQuarantineStorageError(missingQuarantine), true);
  assert.equal(projectorFailureClass(new QuarantineStorageHalt("native", "PairQuarantine or TokenQuarantine is unavailable")), "halt");
  assert.equal(isTransientDbError(missingQuarantine), false);
  assert.equal(planQuarantine(null, { pairId: "0xpair", isPrimary: true }).isPrimary, true);

  const v2 = restoreMarketFields({
    swap: { sqrtPriceX96: null, liquidity: null, priceQuote: "2", priceUsd: "2", timestamp: at, blockNumber: 10n, tick: null },
    liquidity: { source: "v2-sync", reserveBase: "1000000", reserveQuote: "2000000", liquidity: null, blockNumber: 10n },
    quoteDecimals: 6,
    quoteUsd: "1",
    rawMissing: false,
  });
  assert.equal(v2.proven, true);
  assert.equal(v2.tick, null);
  assert.equal(v2.liquidityUsd, "4");
  const missingDecimals = restoreMarketFields({
    swap: { sqrtPriceX96: null, liquidity: "9", priceQuote: "2", priceUsd: null, timestamp: at, blockNumber: 10n, tick: 7 },
    liquidity: { source: "v2-sync", reserveBase: "1", reserveQuote: "1", liquidity: null, blockNumber: 10n },
    quoteDecimals: null,
    quoteUsd: "1",
    rawMissing: false,
  });
  assert.equal(missingDecimals.tick, 7);
  assert.equal(missingDecimals.liquidityUsd, null);
  const missingEvidence = restoreMarketFields({ swap: null, liquidity: null, quoteDecimals: 6, quoteUsd: "1", rawMissing: false });
  assert.equal(missingEvidence.proven, false);
  assert.equal(missingEvidence.tick, null);
  assert.equal(missingEvidence.liquidityUsd, null);
  const v4 = restoreMarketFields({
    swap: { sqrtPriceX96: "1", liquidity: "50", priceQuote: "1", priceUsd: null, timestamp: at, blockNumber: 11n, tick: null },
    liquidity: { source: "v4-modify-liquidity", reserveBase: null, reserveQuote: null, liquidity: "999", blockNumber: 11n },
    quoteDecimals: 18,
    quoteUsd: "1",
    rawMissing: false,
  });
  assert.equal(v4.liquidityUsd, null);
  assert.equal(v4.liquidity, "50");
  assert.notEqual(v4.liquidity, "999");

  const tx = `0x${"ab".repeat(32)}`;
  const current = encodeSwapCursor(4663, tx, 4);
  const decoded = readSwapCursor(current, 4663);
  assert.equal(decoded.status, "resolve");
  if (decoded.status === "resolve") {
    assert.equal(decoded.key.chainId, 4663);
    assert.equal(decoded.key.logIndex, 4);
    assert.equal(swapCursorFilter(4663, "uniswap-v2", "0xpool", decoded.key).marketId, "4663:uniswap-v2:0xpool");
  }
  const legacy = readSwapCursor(`${tx}:4`, 4663);
  assert.equal(legacy.status, "resolve");
  if (legacy.status === "resolve") assert.equal(legacy.key.chainId, 4663);
  assert.equal(readSwapCursor(encodeSwapCursor(46630, tx, 4), 4663).status, "invalid");
  assert.equal(readSwapCursor(`46630:${tx}:4`, 4663).status, "invalid");
  assert.equal(cursorRowDecision(0), "expired");
  assert.equal(cursorRowDecision(2), "ambiguous");
  assert.equal(cursorFailure("expired").code, "cursor_expired");
  assert.equal(readSwapCursor("not-a-cursor", 4663).status, "invalid");

  const root = new URL("..", import.meta.url);
  const schema = readFileSync(new URL("prisma/schema.prisma", root), "utf8");
  const swapModel = schema.slice(schema.indexOf("model DiscoveredSwap {"), schema.indexOf("model DiscoverySwapReceipt"));
  assert.equal(swapModel.includes("@@unique([txHash, logIndex])"), false);
  assert.equal(swapModel.includes("@@unique([chainId, txHash, logIndex])"), true);
  assert.match(swapModel, /pairfi_discovery_swap_identity.sql/);
  const generated = readFileSync(new URL("lib/generated/prisma/models/DiscoveredSwap.ts", root), "utf8");
  assert.equal(generated.includes("txHash_logIndex"), true);
  const migration = readFileSync(new URL("prisma/migrations/20261105110000_canonical_indexing/migration.sql", root), "utf8");
  assert.equal(migration.includes("DROP INDEX"), false);
  const ingest = readFileSync(new URL("indexer/ingest.ts", root), "utf8");
  const launches = ingest.slice(ingest.indexOf("if (launches)"));
  assert.ok(launches.indexOf("QuarantineStorageHalt") < launches.indexOf("rewindNativeCanonical"));
  assert.match(ingest, /not an RPC error/);
  const read = (name: string) => readFileSync(new URL(name, root), "utf8");
  assert.match(read("lib/home/native-public.ts"), /publicNativePairWhere/);
  assert.match(read("lib/home/markets.ts"), /nativeQuarantineSql/);
  assert.match(read("lib/api/markets.ts"), /publicNativePairWhere/);
  assert.match(read("lib/api/stats.ts"), /publicNativePairWhere/);
  assert.match(read("lib/data/service.ts"), /suppressGappedCandles/);
  assert.match(read("lib/data/service.ts"), /tradeIsCanonical/);
  assert.match(read("lib/data/service.ts"), /activeTokenQuarantineExclusion/);
  const snapshots = read("indexer/snapshots.ts");
  assert.match(snapshots, /snapshotWritePlan/);
  assert.equal(snapshots.includes("priceHistoryGap.delete"), false);
  assert.equal(read("lib/indexer/native-canonical.ts").includes("oracleSnapshot.delete"), false);
  console.log("PASS prompt 2d quarantine, chart gaps, recovery application, cursors, and schema end state");
  console.log("NOTE generated Prisma client still declares DiscoveredSwap.txHash_logIndex until a later prisma generate; this run did not regenerate it");
}

function prompt2e() {
  const ancestor = { number: 100n, hash: hash(46630, 100), parentHash: hash(46630, 99) };
  const blocks: { number: bigint; hash: string; parentHash: string }[] = [];
  let parentHash = ancestor.hash;
  for (let number = 101; number <= 110; number += 1) {
    const block = { number: BigInt(number), hash: hash(46630, number), parentHash };
    blocks.push(block);
    parentHash = block.hash;
  }
  const facts = [
    { id: "kept", blockNumber: 90n },
    { id: "fork", blockNumber: 110n },
  ];
  assert.equal(tradeIsCanonical(110n, null), true, "fork trade is visible before a recovery exists");
  const open = { status: "open", proposedNumber: 100n };
  assert.equal(tradeIsCanonical(110n, open), false);
  assert.equal(tradeIsCanonical(90n, open), true);
  const verified = verificationPersists(assessRecoveryAncestor(
    { number: ancestor.number, hash: ancestor.hash, parentHash: ancestor.parentHash },
    ancestor,
  ));
  assert.equal(verified.status, "verified");
  if (verified.status === "verified") assert.equal(verified.checkpointUpdated, false);

  const covered = forkCoverage({ ancestor, blocks, factBlocks: [110n] });
  assert.equal(covered.ok, true);
  const retained = retainCanonicalFacts(facts, ancestor.number, covered);
  assert.deepEqual(retained.map((fact) => fact.id), ["kept"]);
  const resumed = { status: "resumed", proposedNumber: 100n, reconciliation: "complete" as const };
  assert.equal(recoveryHidesPostAncestor(resumed), false);
  assert.equal(tradeIsCanonical(110n, resumed), true, "a trade ingested after a completed recovery is public");
  assert.equal(ingestionAllowed(resumed), true);
  const repeated = retainCanonicalFacts(retained, ancestor.number, forkCoverage({ ancestor, blocks: [], factBlocks: [] }));
  assert.deepEqual(repeated.map((fact) => fact.id), ["kept"]);

  const missing = forkCoverage({ ancestor, blocks: [], factBlocks: [110n] });
  assert.equal(missing.ok, false);
  assert.equal(retainCanonicalFacts(facts, ancestor.number, missing).length, 2);
  const unresolved = { status: "resumed", proposedNumber: 100n, reconciliation: "incomplete" as const };
  assert.equal(tradeIsCanonical(110n, unresolved), false);
  assert.equal(tradeIsCanonical(110n, { status: "resumed", proposedNumber: 100n }), false);
  assert.equal(ingestionAllowed(unresolved), false);
  assert.equal(ingestionAllowed({ status: "resumed", reconciliation: null }), false);
  assert.equal(chartHistoryAfterSuppression({ gaps: 0, recoveryOpen: recoveryHidesPostAncestor(unresolved), dropped: true }), "incomplete");

  const gapOpen = bucketStart(new Date("2026-01-01T00:02:00.000Z"), "5m");
  const candles = [
    { t: gapOpen.toISOString() },
    { t: new Date(gapOpen.getTime() + 300_000).toISOString() },
  ];
  assert.equal(suppressGappedCandles("5m", candles, [{ bucket: "5m", openTime: gapOpen }]).length, 1);
  assert.equal(tradeFallsInGap(gapOpen, [{ bucket: "5m", openTime: gapOpen }]), true);

  const second = { status: "open", proposedNumber: 120n };
  const duringSecond = combinedRecoveryView([second, resumed]);
  assert.equal(duringSecond?.proposedNumber, 120n);
  assert.equal(tradeIsCanonical(110n, duringSecond), true);
  assert.equal(tradeIsCanonical(130n, duringSecond), false);
  const secondDone = combinedRecoveryView([
    { status: "resumed", proposedNumber: 120n, reconciliation: "complete" },
    resumed,
  ]);
  assert.equal(secondDone, null);
  assert.equal(tradeIsCanonical(125n, secondDone), true);
  assert.equal(forkCoverage({
    ancestor,
    blocks: [{ number: 112n, hash: hash(46630, 112), parentHash: ancestor.hash }],
    factBlocks: [],
  }).ok, false);

  const opened = openQuarantineEpisode(null, {
    subject: "0xpair",
    blockNumber: "10",
    blockHash: "0xbbb",
    txHash: "0xaaa",
    reason: "orphaned-launch",
    quarantinedAt: "2026-01-01T00:00:00.000Z",
  });
  assert.equal(opened.wrote, true);
  assert.equal(quarantineHidesMarket({ releasedAt: null }, null), true);
  assert.equal(pairIsCanonical({ releasedAt: null }), false);
  assert.equal(planQuarantine({ pairId: "0xpair", releasedAt: null }, { pairId: "0xpair", isPrimary: true }).write, false);
  const replay = openQuarantineEpisode(opened.record, {
    subject: "0xpair",
    blockNumber: "10",
    blockHash: "0xbbb",
    txHash: "0xaaa",
    reason: "orphaned-launch",
    quarantinedAt: "2026-01-02T00:00:00.000Z",
  });
  assert.equal(replay.wrote, false);
  assert.equal(replay.record, opened.record);

  const released = releaseQuarantineEpisode(opened.record, { txHash: "0xaaa", blockHash: "0xbbb" }, "2026-02-01T00:00:00.000Z");
  assert.equal(released.status, "released");
  assert.equal(quarantineHidesMarket({ releasedAt: new Date(released.record!.releasedAt!) }, null), false);
  assert.equal(pairIsCanonical({ releasedAt: new Date(released.record!.releasedAt!) }), true);
  const repeatedRelease = releaseQuarantineEpisode(released.record, { txHash: "0xaaa", blockHash: "0xbbb" }, "2026-03-01T00:00:00.000Z");
  assert.equal(repeatedRelease.status, "released");
  assert.equal(repeatedRelease.record, released.record);
  assert.equal(repeatedRelease.record!.episodes[0], released.record!.episodes[0]);
  assert.equal(released.record!.episodes[0]!.id, opened.record.episodes[0]!.id);
  assert.equal(released.record!.episodes[0]!.txHash, opened.record.episodes[0]!.txHash);

  const mismatch = releaseQuarantineEpisode(opened.record, { txHash: "0xccc", blockHash: "0xbbb" }, "2026-02-01T00:00:00.000Z");
  assert.equal(mismatch.status, "refused");
  assert.equal(mismatch.record, opened.record);
  const legacy = episodesFromLegacy({ txHash: "0xaaa", blockHash: "0xbbb", reason: "orphaned-launch" }, "2026-02-01T00:00:00.000Z");
  const reopened = openQuarantineEpisode({ releasedAt: "2026-02-01T00:00:00.000Z", episodes: legacy }, {
    subject: "0xpair",
    blockNumber: "40",
    blockHash: "0xddd",
    txHash: "0xeee",
    reason: "orphaned-launch",
    quarantinedAt: "2026-04-01T00:00:00.000Z",
  });
  assert.equal(reopened.wrote, true);
  assert.equal(reopened.record.episodes[0], legacy[0]);
  assert.equal(reopened.record.episodes[0]!.txHash, "0xaaa");
  assert.equal(reopened.record.releasedAt, null);
  assert.equal(quarantineHidesMarket({ releasedAt: null }, null), true);
  assert.equal(planQuarantine({ pairId: "0xpair", releasedAt: new Date(0) }, { pairId: "0xpair", isPrimary: true }).write, true);
  assert.equal(planQuarantine({ pairId: "0xpair", releasedAt: new Date(0) }, { pairId: "0xpair", isPrimary: true }).deletePair, false);
  const staleRelease = releaseQuarantineEpisode(reopened.record, { txHash: "0xaaa", blockHash: "0xbbb" }, "2026-05-01T00:00:00.000Z");
  assert.equal(staleRelease.status, "refused");
  assert.equal(staleRelease.record, reopened.record);
  assert.equal(isQuarantineStorageError(Object.assign(new Error("missing"), { code: "P2021", meta: { table: "PairQuarantine" } })), true);

  const root = new URL("..", import.meta.url);
  const read = (name: string) => readFileSync(new URL(name, root), "utf8");
  const store = read("lib/indexer/recovery-store.ts");
  const nativeApply = store.slice(store.indexOf('target === "discovery"'), store.indexOf("function jsonObject"));
  assert.ok(nativeApply.indexOf("nativeForkCoverage") < nativeApply.indexOf("indexerState.update"));
  assert.ok(nativeApply.indexOf('reconciliation: "incomplete"') < nativeApply.indexOf("indexerState.update"));
  const eraseAt = nativeApply.indexOf("eraseNativeForkFacts");
  assert.ok(eraseAt >= 0 && nativeApply.indexOf('reconciliation: "complete"', eraseAt) > eraseAt);
  assert.ok(nativeApply.indexOf('reconciliationOf(row.evidenceJson) === "complete"') < nativeApply.indexOf("eraseNativeForkFacts"));
  assert.match(store, /ingestionAllowed/);
  assert.match(read("lib/data/service.ts"), /combinedRecoveryView/);
  const canonical = read("lib/indexer/native-canonical.ts");
  const erase = canonical.slice(canonical.indexOf("export async function eraseNativeForkFacts"), canonical.indexOf("export async function findNativeAncestor"));
  assert.equal(erase.includes("isPrimary"), false);
  assert.match(erase, /invalidateTradeSnapshots/);
  assert.match(canonical, /priceHistoryGap\.upsert/);
  assert.equal(erase.includes("oracleSnapshot.delete"), false);
  const rewind = canonical.slice(canonical.indexOf("export async function rewindNativeCanonical"), canonical.indexOf("export async function eraseNativeForkFacts"));
  assert.ok(rewind.indexOf("CanonicalRecoveryHalt") < rewind.indexOf("eraseNativeForkFacts"));
  assert.match(canonical, /openQuarantineEpisode/);
  assert.equal(canonical.includes("pair.delete"), false);
  assert.equal(canonical.includes("token.delete"), false);
  const discovery = read("lib/discovery/canonical-reorg.ts");
  assert.match(discovery, /gapsForOrphan/);
  assert.match(discovery, /restoreMarketFields/);
  const orphanGaps = gapsForOrphan("market", new Date(0), new Date(0), "orphaned-swap");
  assert.equal(candleIsSuppressed(orphanGaps, "market", "state", new Date(0)), true);
  assert.equal(candleReplayPlan(true), "suppress");
  console.log("PASS prompt 2e recovery finalization and quarantine episodes");
}

function testCatchUpHeaderPlan() {
  const numbers = canonicalHeaderNumbers(1_000n, 2_000n, 1_008n);
  assert.equal(numbers[0], 1_000n);
  assert.ok(numbers.includes(1_008n));
  assert.equal(numbers[numbers.length - 1], 2_000n);
  assert.equal(numbers.length, 66);
  const tailFrom = 1_937n;
  const headers = [header(1_000n, 999n), header(1_008n, 1_007n)];
  for (let n = tailFrom; n <= 2_000n; n += 1n) headers.push(header(n, n - 1n));
  assert.equal(catchUpExtension(header(1_008n, 1_007n), headers, 1_000n, 2_000n), "extend");
  assert.equal(catchUpExtension({ ...header(1_008n, 1_007n), hash: `0x${"ab".repeat(32)}` }, headers, 1_000n, 2_000n), "parent_mismatch");
  assert.equal(catchUpExtension(header(900n, 899n), headers, 1_000n, 2_000n), "gap");
  const attached = header(1_000n, 999n);
  const seam = { number: 999n, hash: attached.parentHash, parentHash: header(998n, 997n).hash };
  assert.equal(catchUpExtension(seam, [attached, ...headers.filter((row) => row.number >= tailFrom)], 1_000n, 2_000n), "extend");
  assert.equal(canonicalHeaderNumbers(10n, 20n, null).length, 11);
  console.log("PASS catch-up header plan stays inside the reorg bound and refuses a broken seam");
}

function header(n: bigint, parent: bigint) {
  return {
    number: n,
    hash: `0x${n.toString(16).padStart(64, "0")}`,
    parentHash: `0x${parent.toString(16).padStart(64, "0")}`,
  };
}

async function main() {
  testCatchUpHeaderPlan();
  remediation();
  prompt2d();
  prompt2e();
  await receiptConsistency();
  for (const chainId of CHAINS) {
    const headers = chain(chainId, 1, 3);
    const swap = {
      chainId,
      txHash: hash(chainId, 1),
      logIndex: 4,
      marketId: `${chainId}:uniswap-v2:0x${"ab".repeat(20)}`,
      side: "BUY" as const,
      blockNumber: 2n,
    };
    const trade = {
      chainId,
      txHash: hash(chainId, 2),
      logIndex: 1,
      pairId: `pair-${chainId}`,
      wallet: "0x" + "11".repeat(20),
      side: "BUY" as const,
      tokenAmount: 10n,
      quoteAmount: 5n,
      valueUsd: 5n,
      blockNumber: 2n,
    };
    const holder = {
      chainId,
      txHash: hash(chainId, 3),
      logIndex: 2,
      token: "0x" + "22".repeat(20),
      from: "0x" + "00".repeat(20),
      to: "0x" + "33".repeat(20),
      value: 7n,
      blockNumber: 2n,
    };
    const fee = { txHash: hash(chainId, 4), logIndex: 8, blockNumber: 2n };
    let native = commitRange(emptyProjector("native", chainId), batch(headers, { trades: [trade], holders: [holder], fees: [fee] }));
    let discovery = commitRange(emptyProjector("discovery", chainId), batch(headers, { swaps: [swap] }));
    native = commitRange(native, batch(headers, { trades: [trade], holders: [holder], fees: [fee] }));
    discovery = commitRange(discovery, batch(headers, { swaps: [swap] }));
    const nativeAgg = rebuildAggregates(native);
    const discoveryAgg = rebuildAggregates(discovery);
    assert.equal(native.trades.length, 1);
    assert.equal(native.fees.length, 1);
    assert.equal(nativeAgg.balances.get(`${chainId}:${holder.token}:0x${"33".repeat(20)}`), 7n);
    assert.equal(nativeAgg.positions.get(`${chainId}:${trade.pairId}:${trade.wallet}`)?.quantity, 10n);
    assert.equal(nativeAgg.positions.get(`${chainId}:${trade.pairId}:${trade.wallet}`)?.tradeCount, 1);
    assert.equal(discoveryAgg.counters.get(swap.marketId!)?.tradeCount, 1);
    assert.equal(discovery.swaps.length, 1);
    assert.equal(native.swaps.length, 0, "native projector does not store discovery swaps");
    assert.equal(discovery.trades.length, 0, "discovery projector does not store native trades");

    const crashed = commitRange(emptyProjector("native", chainId), batch(headers, { trades: [trade], holders: [holder], fees: [fee] }), { crashBeforeCheckpoint: true });
    assert.equal(crashed.checkpoint, null);
    assert.equal(crashed.trades.length, 0);
    assert.equal(crashed.holders.length, 0);
    assert.equal(crashed.fees.length, 0);
    const discoveryCrashed = commitRange(emptyProjector("discovery", chainId), batch(headers, { swaps: [swap] }), { crashBeforeCheckpoint: true });
    assert.equal(discoveryCrashed.checkpoint, null);
    assert.equal(discoveryCrashed.swaps.length, 0);

    const fork = [
      { number: 3n, hash: hash(chainId, 3, "b"), parentHash: headers[1]!.hash },
      { number: 4n, hash: hash(chainId, 4, "b"), parentHash: hash(chainId, 3, "b") },
    ];
    const orphanTrade = { ...trade, txHash: hash(chainId, 9), logIndex: 3, blockNumber: 3n, tokenAmount: 4n };
    const canonical = [...headers.slice(0, 2), ...fork];
    const base = commitRange(emptyProjector("native", chainId), batch(headers.slice(0, 2), { trades: [trade], holders: [holder], fees: [fee] }));
    const withOrphan = commitRange(base, batch([headers[2]!], { trades: [orphanTrade] }));
    const recovered = recoverReorg(withOrphan, canonical);
    assert.ok(!("error" in recovered));
    if ("error" in recovered) return;
    assert.equal(recovered.checkpoint?.hash, headers[1]!.hash);
    assert.equal(recovered.trades.some((row) => row.blockNumber === 3n), false);
    const rebuilt = rebuildAggregates(recovered);
    assert.equal(rebuilt.positions.get(`${chainId}:${trade.pairId}:${trade.wallet}`)?.quantity, 10n);
    const replayed = commitRange(recovered, batch(fork, { trades: [{ ...orphanTrade, txHash: hash(chainId, 8), blockNumber: 4n }] }));
    assert.equal(replayed.trades.length, 2);
    assert.equal(rebuildAggregates(replayed).positions.get(`${chainId}:${trade.pairId}:${trade.wallet}`)?.quantity, 14n);

    const deep = chain(chainId, 1, Number(CANONICAL_REORG_BOUND) + 3, "c");
    let deepState = emptyProjector("native", chainId);
    deepState = commitRange(deepState, batch(deep.slice(0, 1)));
    for (let i = 1; i < deep.length; i++) deepState = commitRange(deepState, batch([deep[i]!]));
    const shifted = deep.map((header) => ({ ...header, hash: hash(chainId, Number(header.number), "d"), parentHash: hash(chainId, Number(header.number) - 1, "d") }));
    const unbounded = recoverReorg(deepState, shifted);
    assert.deepEqual(unbounded, { error: "unbounded" });
    assert.equal(deepState.checkpoint?.number, deep[deep.length - 1]!.number);

    const unknown = applyDiscoverySwap(new Map(), new Set(), { ...swap, marketId: null });
    const malformed = applyDiscoverySwap(new Map(), new Set(), { ...swap, txHash: "0x1234" });
    assert.equal(unknown, false);
    assert.equal(malformed, false);
    const fees = new Set<string>();
    assert.equal(claimFee(fees, chainId, fee.txHash, fee.logIndex), true);
    assert.equal(claimFee(fees, chainId, fee.txHash, fee.logIndex), false);
    assert.equal(eventIdentity(chainId, fee.txHash, fee.logIndex) === eventIdentity(chainId === 4663 ? 46630 : 4663, fee.txHash, fee.logIndex), false);

    const overlap = overlappingExtension(headers[2]!, headers.slice(1));
    assert.equal(overlap, "extend");
    const changed = { ...headers[2]!, hash: hash(chainId, 3, "e") };
    const mismatch = overlappingExtension(headers[2]!, [headers[1]!, changed]);
    assert.equal(mismatch, "parent_mismatch");
    assert.equal(extensionStatus(null, headers), "legacy");
    const ancestor = locateCommonAncestor(headers, canonical);
    assert.ok(!("error" in ancestor));
    if ("error" in ancestor) return;
    assert.equal(ancestor.ancestor.number, 2n);

    const balances = new Map<string, bigint>();
    const applied = new Set<string>();
    assert.equal(applyHolderEffect(balances, applied, holder), true);
    assert.equal(applyHolderEffect(balances, applied, holder), false);
    const sell = foldPositions([trade, { ...trade, side: "SELL", txHash: hash(chainId, 5), logIndex: 2, tokenAmount: 4n, blockNumber: 3n }]);
    assert.equal(sell.get(`${chainId}:${trade.pairId}:${trade.wallet}`)?.quantity, 6n);
    assert.equal(sell.get(`${chainId}:${trade.pairId}:${trade.wallet}`)?.tradeCount, 2);

    const store = new MemoryDiscoveryStore();
    const engine = new DiscoveryEngine(store, async () => ({ name: null, symbol: null, decimals: 18, totalSupply: null, status: "FAILED", error: "metadata unavailable" }));
    const missing = engine.ingestV2Swap(chainId, `0x${"44".repeat(20)}`, {
      sender: `0x${"55".repeat(20)}`,
      to: `0x${"66".repeat(20)}`,
      amount0In: 1n,
      amount1In: 0n,
      amount0Out: 0n,
      amount1Out: 1n,
    }, { timestamp: new Date(0), txHash: hash(chainId, 6), logIndex: 0, blockNumber: 1n });
    assert.equal(missing, null);
    assert.equal(engine.stats.swapsUnknownPool, 1);
    assert.equal(store.listSwaps(`${chainId}:uniswap-v2:missing`).length, 0);
    console.log(`PASS canonical replay and bounded reorg chain ${chainId}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
