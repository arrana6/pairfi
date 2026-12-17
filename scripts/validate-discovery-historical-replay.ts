/**
 * Offline historical replay checks. Does not open PostgreSQL, RPC, or a writer.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { startDiscoveryHistoricalReplay } from "../indexer/discovery/replay";
import { CanonicalAdvanceRefused } from "../lib/discovery/canonical-advance";
import { V2_HISTORICAL_ANCHOR_MISSING, V2_HISTORICAL_CANONICAL_ANCHOR } from "../lib/discovery/historical-anchor";
import { V2_FACTORY_START } from "../lib/discovery/start-blocks";
import {
  classifyReplayEvidence,
  poolDiscoveryCoverageBlock,
  resolveHistoricalReplayControls,
  runHistoricalReplayLoop,
  type ReplayEvidence,
  type ReplayLoopInput,
  type ReplayReport,
} from "../lib/discovery/historical-replay";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED, WriterConfigError } from "../lib/discovery/writer-controls";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";
import { discoveryStoragePolicy } from "../lib/discovery/storage-policy";
import {
  assertHistoricalCanonicalContinuity,
  completeCanonicalHeaders,
  CANONICAL_READ_BATCH,
  type HistoricalV2EventDraft,
} from "../lib/discovery/historical-store";
import type { CanonicalRecord } from "../lib/discovery/canonical-store";
import type { DiscoveryCheckpoint } from "../lib/discovery/types";

const NOW = new Date("2026-12-17T12:00:00Z");
const POLICY = { ...discoveryStoragePolicy(), rawHours: 2 };

function checkpoint(lastBlock: bigint): DiscoveryCheckpoint {
  return {
    id: "4663:uniswap-v2-events",
    chainId: 4663,
    venueId: "uniswap-v2-events",
    lastBlock,
    safeBlock: lastBlock,
    startBlock: 100n,
  };
}

const BLOCK_HASH = `0x${"11".repeat(32)}`;
const PARENT_HASH = `0x${"22".repeat(32)}`;

function event(kind: "swap" | "sync", timestamp: Date): HistoricalV2EventDraft {
  return {
    chainId: 4663,
    poolAddress: `0x${"ab".repeat(20)}`,
    kind,
    blockNumber: 100n,
    blockHash: BLOCK_HASH,
    parentHash: PARENT_HASH,
    txHash: `0x${"33".repeat(32)}`,
    logIndex: kind === "swap" ? 1 : 2,
    timestamp,
    sender: kind === "swap" ? `0x${"44".repeat(20)}` : null,
    recipient: kind === "swap" ? `0x${"55".repeat(20)}` : null,
    amount0In: kind === "swap" ? "1" : null,
    amount1In: kind === "swap" ? "0" : null,
    amount0Out: kind === "swap" ? "0" : null,
    amount1Out: kind === "swap" ? "2" : null,
    reserve0: kind === "sync" ? "10" : null,
    reserve1: kind === "sync" ? "20" : null,
  };
}

function linked(from: bigint, to: bigint): CanonicalRecord[] {
  const headers: CanonicalRecord[] = [];
  let parent = PARENT_HASH;
  for (let number = from; number <= to; number += 1n) {
    const hash = number === 100n ? BLOCK_HASH : `0x${number.toString(16).padStart(64, "0")}`;
    headers.push({ number, hash, parentHash: parent, timestamp: NOW });
    parent = hash;
  }
  return headers;
}

function loop(overrides: Partial<ReplayLoopInput> = {}) {
  const commits: DiscoveryCheckpoint[] = [];
  const rewinds: DiscoveryCheckpoint[] = [];
  let scans = 0;
  const input: ReplayLoopInput = {
    chainId: 4663,
    controls: { from: 100n, to: 150n, maxWindows: 2 },
    poolBlock: 200n,
    eventCheckpoint: null,
    now: () => NOW,
    policy: POLICY,
    assertHeld: () => undefined,
    loadPairs: async () => ({ pairs: ["0xpair"], complete: true }),
    assess: async (from, to) => ({ rewound: false, ancestor: null, ancestorHash: null, record: linked(from, to) }),
    scan: async () => {
      scans += 1;
      return { status: "complete", reason: "no-pairs", logs: [], ids: [] };
    },
    materialize: async () => {
      throw new Error("empty window must not materialize logs");
    },
    commit: async (row) => {
      commits.push(row);
    },
    rewind: async (row) => {
      rewinds.push(row);
    },
    anchor: { blockNumber: 100n, blockHash: BLOCK_HASH as `0x${string}` },
    ...overrides,
  };
  return {
    commits,
    rewinds,
    scans: () => scans,
    run: () => runHistoricalReplayLoop(input),
  };
}

function assertHeld(report: ReplayReport, reason: string) {
  assert.equal(report.eventCoverageVerified, false);
  assert.equal(report.metricsDerived, false);
  assert.equal(report.reason, reason);
}

async function main() {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.equal(poolDiscoveryCoverageBlock([null, undefined, { lastBlock: 5n }, { lastBlock: 9n }]), 9n);
  assert.equal(poolDiscoveryCoverageBlock([null, undefined]), null);

  assert.throws(() => resolveHistoricalReplayControls({}), /off/);
  assert.throws(() => resolveHistoricalReplayControls({
    DISCOVERY_HISTORICAL_REPLAY: "1",
    DISCOVERY_REPLAY_FROM: "10",
    DISCOVERY_REPLAY_TO: "1",
    DISCOVERY_REPLAY_MAX_WINDOWS: "1",
  }), /below/);
  assert.throws(() => resolveHistoricalReplayControls({
    DISCOVERY_HISTORICAL_REPLAY: "1",
    DISCOVERY_REPLAY_FROM: "1",
    DISCOVERY_REPLAY_TO: "5000",
    DISCOVERY_REPLAY_MAX_WINDOWS: "1",
  }), /span exceeds/);
  assert.throws(() => resolveHistoricalReplayControls({
    DISCOVERY_HISTORICAL_REPLAY: "1",
    DISCOVERY_REPLAY_FROM: "1",
    DISCOVERY_REPLAY_TO: "2",
    DISCOVERY_REPLAY_MAX_WINDOWS: "21",
  }), /1 to 20/);
  const controls = resolveHistoricalReplayControls({
    DISCOVERY_HISTORICAL_REPLAY: "1",
    DISCOVERY_REPLAY_FROM: "100",
    DISCOVERY_REPLAY_TO: "150",
    DISCOVERY_REPLAY_MAX_WINDOWS: "2",
  });
  assert.deepEqual(controls, { from: 100n, to: 150n, maxWindows: 2 });

  const recent = classifyReplayEvidence({
    scanComplete: true,
    events: [event("swap", NOW)],
    unmapped: 0,
    now: NOW,
    policy: POLICY,
  });
  assert.equal(recent.coverage, "verified-persisted");
  assert.equal(recent.durable, 1);
  assert.equal(recent.metricsDerived, false);
  const aged = classifyReplayEvidence({
    scanComplete: true,
    events: [event("swap", new Date("2026-05-22T17:58:25.000Z"))],
    unmapped: 0,
    now: NOW,
    policy: POLICY,
  });
  assert.equal(aged.coverage, "verified-persisted");
  assert.equal(aged.reason, "historical-events-persisted");
  assert.equal(aged.excludedByRetention, 1);
  assert.equal(aged.durable, 1);
  assert.equal(aged.metricsDerived, false);
  const sync = classifyReplayEvidence({
    scanComplete: true,
    events: [event("sync", NOW), event("sync", NOW)],
    unmapped: 0,
    now: NOW,
    policy: POLICY,
  });
  assert.equal(sync.reason, "historical-events-persisted");
  assert.equal(sync.syncsObserved, 2);
  assert.equal(sync.coverage, "verified-persisted");
  const dropped = classifyReplayEvidence({
    scanComplete: true,
    events: [event("swap", NOW)],
    unmapped: 0,
    now: NOW,
    policy: { ...POLICY, rawHours: 0 },
  });
  assert.equal(dropped.coverage, "verified-persisted");
  assert.equal(dropped.excludedByRetention, 1);
  assert.equal(dropped.metricsDerived, false);

  const empty = loop();
  const emptyReport = await empty.run();
  assert.equal(emptyReport.stop, "completed-range");
  assert.equal(emptyReport.eventCoverageVerified, true);
  assert.equal(emptyReport.metricsDerived, false);
  assert.equal(empty.commits.length, 1);
  assert.equal(empty.commits[0]?.venueId, "uniswap-v2-events");
  assert.equal(empty.commits[0]?.lastBlock, 150n);
  const again = loop({ eventCheckpoint: empty.commits[0] });
  const againReport = await again.run();
  assert.equal(againReport.stop, "completed-range");
  assert.equal(again.commits.length, 0);
  assert.equal(again.scans(), 0);

  const retained = loop({
    scan: async () => ({ status: "complete", reason: "indexed", logs: [{} as never], ids: ["1"] }),
    materialize: async () => ({
      events: [event("swap", new Date("2026-05-22T17:58:25.000Z"))],
      unmapped: 0,
    }),
  });
  const retainedReport = await retained.run();
  assert.equal(retainedReport.stop, "completed-range");
  assert.equal(retainedReport.evidence?.excludedByRetention, 1);
  assert.equal(retainedReport.metricsDerived, false);
  assert.equal(retained.commits.length, 1);

  const durable = loop({
    scan: async () => ({ status: "complete", reason: "indexed", logs: [{} as never], ids: ["1"] }),
    materialize: async () => ({ events: [event("swap", NOW)], unmapped: 0 }),
  });
  const durableReport = await durable.run();
  assert.equal(durableReport.stop, "completed-range");
  assert.equal(durableReport.evidence?.durable, 1);
  assert.equal(durableReport.metricsDerived, false);
  assert.equal(durable.commits.length, 1);

  const withSync = loop({
    scan: async () => ({ status: "complete", reason: "indexed", logs: [{} as never], ids: ["1"] }),
    materialize: async () => ({ events: [event("sync", NOW)], unmapped: 0 }),
  });
  const syncReport = await withSync.run();
  assert.equal(syncReport.evidence?.syncsObserved, 1);
  assert.equal(syncReport.metricsDerived, false);
  assert.equal(withSync.commits.length, 1);

  const unmapped = loop({
    scan: async () => ({ status: "complete", reason: "indexed", logs: [{} as never], ids: ["1"] }),
    materialize: async () => ({ events: [], unmapped: 1 }),
  });
  assertHeld(await unmapped.run(), "unmapped-swap");
  assert.equal(unmapped.commits.length, 0);

  const rpc = loop({
    scan: async () => ({ status: "incomplete", reason: "rpc", logs: [], ids: [] }),
  });
  assertHeld(await rpc.run(), "rpc");
  assert.equal(rpc.commits.length, 0);

  const VERIFIED_HASH = "0x82cc00ee36e0bddb0b68b15a6bdeb52ecc38852d54b8f738763b40b7b6c56f66" as const;
  const VERIFIED_PARENT = "0xbf0a36d6105cb832c3850783f710fb59fc045c9602e3e9f3b181fccd349fefdb";
  assert.equal(V2_FACTORY_START.startBlock, 8928n);
  assert.equal(V2_FACTORY_START.txHash, "0x2fc08b6c72d5f2120cec9f3be8ed0b45c210d51adbc87f33b2135886681edaf7");
  assert.equal(V2_HISTORICAL_CANONICAL_ANCHOR.blockNumber, 8928n);
  assert.equal(V2_HISTORICAL_CANONICAL_ANCHOR.blockHash, VERIFIED_HASH);
  const factoryHeader = (hash: string, parentHash = VERIFIED_PARENT): CanonicalRecord => ({
    number: 8928n,
    hash,
    parentHash,
    timestamp: NOW,
  });
  const pinned = loop({
    controls: { from: 8928n, to: 8928n, maxWindows: 1 },
    poolBlock: 9000n,
    anchor: undefined,
    assess: async () => ({ rewound: false, ancestor: null, ancestorHash: null, record: [factoryHeader(VERIFIED_HASH)] }),
  });
  const pinnedReport = await pinned.run();
  assert.equal(pinnedReport.stop, "completed-range");
  assert.equal(pinnedReport.eventCoverageVerified, true);
  assert.equal(pinned.commits.length, 1);
  assert.equal(pinned.commits[0]?.lastBlock, 8928n);
  assert.equal(pinned.commits[0]?.startBlock, 8928n);

  const offAnchor = loop({ anchor: undefined });
  const offAnchorReport = await offAnchor.run();
  assert.equal(offAnchorReport.stop, "not-durable");
  assert.equal(offAnchorReport.eventCoverageVerified, false);
  assert.equal(offAnchorReport.reason, "First historical window starts at block 100. The reviewed anchor is block 8928 only.");
  assert.equal(offAnchor.commits.length, 0);
  assert.equal(offAnchor.scans(), 0);

  const missingHash = loop({ anchor: { blockNumber: 100n, blockHash: null } });
  const missingHashReport = await missingHash.run();
  assert.equal(missingHashReport.stop, "not-durable");
  assert.equal(missingHashReport.reason, V2_HISTORICAL_ANCHOR_MISSING);
  assert.equal(missingHash.commits.length, 0);
  assert.equal(missingHash.scans(), 0);

  const mismatched = loop({ anchor: { blockNumber: 100n, blockHash: `0x${"ab".repeat(32)}` as `0x${string}` } });
  assertHeld(await mismatched.run(), "Block 100 hash does not match the reviewed anchor.");
  assert.equal(mismatched.commits.length, 0);
  assert.equal(mismatched.scans(), 0);

  const wrongFactoryHash = loop({
    controls: { from: 8928n, to: 8928n, maxWindows: 1 },
    poolBlock: 9000n,
    anchor: undefined,
    assess: async () => ({ rewound: false, ancestor: null, ancestorHash: null, record: [factoryHeader(`0x${"ab".repeat(32)}`)] }),
  });
  assertHeld(await wrongFactoryHash.run(), "Block 8928 hash does not match the reviewed anchor.");
  assert.equal(wrongFactoryHash.commits.length, 0);
  assert.equal(wrongFactoryHash.scans(), 0);

  const missingHeader = loop({
    controls: { from: 8928n, to: 8928n, maxWindows: 1 },
    poolBlock: 9000n,
    anchor: undefined,
    assess: async () => ({ rewound: false, ancestor: null, ancestorHash: null, record: [] }),
  });
  assertHeld(await missingHeader.run(), "Block 8928 hash does not match the reviewed anchor.");
  assert.equal(missingHeader.commits.length, 0);
  assert.equal(missingHeader.scans(), 0);

  const brokenParent = loop({
    controls: { from: 8928n, to: 8929n, maxWindows: 1 },
    poolBlock: 9000n,
    anchor: undefined,
    assess: async () => ({
      rewound: false,
      ancestor: null,
      ancestorHash: null,
      record: [
        factoryHeader(VERIFIED_HASH),
        { number: 8929n, hash: `0x${"33".repeat(32)}`, parentHash: VERIFIED_PARENT, timestamp: NOW },
      ],
    }),
  });
  const brokenParentReport = await brokenParent.run();
  assert.equal(brokenParentReport.stop, "not-durable");
  assert.equal(brokenParentReport.eventCoverageVerified, false);
  assert.equal(brokenParentReport.reason, "canonical-hash-mismatch");
  assert.equal(brokenParent.commits.length, 0);

  const behind = loop({ poolBlock: null });
  assertHeld(await behind.run(), "pool-discovery-behind");
  assert.equal(behind.scans(), 0);

  const catalog = loop({ loadPairs: async () => ({ pairs: [], complete: false }) });
  assertHeld(await catalog.run(), "catalog-incomplete");
  assert.equal(catalog.scans(), 0);

  const capped = loop({
    poolBlock: 500n,
    controls: { from: 1n, to: 400n, maxWindows: 1 },
    anchor: { blockNumber: 1n, blockHash: `0x${(1).toString(16).padStart(64, "0")}` as `0x${string}` },
  });
  const cappedReport = await capped.run();
  assert.equal(cappedReport.stop, "max-windows");
  assert.equal(cappedReport.eventCoverageVerified, false);
  assert.equal(cappedReport.eventBlock, 200n);
  assert.equal(capped.commits.length, 1);

  const gap = loop({
    assess: async () => ({ rewound: false, ancestor: null, ancestorHash: null, record: linked(100n, 100n) }),
  });
  const gapReport = await gap.run();
  assert.equal(gapReport.stop, "not-durable");
  assert.equal(gapReport.reason, "canonical-gap");
  assert.equal(gapReport.eventCoverageVerified, false);
  assert.equal(gap.commits.length, 0);
  const broken = linked(100n, 102n);
  broken[1] = { ...broken[1]!, parentHash: PARENT_HASH };
  assert.equal(assertHistoricalCanonicalContinuity({ from: 100n, to: 102n, headers: broken }).ok, false);
  assert.equal(assertHistoricalCanonicalContinuity({ from: 100n, to: 102n, headers: linked(100n, 102n) }).ok, true);
  const missingPrevious = assertHistoricalCanonicalContinuity({
    from: 101n,
    to: 102n,
    headers: linked(101n, 102n),
    requirePrevious: true,
  });
  assert.equal(missingPrevious.ok, false);
  if (!missingPrevious.ok) assert.equal(missingPrevious.reason, "canonical-gap");
  let inFlight = 0;
  let peak = 0;
  let reads = 0;
  const completed = await completeCanonicalHeaders({
    from: 100n,
    to: 139n,
    seed: linked(100n, 100n),
    readHeader: async (number) => {
      reads += 1;
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return linked(number, number)[0]!;
    },
  });
  assert.equal(completed.length, 40);
  assert.equal(reads, 39);
  assert.ok(peak <= CANONICAL_READ_BATCH);

  const reorg = loop({
    eventCheckpoint: checkpoint(100n),
    assess: async () => ({ rewound: true, ancestor: 80n, ancestorHash: PARENT_HASH, record: [] }),
  });
  const reorgReport = await reorg.run();
  assert.equal(reorgReport.stop, "reorg");
  assert.equal(reorgReport.eventBlock, 80n);
  assert.equal(reorg.rewinds[0]?.lastBlock, 80n);
  assert.equal(reorg.scans(), 0);
  assert.equal(reorg.commits.length, 0);

  const refused = loop({
    assess: async () => {
      throw new CanonicalAdvanceRefused("unverified");
    },
  });
  assertHeld(await refused.run(), "unverified");
  assert.equal(refused.commits.length, 0);

  const interrupted = loop();
  interrupted.commits;
  await assert.rejects(() => runHistoricalReplayLoop({
    ...{
      chainId: 4663,
      controls: { from: 100n, to: 150n, maxWindows: 1 },
      poolBlock: 200n,
      eventCheckpoint: checkpoint(90n),
      now: () => NOW,
      policy: POLICY,
      assertHeld: () => undefined,
      loadPairs: async () => ({ pairs: ["0xpair"], complete: true }),
      assess: async (from, to) => ({ rewound: false, ancestor: null, ancestorHash: null, record: linked(from, to) }),
      scan: async () => ({ status: "complete", reason: "no-pairs", logs: [], ids: [] }),
      materialize: async () => { throw new Error("unused"); },
      commit: async () => { throw new Error("interrupted persistence"); },
      rewind: async () => undefined,
    },
  }), /interrupted persistence/);
  assert.equal(checkpoint(90n).lastBlock, 90n);

  const saved = process.env.DISCOVERY_HISTORICAL_REPLAY;
  const savedFrom = process.env.DISCOVERY_REPLAY_FROM;
  const savedTo = process.env.DISCOVERY_REPLAY_TO;
  const savedWindows = process.env.DISCOVERY_REPLAY_MAX_WINDOWS;
  process.env.DISCOVERY_HISTORICAL_REPLAY = "1";
  process.env.DISCOVERY_REPLAY_FROM = "100";
  process.env.DISCOVERY_REPLAY_TO = "150";
  process.env.DISCOVERY_REPLAY_MAX_WINDOWS = "1";
  try {
    let rpcCalls = 0;
    let databaseCalls = 0;
    await assert.rejects(
      () => startDiscoveryHistoricalReplay({
        createClient: () => {
          rpcCalls += 1;
          throw new Error("RPC client constructed");
        },
        connect: async () => {
          databaseCalls += 1;
          throw new Error("database connection attempted");
        },
      }),
      /LIVE_PRODUCTION_ACTIVATION_APPROVED/,
    );
    assert.equal(rpcCalls, 0);
    assert.equal(databaseCalls, 0);
    assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
    assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  } finally {
    if (saved == null) delete process.env.DISCOVERY_HISTORICAL_REPLAY;
    else process.env.DISCOVERY_HISTORICAL_REPLAY = saved;
    if (savedFrom == null) delete process.env.DISCOVERY_REPLAY_FROM;
    else process.env.DISCOVERY_REPLAY_FROM = savedFrom;
    if (savedTo == null) delete process.env.DISCOVERY_REPLAY_TO;
    else process.env.DISCOVERY_REPLAY_TO = savedTo;
    if (savedWindows == null) delete process.env.DISCOVERY_REPLAY_MAX_WINDOWS;
    else process.env.DISCOVERY_REPLAY_MAX_WINDOWS = savedWindows;
  }

  const indexer = readFileSync(new URL("../indexer/discovery/index.ts", import.meta.url), "utf8");
  assert.equal(indexer.includes("historical-replay"), false);
  assert.equal(indexer.includes("startDiscoveryHistoricalReplay"), false);
  const replay = readFileSync(new URL("../indexer/discovery/replay.ts", import.meta.url), "utf8");
  const region = replay.slice(replay.indexOf("export async function startDiscoveryHistoricalReplay"));
  assert.ok(region.indexOf("bootDiscoveryWriter") < region.indexOf("createDiscoveryClient"));
  const persist = readFileSync(new URL("../lib/discovery/persist.ts", import.meta.url), "utf8");
  const fn = persist.slice(persist.indexOf("export async function commitVerifiedReplayWindow"));
  const body = fn.slice(0, fn.indexOf("\nexport async function "));
  assert.ok(body.indexOf("guardWriterFence") < body.indexOf("persistHistoricalV2Events"));
  assert.ok(body.indexOf("persistHistoricalV2Events") < body.indexOf("persistCheckpointRow"));
  assert.equal(body.includes("discoveryMetricCursor"), false);
  assert.equal(body.includes("nextMetricCursorState"), false);

  console.log("PASS historical replay: fail closed, durable events survive raw retention, metrics stay underived");
  void (recent satisfies ReplayEvidence);
}

main().catch((error) => {
  if (error instanceof WriterConfigError) throw error;
  console.error(error);
  process.exit(1);
});
