/**
 * Offline live-writer control integration.
 * No production database and no Robinhood RPC.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Hex, PublicClient } from "viem";

import { startLiveStores, type LiveCatalogReader } from "../lib/discovery/live-catalog";
import { canonicalJournal } from "../lib/discovery/canonical-journal";
import { CanonicalAdvanceRefused, assessIndexerWindow } from "../lib/discovery/canonical-advance";
import { CANONICAL_HISTORY_PRUNE_ENABLED } from "../lib/discovery/canonical-store";
import { CONTRACT_DISCOVERY_INDEXER_ENABLED } from "../lib/discovery/contract-creation";
import { DISCOVERY_HEAD_PUBLICATION_ENABLED } from "../lib/discovery/head-publication";
import { caChainLookupEnabled } from "../lib/discovery/ca-chain-lookup";
import type { DiscoveryCheckpoint } from "../lib/discovery/types";
import { WriterFenceStale } from "../lib/discovery/writer-fence";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";
import { WriterLockLost } from "../lib/discovery/writer-lock";
import { LiveAdaptiveRange } from "../lib/discovery/adaptive-logs";
import {
  LIVE_PRODUCTION_ACTIVATION_APPROVED,
  assertForwardIndexingRange,
  beginIndexingWindow,
  clampIndexingRange,
  parseDiscoveryEndBlock,
  resolveLiveWriterControls,
  WriterConfigError,
  type LiveWriterControls,
} from "../lib/discovery/writer-controls";
import { discoveryStoragePolicy, selectRawSwapsForPersist } from "../lib/discovery/storage-policy";
import { pruneDiscovery, DiscoveryStorageGuard } from "../lib/discovery/storage";
import { CATCH_UP_BEHIND_BLOCKS } from "../lib/discovery/adaptive-logs";
import { dedupeV2PairAddresses, fetchV2RangeLogs, isLiveCatchUp, V2_PAIR_LOG_CHUNK, V2PairAddressInvalid } from "../lib/discovery/live";
import { LIVE_CACHE_LIMITS } from "../lib/discovery/live-catalog";
import { liveCatalogReader } from "../lib/discovery/live-catalog-db";
import { setDiscoveryDatabaseForTests } from "../lib/discovery/db";
import { V2_PAIR_CREATED_TOPIC } from "../lib/discovery/events";
import { getLogsSafe } from "../lib/discovery/adaptive-logs";
import { CacheCapacityError } from "../lib/discovery/lru";
import { LiveCatalogStore } from "../lib/discovery/live-catalog";
import { ROBINHOOD_V2_VENUE } from "../lib/discovery/constants";
import { discoveryGetLogsBlockLimit } from "../lib/discovery/writer-rpc";
import { discoveryProjector, overlappingExtension } from "../lib/indexer/canonical";
import { runLiveIndexer, startDiscoveryIndexer, type LiveIndexerIo, type LiveVenueRun } from "../indexer/discovery/index";

const HASH = `0x${"11".repeat(32)}`;
const PARENT = `0x${"22".repeat(32)}`;

function source(): string {
  return readFileSync(new URL("../indexer/discovery/index.ts", import.meta.url), "utf8");
}

function checkpoint(venueId: "uniswap-v2" | "uniswap-v4", block: bigint): DiscoveryCheckpoint {
  return {
    id: `4663:${venueId}`,
    chainId: 4663,
    venueId,
    lastBlock: block,
    safeBlock: block,
    startBlock: 1n,
  };
}

function client(head: bigint): PublicClient {
  return {
    getChainId: async () => 4663,
    getBlockNumber: async () => head,
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
      number: blockNumber,
      hash: HASH,
      parentHash: PARENT,
      timestamp: 1_700_000_000n,
    }),
  } as PublicClient;
}

function controls(extra: Record<string, string>): LiveWriterControls {
  const env: Record<string, string> = { ROBINHOOD_CHAIN_ID: "4663", ...extra };
  if ((env.DISCOVERY_MAX_WINDOWS || env.DISCOVERY_RECOVERY === "1") && env.DISCOVERY_END_BLOCK == null) {
    env.DISCOVERY_END_BLOCK = "999999999";
  }
  return resolveLiveWriterControls(env);
}

async function runOnce(input: {
  controls: LiveWriterControls;
  head: bigint;
  checkpoints: Partial<Record<"uniswap-v2" | "uniswap-v4", DiscoveryCheckpoint>>;
  endBlock?: bigint | null;
  confirmations?: bigint;
  reorg?: boolean;
  logs?: number;
  fail?: "lock" | "fence" | "canonical" | "rpc" | "db";
  observed?: { fetches: number; sleeps: number; persisted: number };
  realAssess?: boolean;
  canonicalTip?: { number: bigint; hash: string; parentHash: string };
}): Promise<{
  runs: LiveVenueRun[];
  ranges: Array<{ venueId: string; from: bigint; to: bigint; catchUp: boolean }>;
  persisted: number;
  sleeps: number;
  checkpoints: Array<{ lastBlock: bigint; safeBlock: bigint }>;
}> {
  const ranges: Array<{ venueId: string; from: bigint; to: bigint; catchUp: boolean }> = [];
  const checkpoints: Array<{ lastBlock: bigint; safeBlock: bigint }> = [];
  let persisted = 0;
  let sleeps = 0;
  let assessed = 0;
  const reader: LiveCatalogReader = {
    markets: async () => [],
    assets: async () => [],
    quoteReference: async () => [],
    checkpoint: async (venue) => input.checkpoints[venue],
    async *v2PairAddresses() {},
  };
  const io: LiveIndexerIo = {
    startStores: (chainId) => startLiveStores(chainId, reader),
    endBlock: input.endBlock !== undefined ? input.endBlock : input.controls.endBlock ?? undefined,
    confirmations: input.confirmations ?? 1n,
    sleep: async () => {
      sleeps += 1;
      if (input.observed) input.observed.sleeps += 1;
      throw new Error("bounded writer polled");
    },
    assess: input.realAssess
      ? assessIndexerWindow
      : async (assessedInput) => {
        assessed += 1;
        if (input.fail === "canonical") throw new CanonicalAdvanceRefused("unverified");
        if (input.reorg && assessed === 1) return { rewound: true, ancestor: assessedInput.from, record: [] };
        return {
          rewound: false,
          ancestor: null,
          record: [{ number: assessedInput.to, hash: HASH, parentHash: PARENT, timestamp: null }],
        };
      },
    fetchRange: async (venueId, _client, _store, from, to, catchUp) => {
      if (input.observed) input.observed.fetches += 1;
      if (input.fail === "rpc") throw Object.assign(new Error("upstream timeout"), { code: "ETIMEDOUT" });
      ranges.push({ venueId, from, to, catchUp });
      return { from, to, logs: [], timestamps: new Map(), getLogsMs: 0, timestampsMs: 0 };
    },
    ingestRange: async () => input.logs ?? 0,
    persist: async (_engine, store, next) => {
      if (input.fail === "fence") throw new WriterFenceStale("stale fence");
      if (input.fail === "db") throw Object.assign(new Error("can't reach database server"), { code: "P1001" });
      checkpoints.push({ lastBlock: next.lastBlock, safeBlock: next.safeBlock });
      persisted += 1;
      if (input.observed) input.observed.persisted += 1;
      store.upsertCheckpoint({ ...next, safeBlock: next.lastBlock });
    },
  };
  canonicalJournal.reset();
  if (input.canonicalTip) {
    canonicalJournal.record(discoveryProjector(4663, "uniswap-v2"), [input.canonicalTip]);
  }
  const runs = await runLiveIndexer(
    client(input.head),
    async () => {
      if (input.fail === "lock") throw new WriterLockLost("lock lost");
    },
    input.controls,
    io,
  );
  const cap = input.endBlock !== undefined ? input.endBlock : input.controls.endBlock;
  for (const range of ranges) {
    assert.ok(range.to >= range.from);
    if (cap != null) assert.ok(range.from <= cap && range.to <= cap);
  }
  return { runs, ranges, persisted, sleeps, checkpoints };
}

async function main() {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(CANONICAL_HISTORY_PRUNE_ENABLED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.equal(CONTRACT_DISCOVERY_INDEXER_ENABLED, false);
  assert.equal(DISCOVERY_HEAD_PUBLICATION_ENABLED, false);
  assert.equal(caChainLookupEnabled({}), false);

  const entry = source();
  const start = entry.indexOf("export async function startDiscoveryIndexer");
  const loop = entry.indexOf("export async function runLiveIndexer");
  const region = entry.slice(start, loop);
  const resolveAt = region.indexOf("resolveLiveWriterControls(process.env)");
  const gateAt = region.indexOf("assertLiveProductionActivation()");
  const bootAt = region.indexOf("bootDiscoveryWriter");
  const clientAt = region.indexOf("createDiscoveryClient");
  assert.ok(resolveAt >= 0 && resolveAt < gateAt && gateAt < bootAt && bootAt < clientAt);
  assert.match(entry, /const venues = controls\.venues/);
  assert.match(entry, /beginIndexingWindow/);
  assert.match(entry, /clampIndexingRange/);
  assert.match(entry, /skipSwaps: catchUp/);

  const saved = {
    venues: process.env.DISCOVERY_VENUES,
    windows: process.env.DISCOVERY_MAX_WINDOWS,
    recovery: process.env.DISCOVERY_RECOVERY,
    end: process.env.DISCOVERY_END_BLOCK,
    chain: process.env.ROBINHOOD_CHAIN_ID,
  };
  const restore = () => {
    for (const [key, value] of Object.entries({
      DISCOVERY_VENUES: saved.venues,
      DISCOVERY_MAX_WINDOWS: saved.windows,
      DISCOVERY_RECOVERY: saved.recovery,
      DISCOVERY_END_BLOCK: saved.end,
      ROBINHOOD_CHAIN_ID: saved.chain,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  try {
    let opened = 0;
    const hooks = {
      createClient: () => {
        opened += 1;
        throw new Error("RPC client constructed");
      },
      connect: async () => {
        opened += 1;
        throw new Error("database connection attempted");
      },
    };
    process.env.DISCOVERY_VENUES = "uniswap-v3";
    await assert.rejects(() => startDiscoveryIndexer(hooks), /Invalid Discovery venue/);
    delete process.env.DISCOVERY_VENUES;
    delete process.env.DISCOVERY_MAX_WINDOWS;
    delete process.env.DISCOVERY_RECOVERY;
    await assert.rejects(() => startDiscoveryIndexer(hooks), /separate production activation approval/);
    process.env.DISCOVERY_VENUES = "uniswap-v2,uniswap-v4";
    process.env.DISCOVERY_MAX_WINDOWS = "1";
    await assert.rejects(() => startDiscoveryIndexer(hooks), /exactly one venue/);
    process.env.DISCOVERY_RECOVERY = "1";
    process.env.DISCOVERY_VENUES = "uniswap-v2";
    delete process.env.DISCOVERY_MAX_WINDOWS;
    await assert.rejects(() => startDiscoveryIndexer(hooks), /requires DISCOVERY_MAX_WINDOWS/);
    process.env.ROBINHOOD_CHAIN_ID = "46630";
    process.env.DISCOVERY_MAX_WINDOWS = "1";
    await assert.rejects(() => startDiscoveryIndexer(hooks), /chain 4663/);
    assert.equal(opened, 0);

    const one = await runOnce({
      controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1" }),
      head: 122_200_000n,
      checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 122_046_236n) },
      logs: 4,
    });
    assert.equal(one.runs.length, 1);
    assert.equal(one.runs[0]?.venueId, "uniswap-v2");
    assert.equal(one.runs[0]?.attempts, 1);
    assert.equal(one.runs[0]?.completed, 1);
    assert.equal(one.runs[0]?.stop, "max_windows_reached");
    assert.equal(one.ranges.length, 1);
    assert.equal(one.ranges[0]?.from, 122_046_237n);
    assert.ok((one.ranges[0]?.to ?? 0n) - (one.ranges[0]?.from ?? 0n) + 1n > 1n);
    assert.notEqual(one.ranges[0]?.from, 122_049_283n);
    assert.equal(one.persisted, 1);
    assert.equal(one.sleeps, 0);

    const emptyObserved = { fetches: 0, sleeps: 0, persisted: 0 };
    const empty = await runOnce({
      controls: controls({ DISCOVERY_VENUES: "uniswap-v4", DISCOVERY_MAX_WINDOWS: "1" }),
      head: 122_000_000n,
      checkpoints: { "uniswap-v4": checkpoint("uniswap-v4", 121_787_235n) },
      logs: 0,
      observed: emptyObserved,
    });
    assert.equal(empty.ranges[0]?.from, 121_787_236n);
    assert.equal(empty.runs[0]?.attempts, 1);
    assert.equal(empty.runs[0]?.completed, 1);
    assert.equal(empty.persisted, 1);
    assert.equal(empty.sleeps, 0);
    assert.equal(emptyObserved.fetches, 1);

    const rpcObserved = { fetches: 0, sleeps: 0, persisted: 0 };
    const rpcError = Object.assign(new Error("upstream timeout"), { code: "ETIMEDOUT" });
    await assert.rejects(
      () => runOnce({
        controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1" }),
        head: 122_200_000n,
        checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 122_046_236n) },
        fail: "rpc",
        observed: rpcObserved,
      }),
      (error: unknown) => error instanceof Error && error.message === rpcError.message,
    );
    assert.equal(rpcObserved.fetches, 1);
    assert.equal(rpcObserved.persisted, 0);
    assert.equal(rpcObserved.sleeps, 0);

    const dbObserved = { fetches: 0, sleeps: 0, persisted: 0 };
    await assert.rejects(
      () => runOnce({
        controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1" }),
        head: 122_200_000n,
        checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 122_046_236n) },
        fail: "db",
        observed: dbObserved,
      }),
      (error: unknown) => error instanceof Error && (error as { code?: string }).code === "P1001",
    );
    assert.equal(dbObserved.fetches, 1);
    assert.equal(dbObserved.persisted, 0);
    assert.equal(dbObserved.sleeps, 0);

    const bounded = await runOnce({
      controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "5", DISCOVERY_END_BLOCK: "100" }),
      head: 5_000n,
      checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 90n) },
      confirmations: 1n,
    });
    assert.equal(bounded.runs[0]?.attempts, 1);
    assert.equal(bounded.runs[0]?.stop, "end_block_reached");
    assert.equal(bounded.ranges[0]?.from, 91n);
    assert.equal(bounded.ranges[0]?.to, 100n);
    assert.ok((bounded.ranges[0]?.to ?? 0n) > (bounded.ranges[0]?.from ?? 0n));
    assert.equal(bounded.sleeps, 0);

    for (const raw of [undefined, "", "  ", "-1", "1.5", "1e2", "0x40", "64 ", "+64"]) {
      assert.throws(
        () => parseDiscoveryEndBlock(raw),
        /DISCOVERY_END_BLOCK/,
      );
    }
    assert.equal(parseDiscoveryEndBlock("1064"), 1064n);
    assert.equal(resolveLiveWriterControls({
      DISCOVERY_VENUES: "uniswap-v2",
      DISCOVERY_MAX_WINDOWS: "1",
      DISCOVERY_END_BLOCK: "1064",
    }).endBlock, 1064n);
    assert.equal(resolveLiveWriterControls({}).endBlock, null);
    let endBlockOpened = 0;
    const refused = {
      createClient: () => {
        endBlockOpened += 1;
        throw new Error("RPC client constructed");
      },
      connect: async () => {
        endBlockOpened += 1;
        throw new Error("database connection attempted");
      },
    };
    process.env.ROBINHOOD_CHAIN_ID = "4663";
    process.env.DISCOVERY_VENUES = "uniswap-v2";
    process.env.DISCOVERY_MAX_WINDOWS = "1";
    delete process.env.DISCOVERY_RECOVERY;
    process.env.DISCOVERY_END_BLOCK = "-1";
    await assert.rejects(() => startDiscoveryIndexer(refused), /non-negative base-10 integer/);
    delete process.env.DISCOVERY_END_BLOCK;
    await assert.rejects(() => startDiscoveryIndexer(refused), /requires DISCOVERY_END_BLOCK/);
    assert.equal(endBlockOpened, 0);

    const sixtyFour = await runOnce({
      controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1", DISCOVERY_END_BLOCK: "1064" }),
      head: 50_000n,
      checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 1000n) },
      confirmations: 1n,
    });
    assert.equal(sixtyFour.runs.length, 1);
    assert.equal(sixtyFour.runs[0]?.attempts, 1);
    assert.equal(sixtyFour.runs[0]?.completed, 1);
    assert.equal(sixtyFour.ranges.length, 1);
    assert.equal(sixtyFour.ranges[0]?.from, 1001n);
    assert.equal(sixtyFour.ranges[0]?.to, 1064n);
    assert.equal((sixtyFour.ranges[0]?.to ?? 0n) - (sixtyFour.ranges[0]?.from ?? 0n) + 1n, 64n);

    const atHead = await runOnce({
      controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1", DISCOVERY_END_BLOCK: "1064" }),
      head: 80n,
      checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 70n) },
      confirmations: 1n,
    });
    assert.equal(atHead.ranges[0]?.from, 71n);
    assert.equal(atHead.ranges[0]?.to, 79n);
    assert.ok((atHead.ranges[0]?.to ?? 0n) <= 1064n);

    const past = await runOnce({
      controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1", DISCOVERY_END_BLOCK: "100" }),
      head: 50_000n,
      checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 150n) },
      confirmations: 1n,
      observed: { fetches: 0, sleeps: 0, persisted: 0 },
    });
    assert.equal(past.ranges.length, 0);
    assert.equal(past.persisted, 0);
    assert.equal(past.runs[0]?.attempts, 0);
    assert.equal(past.runs[0]?.stop, "end_block_reached");

    const previousOnce = process.env.DISCOVERY_ONCE;
    const previousConfirmations = process.env.DISCOVERY_CONFIRMATIONS;
    delete process.env.DISCOVERY_ONCE;
    process.env.DISCOVERY_CONFIRMATIONS = "8";
    const atEnd = await runOnce({
      controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1", DISCOVERY_END_BLOCK: "1064" }),
      head: 50_000n,
      checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 1064n) },
      confirmations: 1n,
      observed: { fetches: 0, sleeps: 0, persisted: 0 },
    });
    assert.equal(atEnd.ranges.length, 0);
    assert.equal(atEnd.runs[0]?.attempts, 0);
    assert.equal(atEnd.runs[0]?.stop, "end_block_reached");

    const headBehind = await runOnce({
      controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1", DISCOVERY_END_BLOCK: "1064" }),
      head: 50n,
      checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 100n) },
      confirmations: 1n,
      observed: { fetches: 0, sleeps: 0, persisted: 0 },
    });
    assert.equal(headBehind.ranges.length, 0);
    assert.equal(headBehind.runs[0]?.attempts, 0);
    assert.equal(headBehind.runs[0]?.stop, "at_confirmed_head");

    const prefetchBoundary = await runOnce({
      controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "2", DISCOVERY_END_BLOCK: "1064" }),
      head: 50_000n,
      checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 1000n) },
      confirmations: 1n,
      observed: { fetches: 0, sleeps: 0, persisted: 0 },
    });
    assert.equal(prefetchBoundary.ranges.length, 2);
    assert.equal(prefetchBoundary.ranges[0]?.from, 1001n);
    assert.equal(prefetchBoundary.ranges[0]?.to, 1064n);
    assert.equal(prefetchBoundary.ranges[1]?.from, 1057n);
    assert.equal(prefetchBoundary.ranges[1]?.to, 1064n);
    assert.ok((prefetchBoundary.ranges[1]?.to ?? 0n) >= (prefetchBoundary.ranges[1]?.from ?? 0n));
    assert.equal(prefetchBoundary.runs[0]?.stop, "end_block_reached");

    const below = clampIndexingRange({ from: 1001n, confirmedHead: 50_000n, endBlock: 1064n, span: 800n });
    assert.equal(below.action, "index");
    if (below.action === "index") {
      assert.equal(below.from, 1001n);
      assert.equal(below.to, 1064n);
      assert.ok(below.to >= below.from);
    }
    const atCap = clampIndexingRange({ from: 1064n, confirmedHead: 50_000n, endBlock: 1064n, span: 800n });
    assert.equal(atCap.action, "index");
    if (atCap.action === "index") assert.equal(atCap.to, 1064n);
    const beyond = clampIndexingRange({ from: 1065n, confirmedHead: 50_000n, endBlock: 1064n, span: 800n });
    assert.deepEqual(beyond, { action: "exhausted", latest: 1064n, reason: "end_block_reached" });
    assert.equal("to" in beyond, false);
    const headBelowStart = clampIndexingRange({ from: 101n, confirmedHead: 49n, endBlock: null, span: 800n });
    assert.deepEqual(headBelowStart, { action: "exhausted", latest: 49n, reason: "before_confirmed_head" });
    assert.deepEqual(
      beginIndexingWindow({ from: 101n, latest: 49n, endBlock: null, once: false, budget: null }),
      { action: "poll" },
    );
    const grown = new LiveAdaptiveRange(800n);
    grown.observe(1, 800n);
    assert.ok(grown.preferred > 800n);
    const grownRange = clampIndexingRange({
      from: 1000n,
      confirmedHead: 50_000n,
      endBlock: 1063n,
      span: grown.preferred,
    });
    assert.equal(grownRange.action, "index");
    if (grownRange.action === "index") {
      assert.equal(grownRange.to, 1063n);
      assert.ok(grownRange.to >= grownRange.from);
      assertForwardIndexingRange(grownRange.from, grownRange.to, 1063n);
    }
    assert.throws(
      () => assertForwardIndexingRange(20n, 10n, 1064n),
      (error: unknown) => error instanceof WriterConfigError,
    );
    assert.throws(
      () => assertForwardIndexingRange(1n, 1065n, 1064n),
      (error: unknown) => error instanceof WriterConfigError,
    );

    const controlsSource = readFileSync(new URL("../lib/discovery/writer-controls.ts", import.meta.url), "utf8");
    assert.match(controlsSource, /export function assertLiveProductionActivation\(\): void/);
    assert.doesNotMatch(controlsSource, /assertLiveProductionActivation\(controls/);
    assert.doesNotMatch(controlsSource, /process\.env\.LIVE_PRODUCTION_ACTIVATION_APPROVED/);

    const previousBatch = process.env.DISCOVERY_BATCH_SIZE;
    const previousStart = process.env.DISCOVERY_START_BLOCK;
    process.env.DISCOVERY_BATCH_SIZE = "200";
    delete process.env.DISCOVERY_START_BLOCK;
    const resume = {
      id: "4663:uniswap-v2",
      chainId: 4663,
      venueId: "uniswap-v2" as const,
      lastBlock: 122_046_236n,
      safeBlock: 122_046_228n,
      startBlock: 1n,
    };
    const proposed = await runOnce({
      controls: controls({
        DISCOVERY_VENUES: "uniswap-v2",
        DISCOVERY_MAX_WINDOWS: "1",
        DISCOVERY_RECOVERY: "1",
        DISCOVERY_END_BLOCK: "122046292",
      }),
      head: 130_000_000n,
      checkpoints: { "uniswap-v2": resume },
      confirmations: 8n,
    });
    assert.equal(proposed.ranges.length, 1);
    assert.equal(proposed.ranges[0]?.from, 122_046_229n);
    assert.equal(proposed.ranges[0]?.to, 122_046_292n);
    assert.equal(proposed.ranges[0]?.catchUp, false);
    assert.equal((proposed.ranges[0]?.to ?? 0n) - (proposed.ranges[0]?.from ?? 0n) + 1n, 64n);
    assert.equal(proposed.runs[0]?.attempts, 1);
    assert.equal(proposed.runs[0]?.stop, "end_block_reached");
    assert.equal(proposed.checkpoints.length, 1);
    assert.equal(proposed.checkpoints[0]?.lastBlock, 122_046_292n);
    assert.equal(proposed.checkpoints[0]?.safeBlock, 122_046_284n);
    assert.equal(isLiveCatchUp(122_046_292n - 122_046_229n), false);

    const mismatchObserved = { fetches: 0, sleeps: 0, persisted: 0 };
    await assert.rejects(
      () => runOnce({
        controls: controls({
          DISCOVERY_VENUES: "uniswap-v2",
          DISCOVERY_MAX_WINDOWS: "1",
          DISCOVERY_RECOVERY: "1",
          DISCOVERY_END_BLOCK: "122046292",
        }),
        head: 130_000_000n,
        checkpoints: { "uniswap-v2": resume },
        confirmations: 8n,
        realAssess: true,
        canonicalTip: { number: 122_046_200n, hash: HASH, parentHash: PARENT },
        observed: mismatchObserved,
      }),
      (error: unknown) => error instanceof CanonicalAdvanceRefused && error.reason === "checkpoint-hash-mismatch",
    );
    assert.equal(mismatchObserved.fetches, 0);
    assert.equal(mismatchObserved.persisted, 0);

    const linkedA = `0x${"aa".repeat(32)}`;
    const linkedB = `0x${"bb".repeat(32)}`;
    const linkedC = `0x${"cc".repeat(32)}`;
    const overlapHeaders = [
      { number: 122_046_235n, hash: linkedA, parentHash: PARENT },
      { number: 122_046_236n, hash: linkedB, parentHash: linkedA },
      { number: 122_046_237n, hash: linkedC, parentHash: linkedB },
    ];
    assert.equal(
      overlappingExtension({ number: 122_046_236n, hash: linkedB, parentHash: linkedA }, overlapHeaders),
      "extend",
    );
    assert.equal(
      overlappingExtension({ number: 122_046_236n, hash: HASH, parentHash: linkedA }, overlapHeaders),
      "parent_mismatch",
    );

    const pair = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as `0x${string}`;
    const token = (n: number) => `0x${(n + 100).toString(16).padStart(40, "0")}` as `0x${string}`;
    function createdLog(pool: `0x${string}`) {
      const word = (address: string) => address.slice(2).toLowerCase().padStart(64, "0");
      return {
        address: ROBINHOOD_V2_VENUE.factory,
        topics: [V2_PAIR_CREATED_TOPIC, `0x${word(token(1))}`, `0x${word(token(2))}`] as [Hex, Hex, Hex],
        data: `0x${word(pool)}${"0".repeat(64)}` as Hex,
        blockNumber: 122_046_229n,
        blockHash: HASH,
        logIndex: 1,
        transactionHash: `0x${pool.slice(2).padStart(64, "0")}` as Hex,
      };
    }
    type LoggedQuery = { address?: string | string[]; names: string[]; from: bigint; to: bigint };
    type SwapHandler = (params: {
      address?: string | string[];
      events: Array<{ name?: string }>;
      fromBlock: bigint;
      toBlock: bigint;
    }) => Promise<unknown>;
    function recordingClient(pairs: `0x${string}`[], created: `0x${string}`[] = [], onSwap?: SwapHandler) {
      const queries: LoggedQuery[] = [];
      const client = {
        getLogs: async (params: { address?: string | string[]; events: Array<{ name?: string }>; fromBlock: bigint; toBlock: bigint }) => {
          queries.push({
            address: params.address,
            names: params.events.map((event) => event.name ?? ""),
            from: params.fromBlock,
            to: params.toBlock,
          });
          if (params.events.some((event) => event.name === "PairCreated")) {
            if (params.fromBlock <= 122_046_229n && params.toBlock >= 122_046_229n) return created.map((pool) => createdLog(pool));
            return [];
          }
          if (onSwap && params.events.some((event) => event.name === "Swap")) return onSwap(params);
          return [];
        },
        getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
          number: blockNumber,
          timestamp: 1_700_000_000n,
          hash: HASH,
          parentHash: PARENT,
        }),
        getBlockReceipts: async () => [],
      } as unknown as PublicClient;
      const catalog = new LiveCatalogStore(4663, "uniswap-v2", {
        markets: async () => [],
        assets: async () => [],
        quoteReference: async () => [],
        checkpoint: async () => undefined,
        async *v2PairAddresses() {
          for (const address of pairs) yield address;
        },
      });
      return { client, catalog, queries };
    }
    const scanFrom = 122_046_229n;
    const scanTo = 122_046_292n;
    const providerCap = discoveryGetLogsBlockLimit();
    function scanPageCount(from: bigint, to: bigint): number {
      const span = to - from + 1n;
      if (providerCap == null || span <= providerCap) return 1;
      return Number((span + providerCap - 1n) / providerCap);
    }
    function reconciledGetLogs(from: bigint, to: bigint): number {
      if (providerCap == null) return 3;
      let calls = 0;
      for (let start = from; start <= to; start += providerCap) {
        const end = start + providerCap - 1n > to ? to : start + providerCap - 1n;
        calls += end > start ? 3 : 1;
      }
      return calls;
    }
    function assertRangeCovered(queries: LoggedQuery[], name: string) {
      const matched = queries.filter((query) => query.names.includes(name));
      assert.ok(matched.length > 0);
      assert.equal(matched[0]?.from, scanFrom);
      assert.equal(matched.at(-1)?.to, scanTo);
      if (providerCap != null) {
        assert.ok(matched.every((query) => query.to - query.from + 1n <= providerCap));
      }
    }
    function assertAddressFiltered(queries: LoggedQuery[]) {
      const swaps = queries.filter((query) => query.names.includes("Swap"));
      for (const query of swaps) {
        assert.ok(Array.isArray(query.address) && query.address.length > 0 && query.address.length <= V2_PAIR_LOG_CHUNK);
        assert.ok(query.names.includes("Sync"));
      }
      assert.equal(queries.some((query) => query.names.includes("Swap") && query.address == null), false);
    }

    const none = recordingClient([]);
    await fetchV2RangeLogs(none.client, none.catalog, scanFrom, scanTo, false);
    assert.equal(none.queries.length, reconciledGetLogs(scanFrom, scanTo));
    assert.ok(none.queries.every((query) => query.names.length === 1 && query.names[0] === "PairCreated"));
    assert.equal(String(none.queries[0]?.address).toLowerCase(), ROBINHOOD_V2_VENUE.factory.toLowerCase());
    assert.deepEqual(none.queries[0]?.names, ["PairCreated"]);
    assertRangeCovered(none.queries, "PairCreated");
    if (providerCap == null) {
      assert.equal(none.queries[0]?.from, scanFrom);
      assert.equal(none.queries[0]?.to, scanTo);
    } else {
      assert.equal(scanPageCount(scanFrom, scanTo), 7);
      assert.ok(none.queries.every((query) => query.to !== scanTo || query.from !== scanFrom));
    }

    const known = pair(1);
    const fresh = pair(2);
    const duplicate = known.toLowerCase() as `0x${string}`;
    const mixed = recordingClient([known, duplicate], [fresh, known]);
    await fetchV2RangeLogs(mixed.client, mixed.catalog, 122_046_229n, 122_046_292n, false);
    assertAddressFiltered(mixed.queries);
    const swapAddresses = (mixed.queries.find((query) => query.names.includes("Swap"))?.address as string[]).map((item) => item.toLowerCase());
    assert.deepEqual(swapAddresses, dedupeV2PairAddresses([known, fresh]).map((item) => item.toLowerCase()));
    assert.equal(new Set(swapAddresses).size, swapAddresses.length);
    assertRangeCovered(mixed.queries, "Swap");

    const many = Array.from({ length: V2_PAIR_LOG_CHUNK + 1 }, (_, index) => pair(index + 1));
    const chunked = recordingClient(many);
    await fetchV2RangeLogs(chunked.client, chunked.catalog, 122_046_229n, 122_046_292n, false);
    if (providerCap == null) {
      const chunks = chunked.queries.filter((query) => query.names.includes("Swap") && query.from === 122_046_229n && query.to === 122_046_292n);
      assert.equal(chunks.length, 2);
      assert.equal((chunks[0]?.address as string[]).length, V2_PAIR_LOG_CHUNK);
      assert.equal((chunks[1]?.address as string[]).length, 1);
      assertAddressFiltered(chunked.queries);
    } else {
      const swaps = chunked.queries.filter((query) => query.names.includes("Swap"));
      assert.ok(swaps.length >= reconciledGetLogs(scanFrom, scanTo));
      assert.ok(swaps.every((query) => query.address == null));
      assert.ok(swaps.every((query) => query.names.includes("Sync")));
      assertRangeCovered(chunked.queries, "Swap");
    }

    const catchingUp = recordingClient(many);
    await fetchV2RangeLogs(catchingUp.client, catchingUp.catalog, 122_046_229n, 122_046_292n, true);
    assert.equal(catchingUp.queries.length, reconciledGetLogs(scanFrom, scanTo));
    assert.ok(catchingUp.queries.every((query) => query.names.length === 1 && query.names[0] === "PairCreated"));
    assert.deepEqual(catchingUp.queries[0]?.names, ["PairCreated"]);
    assertRangeCovered(catchingUp.queries, "PairCreated");

    let failedChunk = 0;
    const failed = recordingClient(many, [], async (params) => {
      const addresses = Array.isArray(params.address) ? params.address : [];
      if (providerCap != null || addresses.length === 1) {
        failedChunk += 1;
        throw new Error("query returned more than 10000 results");
      }
      return [];
    });
    await assert.rejects(
      () => fetchV2RangeLogs(failed.client, failed.catalog, 122_046_229n, 122_046_292n, false),
      /more than 10000 results/,
    );
    assert.ok(failedChunk >= 1);

    const oversized = recordingClient([pair(1)], [], async () => (
      Array.from({ length: 5_001 }, () => ({ address: pair(1), data: "0x", topics: [] }))
    ));
    await assert.rejects(
      () => fetchV2RangeLogs(oversized.client, oversized.catalog, 122_046_229n, 122_046_292n, false),
      (error: unknown) => error instanceof CacheCapacityError,
    );

    const savedSplitUrl = process.env.DISCOVERY_RPC_URL;
    const savedSplitMax = process.env.DISCOVERY_GETLOGS_MAX_BLOCKS;
    delete process.env.DISCOVERY_RPC_URL;
    delete process.env.DISCOVERY_GETLOGS_MAX_BLOCKS;
    try {
      const halves: Array<{ from: bigint; to: bigint }> = [];
      const splitting = {
        getLogs: async (params: { fromBlock: bigint; toBlock: bigint }) => {
          halves.push({ from: params.fromBlock, to: params.toBlock });
          if (params.toBlock - params.fromBlock >= 50n) throw new Error("timeout");
          return [{ blockNumber: params.fromBlock, blockHash: HASH, logIndex: 0, transactionHash: HASH }];
        },
      } as unknown as PublicClient;
      const splitLogs = await getLogsSafe(splitting, {
        address: [pair(1)],
        events: [],
        fromBlock: 122_046_229n,
        toBlock: 122_046_292n,
        retry: { retries: 0, sleep: async () => undefined },
      });
      assert.deepEqual(splitLogs.map((log) => log.blockNumber), [122_046_229n, 122_046_261n]);
      assert.deepEqual(halves.map((part) => [part.from, part.to]), [
        [122_046_229n, 122_046_292n],
        [122_046_229n, 122_046_260n],
        [122_046_261n, 122_046_292n],
      ]);
      const partial = {
        getLogs: async (params: { fromBlock: bigint; toBlock: bigint }) => {
          if (params.fromBlock === 122_046_229n && params.toBlock !== 122_046_292n) {
            return [{ blockNumber: params.fromBlock, blockHash: HASH, logIndex: 0, transactionHash: HASH }];
          }
          throw new Error("timeout");
        },
      } as unknown as PublicClient;
      await assert.rejects(
        () => getLogsSafe(partial, {
          address: [pair(1)],
          events: [],
          fromBlock: 122_046_229n,
          toBlock: 122_046_292n,
          retry: { retries: 0, sleep: async () => undefined },
        }),
        /timeout/,
      );
    } finally {
      if (savedSplitUrl == null) delete process.env.DISCOVERY_RPC_URL;
      else process.env.DISCOVERY_RPC_URL = savedSplitUrl;
      if (savedSplitMax == null) delete process.env.DISCOVERY_GETLOGS_MAX_BLOCKS;
      else process.env.DISCOVERY_GETLOGS_MAX_BLOCKS = savedSplitMax;
    }
    if (providerCap != null) {
      const cappedPages: Array<{ from: bigint; to: bigint }> = [];
      const capped = {
        getLogs: async (params: { fromBlock: bigint; toBlock: bigint }) => {
          cappedPages.push({ from: params.fromBlock, to: params.toBlock });
          return [];
        },
        getBlockReceipts: async () => [],
      } as unknown as PublicClient;
      await getLogsSafe(capped, {
        address: [pair(1)],
        events: [],
        fromBlock: 122_046_229n,
        toBlock: 122_046_292n,
        retry: { retries: 0, sleep: async () => undefined },
      });
      assert.equal(cappedPages[0]?.from, 122_046_229n);
      assert.ok(cappedPages.every((page) => page.to - page.from + 1n <= providerCap));
      assert.equal(cappedPages.at(-1)?.to, 122_046_292n);
    }

    let persistedAfterFailure = 0;
    await assert.rejects(
      () => runLiveIndexer(
        {
          getChainId: async () => 4663,
          getBlockNumber: async () => 130_000_000n,
          getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
            number: blockNumber,
            hash: HASH,
            parentHash: PARENT,
            timestamp: 1_700_000_000n,
          }),
          getLogs: async (params: { events?: Array<{ name?: string }> }) => {
            if (params.events?.some((event) => event.name === "Swap")) {
              throw new Error("query returned more than 10000 results");
            }
            return [];
          },
        } as unknown as PublicClient,
        async () => undefined,
        controls({
          DISCOVERY_VENUES: "uniswap-v2",
          DISCOVERY_MAX_WINDOWS: "1",
          DISCOVERY_RECOVERY: "1",
          DISCOVERY_END_BLOCK: "122046292",
        }),
        {
          startStores: (chainId) => startLiveStores(chainId, {
            markets: async () => [],
            assets: async () => [],
            quoteReference: async () => [],
            checkpoint: async () => resume,
            async *v2PairAddresses() { yield pair(9); },
          }),
          assess: async () => ({ rewound: false, ancestor: null, record: [{ number: 122_046_292n, hash: HASH, parentHash: PARENT, timestamp: null }] }),
          confirmations: 8n,
          endBlock: 122_046_292n,
          sleep: async () => { throw new Error("bounded writer polled"); },
          persist: async () => { persistedAfterFailure += 1; },
        },
      ),
      /more than 10000 results/,
    );
    assert.equal(persistedAfterFailure, 0);

    const lower = `0x${"ab".repeat(20)}` as `0x${string}`;
    const upper = `0x${"AB".repeat(20)}` as `0x${string}`;
    assert.equal(dedupeV2PairAddresses([lower, upper, `  ${lower}  `]).length, 1);
    assert.throws(() => dedupeV2PairAddresses([lower, "0x1234"]), V2PairAddressInvalid);
    assert.throws(() => dedupeV2PairAddresses([""]), V2PairAddressInvalid);
    assert.throws(() => dedupeV2PairAddresses(["not-an-address"]), V2PairAddressInvalid);

    let malformedSwaps = 0;
    let malformedPersisted = 0;
    const malformedCatalog = recordingClient([], [], async () => {
      malformedSwaps += 1;
      return [];
    });
    malformedCatalog.catalog.reader.v2PairAddresses = async function* () { yield "0x1234"; };
    await assert.rejects(
      () => fetchV2RangeLogs(malformedCatalog.client, malformedCatalog.catalog, 122_046_229n, 122_046_292n, false),
      (error: unknown) => error instanceof V2PairAddressInvalid,
    );
    assert.equal(malformedSwaps, 0);
    await assert.rejects(
      () => runLiveIndexer(
        {
          getChainId: async () => 4663,
          getBlockNumber: async () => 130_000_000n,
          getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
            number: blockNumber, hash: HASH, parentHash: PARENT, timestamp: 1_700_000_000n,
          }),
          getLogs: async () => [],
        } as unknown as PublicClient,
        async () => undefined,
        controls({
          DISCOVERY_VENUES: "uniswap-v2",
          DISCOVERY_MAX_WINDOWS: "1",
          DISCOVERY_RECOVERY: "1",
          DISCOVERY_END_BLOCK: "122046292",
        }),
        {
          startStores: (chainId) => startLiveStores(chainId, {
            markets: async () => [],
            assets: async () => [],
            quoteReference: async () => [],
            checkpoint: async () => resume,
            async *v2PairAddresses() { yield "0x1234"; },
          }),
          assess: async () => ({ rewound: false, ancestor: null, record: [{ number: 122_046_292n, hash: HASH, parentHash: PARENT, timestamp: null }] }),
          confirmations: 8n,
          endBlock: 122_046_292n,
          sleep: async () => { throw new Error("bounded writer polled"); },
          persist: async () => { malformedPersisted += 1; },
        },
      ),
      (error: unknown) => error instanceof V2PairAddressInvalid,
    );
    assert.equal(malformedPersisted, 0);

    const capacityAnchor = 122_046_229n;
    const capacityLogs = (address: string, count: number, from: bigint, to: bigint) => {
      if (from > capacityAnchor || to < capacityAnchor) return [];
      return Array.from({ length: count }, (_, index) => ({
        address,
        data: "0x",
        topics: [],
        blockNumber: capacityAnchor,
        blockHash: HASH,
        logIndex: index,
        transactionHash: `0x${(index + 1).toString(16).padStart(64, "0")}`,
      }));
    };
    let capacityPersisted = 0;
    const overTotal = recordingClient(many, [], async (params) => {
      const addresses = Array.isArray(params.address) ? params.address : [];
      if (providerCap == null && addresses.length === V2_PAIR_LOG_CHUNK && params.toBlock - params.fromBlock >= 50n) {
        throw new Error("query returned more than 10000 results");
      }
      const count = providerCap == null ? 3_000 : 5_001;
      return capacityLogs(addresses[0] ?? pair(1), count, params.fromBlock, params.toBlock);
    });
    await assert.rejects(
      () => fetchV2RangeLogs(overTotal.client, overTotal.catalog, 122_046_229n, 122_046_292n, false),
      (error: unknown) => error instanceof CacheCapacityError,
    );
    await assert.rejects(
      () => runLiveIndexer(
        {
          getChainId: async () => 4663,
          getBlockNumber: async () => 130_000_000n,
          getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
            number: blockNumber, hash: HASH, parentHash: PARENT, timestamp: 1_700_000_000n,
          }),
          getLogs: async (params: { address?: string | string[]; events?: Array<{ name?: string }>; fromBlock?: bigint; toBlock?: bigint }) => {
            if (!params.events?.some((event) => event.name === "Swap")) return [];
            const width = params.address == null ? 0 : Array.isArray(params.address) ? params.address.length : 1;
            const from = params.fromBlock ?? 0n;
            const to = params.toBlock ?? from;
            if (providerCap == null && width === V2_PAIR_LOG_CHUNK && to - from >= 50n) throw new Error("query returned more than 10000 results");
            return capacityLogs(pair(1), providerCap == null ? 3_000 : 5_001, from, to);
          },
        } as unknown as PublicClient,
        async () => undefined,
        controls({
          DISCOVERY_VENUES: "uniswap-v2",
          DISCOVERY_MAX_WINDOWS: "1",
          DISCOVERY_RECOVERY: "1",
          DISCOVERY_END_BLOCK: "122046292",
        }),
        {
          startStores: (chainId) => startLiveStores(chainId, {
            markets: async () => [],
            assets: async () => [],
            quoteReference: async () => [],
            checkpoint: async () => resume,
            async *v2PairAddresses() {
              for (const address of many) yield address;
            },
          }),
          assess: async () => ({ rewound: false, ancestor: null, record: [{ number: 122_046_292n, hash: HASH, parentHash: PARENT, timestamp: null }] }),
          confirmations: 8n,
          endBlock: 122_046_292n,
          sleep: async () => { throw new Error("bounded writer polled"); },
          persist: async () => { capacityPersisted += 1; },
        },
      ),
      (error: unknown) => error instanceof CacheCapacityError,
    );
    assert.equal(capacityPersisted, 0);

    const pageSize = LIVE_CACHE_LIMITS.query;
    const pageCount = pageSize * 2 + 1;
    const stored = [
      ...Array.from({ length: pageCount }, (_, index) => ({
        id: `v2-${String(index + 1).padStart(4, "0")}`,
        chainId: 4663,
        venueId: "uniswap-v2",
        poolAddress: pair(index + 1),
      })),
      { id: "v2-empty", chainId: 4663, venueId: "uniswap-v2", poolAddress: "" },
      { id: "v2-null", chainId: 4663, venueId: "uniswap-v2", poolAddress: null as string | null },
      { id: "v4-0001", chainId: 4663, venueId: "uniswap-v4", poolAddress: pair(900) },
      { id: "other-chain", chainId: 1, venueId: "uniswap-v2", poolAddress: pair(901) },
    ];
    const pageCalls: Array<Record<string, unknown>> = [];
    const fakeDb = {
      discoveredMarket: {
        findMany: async (args: {
          where: { chainId?: number; venueId?: string; poolAddress?: { not: null } };
          select?: { id?: boolean; poolAddress?: boolean };
          orderBy?: { id?: "asc" | "desc" };
          take?: number;
          cursor?: { id: string };
          skip?: number;
        }) => {
          pageCalls.push(args as unknown as Record<string, unknown>);
          assert.equal(args.take, pageSize);
          assert.deepEqual(args.orderBy, { id: "asc" });
          assert.deepEqual(args.where, { chainId: 4663, venueId: "uniswap-v2", poolAddress: { not: null } });
          assert.deepEqual(args.select, { id: true, poolAddress: true });
          let matched = stored.filter((row) => row.chainId === args.where.chainId
            && row.venueId === args.where.venueId
            && (args.where.poolAddress?.not === null ? row.poolAddress != null : true));
          matched = [...matched].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
          if (args.cursor) {
            const at = matched.findIndex((row) => row.id === args.cursor?.id);
            assert.ok(at >= 0);
            assert.equal(args.skip, 1);
            matched = matched.slice(at + args.skip!);
          } else {
            assert.equal(args.skip, undefined);
          }
          return matched.slice(0, args.take).map((row) => ({ id: row.id, poolAddress: row.poolAddress }));
        },
      },
    };
    setDiscoveryDatabaseForTests(fakeDb as never);
    try {
      const found: string[] = [];
      for await (const address of liveCatalogReader(4663).v2PairAddresses()) found.push(address);
      const expected = [...stored]
        .filter((row) => row.chainId === 4663 && row.venueId === "uniswap-v2" && row.poolAddress != null)
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .map((row) => row.poolAddress);
      assert.deepEqual(found, expected);
      assert.equal(new Set(found).size, found.length);
      assert.equal(pageCalls.length, 3);
      assert.equal((pageCalls[0] as { cursor?: unknown }).cursor, undefined);
      assert.equal((pageCalls[1] as { cursor: { id: string } }).cursor.id, found.length > pageSize ? stored.filter((row) => row.chainId === 4663 && row.venueId === "uniswap-v2" && row.poolAddress != null).sort((a, b) => (a.id < b.id ? -1 : 1))[pageSize - 1]!.id : "");
      assert.equal(pageCalls.some((call) => (call as { take?: number }).take == null || (call as { take?: number }).take! > pageSize), false);
      assert.throws(() => dedupeV2PairAddresses(found), V2PairAddressInvalid);
    } finally {
      setDiscoveryDatabaseForTests(null);
    }

    if (previousBatch === undefined) delete process.env.DISCOVERY_BATCH_SIZE;
    else process.env.DISCOVERY_BATCH_SIZE = previousBatch;
    if (previousStart === undefined) delete process.env.DISCOVERY_START_BLOCK;
    else process.env.DISCOVERY_START_BLOCK = previousStart;

    if (previousOnce === undefined) delete process.env.DISCOVERY_ONCE;
    else process.env.DISCOVERY_ONCE = previousOnce;
    if (previousConfirmations === undefined) delete process.env.DISCOVERY_CONFIRMATIONS;
    else process.env.DISCOVERY_CONFIRMATIONS = previousConfirmations;

    const previousRetention = process.env.DISCOVERY_RETENTION_ENABLED;
    process.env.DISCOVERY_RETENTION_ENABLED = "0";
    try {
      const policy = discoveryStoragePolicy();
      assert.equal(policy.enabled, false);
      let cleanup = 0;
      let capacity = 0;
      assert.equal(await pruneDiscovery({
        $transaction: async () => {
          cleanup += 1;
          return 0;
        },
      } as never, new Date(), policy), 0);
      assert.equal(cleanup, 0);
      const guard = new DiscoveryStorageGuard({
        $transaction: async () => {
          cleanup += 1;
          return 0;
        },
        $queryRaw: async () => {
          capacity += 1;
          return [{ bytes: 1024n }];
        },
      } as never, { ...policy, enabled: false, softBytes: 10_000_000, criticalBytes: 20_000_000 });
      assert.equal(await guard.tick(new Date()), "normal");
      assert.equal(cleanup, 0);
      assert.equal(capacity, 1);
      const now = new Date("2026-12-16T12:00:00Z");
      const kept = selectRawSwapsForPersist([
        { timestamp: new Date(now.getTime() - 30 * 60_000) },
        { timestamp: new Date(now.getTime() - 3 * 3_600_000) },
      ], now, policy);
      assert.equal(kept.length, 1);
      assert.equal(isLiveCatchUp(CATCH_UP_BEHIND_BLOCKS), false);
      assert.equal(isLiveCatchUp(CATCH_UP_BEHIND_BLOCKS + 1n), true);
    } finally {
      if (previousRetention === undefined) delete process.env.DISCOVERY_RETENTION_ENABLED;
      else process.env.DISCOVERY_RETENTION_ENABLED = previousRetention;
    }

    const reorg = await runOnce({
      controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1" }),
      head: 1_000n,
      checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 10n) },
      reorg: true,
    });
    assert.equal(reorg.runs[0]?.attempts, 1);
    assert.equal(reorg.runs[0]?.completed, 0);
    assert.equal(reorg.persisted, 0);
    assert.equal(reorg.runs[0]?.stop, "max_windows_reached");
    assert.equal(reorg.sleeps, 0);

    await assert.rejects(
      () => runOnce({
        controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1" }),
        head: 1_000n,
        checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 10n) },
        fail: "lock",
      }),
      (error: unknown) => error instanceof WriterLockLost,
    );
    await assert.rejects(
      () => runOnce({
        controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1" }),
        head: 1_000n,
        checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 10n) },
        fail: "fence",
      }),
      (error: unknown) => error instanceof WriterFenceStale,
    );
    await assert.rejects(
      () => runOnce({
        controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1" }),
        head: 1_000n,
        checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 10n) },
        fail: "canonical",
      }),
      (error: unknown) => error instanceof CanonicalAdvanceRefused,
    );
  } finally {
    restore();
    canonicalJournal.reset();
  }

  console.log("PASS live writer controls stay bounded and fail closed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
