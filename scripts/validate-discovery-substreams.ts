/**
 * Offline Substreams engineering checks.
 * Fixtures, mocks, and disposable PostgreSQL only. No live stream, RPC,
 * credential retrieval, writer start, or production database.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { encodeAbiParameters, toEventSelector, type Address, type Hex } from "viem";

import { ROBINHOOD_V2_VENUE, ROBINHOOD_V3_FACTORY_DOCUMENTED, ROBINHOOD_V4_VENUE } from "../lib/discovery/constants";
import {
  V2_PAIR_CREATED_EVENT,
  V2_SWAP_EVENT,
  V3_POOL_CREATED_EVENT,
  V4_INITIALIZE_EVENT,
  V4_MODIFY_LIQUIDITY_EVENT,
} from "../lib/discovery/events";
import { V2_FACTORY_START, V4_POOL_MANAGER_START } from "../lib/discovery/start-blocks";
import {
  HistoricalCoverageLedger,
  IngestProviderHealthTracker,
  MemoryIngestStaging,
  OfflineSubstreamsSession,
  PgIngestStaging,
  pgStagingSink,
  PROPOSED_GRAPH_LIVE_ENVELOPE,
  PROPOSED_PINAX_LIVE_ENVELOPE,
  applyDisposableStagingMigration,
  assertNoInventedStartBlock,
  consumeStagedWindow,
  describeEnvelopeEnforcement,
  describeGraphTransport,
  describePinaxTransport,
  encodeSubstreamsCursor,
  estimateHistoricalPasses,
  extractFilteredWindow,
  memoryStagingSink,
  normalizeGraphSubstreamsWindow,
  openLiveSubstreamsTransport,
  provenSharedHistoricalStartBlock,
  refuseCredentialFileRead,
  refuseUnauthorizedSubstreamsActivation,
  resetGraphSubstreamsQuotaForTests,
  resetPinaxSharedQuotaLedgersForTests,
  sharedGraphSubstreamsQuota,
  sharedPackageManifest,
  type IngestCheckpoint,
  type NormalizedBlockRecord,
} from "../lib/discovery/ingest";
import { INGEST_RECEIVER_ACTIVATION_APPROVED, INGEST_STAGING_MIGRATION_APPLIED } from "../lib/discovery/ingest/controls";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";

const OBSERVED = "2026-12-25T00:00:00.000Z";
const FACTORY = ROBINHOOD_V2_VENUE.factory;
const TOKEN0 = "0x00000000000000000000000000000000000000a1" as Address;
const TOKEN1 = "0x00000000000000000000000000000000000000a2" as Address;
const PAIR = "0x00000000000000000000000000000000000000b1" as Address;
const UNRELATED = "0x00000000000000000000000000000000000000d1" as Address;

function hashFor(n: number): string {
  return `0x${n.toString(16).padStart(64, "0")}`;
}
function txFor(n: number): string {
  return `0x${(1000 + n).toString(16).padStart(64, "0")}`;
}
function topicAddress(value: Address): Hex {
  return `0x${value.toLowerCase().slice(2).padStart(64, "0")}` as Hex;
}

const pairCreated = {
  address: FACTORY,
  topics: [toEventSelector(V2_PAIR_CREATED_EVENT), topicAddress(TOKEN0), topicAddress(TOKEN1)],
  data: encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [PAIR, 1n]),
};
const v3Created = {
  address: ROBINHOOD_V3_FACTORY_DOCUMENTED,
  topics: [toEventSelector(V3_POOL_CREATED_EVENT), topicAddress(TOKEN0), topicAddress(TOKEN1), `0x${(3000).toString(16).padStart(64, "0")}`],
  data: encodeAbiParameters([{ type: "int24" }, { type: "address" }], [60, PAIR]),
};
const v4Init = {
  address: ROBINHOOD_V4_VENUE.poolManager,
  topics: [toEventSelector(V4_INITIALIZE_EVENT), hashFor(7), topicAddress(TOKEN0), topicAddress(TOKEN1)],
  data: encodeAbiParameters(
    [{ type: "uint24" }, { type: "int24" }, { type: "address" }, { type: "uint160" }, { type: "int24" }],
    [3000, 60, "0x0000000000000000000000000000000000000000", 1n, 0],
  ),
};
const unrelated = {
  address: UNRELATED,
  topics: [hashFor(99)],
  data: "0x",
};

function rawBlock(
  number: number,
  logs: Array<{ address: string; topics: string[]; data: string }> = [],
) {
  return {
    number,
    hash: hashFor(number),
    parentHash: hashFor(number - 1),
    timestamp: 1_700_000_000 + number,
    logs: logs.map((log, index) => ({
      ...log,
      logIndex: index,
      transactionHash: txFor(number + index),
      blockNumber: number,
      blockHash: hashFor(number),
    })),
  };
}

function checkpoint(): IngestCheckpoint {
  return { lastBlock: 99n, safeBlock: 99n, hash: hashFor(99) };
}

function session(provider: "graph-substreams" | "pinax-substreams", staging = new MemoryIngestStaging()) {
  resetGraphSubstreamsQuotaForTests();
  resetPinaxSharedQuotaLedgersForTests();
  const sink = memoryStagingSink(staging);
  return {
    staging,
    sink,
    session: new OfflineSubstreamsSession({
      provider,
      staging: sink,
      checkpoint: checkpoint(),
      coverage: new HistoricalCoverageLedger(),
      health: new IngestProviderHealthTracker([provider]),
    }),
  };
}

function headersFor(records: NormalizedBlockRecord[]) {
  return new Map(records.map((record) => [record.number.toString(), { number: record.number, hash: record.hash, parentHash: record.parentHash }]));
}

async function caseSharedPackageAndRegistry() {
  const manifest = sharedPackageManifest();
  assert.equal(manifest.packageId, "dexomo-discovery-filtered-v1");
  assert.equal(manifest.chainId, 4663);
  assert.equal(manifest.v3HistoricalStart, null);
  assert.equal(provenSharedHistoricalStartBlock(), V2_FACTORY_START.startBlock);
  assert.equal(V2_FACTORY_START.startBlock, 8928n);
  assert.equal(V4_POOL_MANAGER_START.startBlock, 9070n);
  assertNoInventedStartBlock("uniswap-v2", 8928n);
  assertNoInventedStartBlock("uniswap-v4", 9070n);
  assertNoInventedStartBlock("uniswap-v3", null);
  assert.throws(() => assertNoInventedStartBlock("uniswap-v3", 1n), /cannot invent/);
  assert.throws(() => assertNoInventedStartBlock("uniswap-v2", 1n), /registered proven/);
}

async function caseFilteredExtractionCompleteness() {
  const window = extractFilteredWindow([
    rawBlock(100, [pairCreated, unrelated, v3Created, v4Init]),
    rawBlock(101, []),
    rawBlock(102, [unrelated]),
  ]);
  assert.equal(window[0]?.logs.length, 3);
  assert.equal(window[1]?.logs.length, 0);
  assert.equal(window[2]?.logs.length, 0);
  const graph = normalizeGraphSubstreamsWindow({
    blocks: window,
    deliveryId: "extract",
    observedAt: OBSERVED,
  });
  assert.equal(graph.length, 3);
  assert.equal(graph[0]?.receiptsPresent, false);
  assert.equal(graph[1]?.logs.length, 0);
  const v2Only = extractFilteredWindow([rawBlock(100, [pairCreated, v3Created, v4Init])], "uniswap-v2");
  const v3Only = extractFilteredWindow([rawBlock(100, [pairCreated, v3Created, v4Init])], "uniswap-v3");
  const v4Only = extractFilteredWindow([rawBlock(100, [pairCreated, v3Created, v4Init])], "uniswap-v4");
  assert.equal(v2Only[0]?.logs.length, 1);
  assert.equal(v3Only[0]?.logs.length, 1);
  assert.equal(v4Only[0]?.logs.length, 1);
  const swap = {
    address: PAIR,
    topics: [toEventSelector(V2_SWAP_EVENT), topicAddress(TOKEN0), topicAddress(TOKEN1)],
    data: encodeAbiParameters(
      [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }],
      [1n, 0n, 0n, 1n],
    ),
  };
  const modify = {
    address: ROBINHOOD_V4_VENUE.poolManager,
    topics: [toEventSelector(V4_MODIFY_LIQUIDITY_EVENT), hashFor(7), topicAddress(TOKEN0)],
    data: encodeAbiParameters(
      [{ type: "int24" }, { type: "int24" }, { type: "int256" }, { type: "bytes32" }],
      [-60, 60, 1n, hashFor(8) as Hex],
    ),
  };
  const liquidity = extractFilteredWindow([rawBlock(103, [swap, modify, unrelated])]);
  assert.equal(liquidity[0]?.logs.length, 2);
}

async function caseSharedVersusSeparatePasses() {
  const shared = estimateHistoricalPasses({ sourceBlocks: 1_000, mode: "shared" });
  const separate = estimateHistoricalPasses({ sourceBlocks: 1_000, mode: "separate-venues" });
  assert.equal(shared.expectedProcessedBlocks, 1_000);
  assert.equal(separate.expectedProcessedBlocks, 3_000);
  const replayed = estimateHistoricalPasses({ sourceBlocks: 100, mode: "shared", replayPasses: 2 });
  assert.equal(replayed.expectedProcessedBlocks, 200);
}

async function caseSessionDuplicateDisconnectUndoAndCheckpoint() {
  resetPinaxSharedQuotaLedgersForTests();
  const { staging, session: graph } = session("graph-substreams");
  await graph.apply({
    kind: "block",
    cursor: "c100",
    processedBlocks: 1,
    egressBytes: 128,
    block: rawBlock(100, [pairCreated, unrelated]),
  });
  await graph.apply({
    kind: "block",
    cursor: "c101",
    processedBlocks: 1,
    egressBytes: 64,
    block: rawBlock(101),
  });
  const duplicate = await graph.apply({
    kind: "block",
    cursor: "c101",
    processedBlocks: 1,
    egressBytes: 64,
    replay: true,
    block: rawBlock(101),
  });
  assert.equal(duplicate.duplicate, true);
  assert.equal(graph.consumption.replayedBlocks, 1);
  assert.equal(graph.preservedCheckpoint().lastBlock, 99n);

  await graph.apply({ kind: "disconnect", reason: "fixture disconnect" });
  assert.equal(graph.status, "disconnected");
  await assert.rejects(() => graph.apply({ kind: "block", cursor: "c102", processedBlocks: 1, egressBytes: 32, block: rawBlock(102) }), /disconnected/);
  graph.reconnect(encodeSubstreamsCursor(graph.cursor!));
  await graph.apply({
    kind: "block",
    cursor: "c102",
    processedBlocks: 1,
    egressBytes: 32,
    block: rawBlock(102),
  });
  assert.equal(staging.lastDurableBlock(4663, "graph-substreams"), 102n);

  await graph.apply({
    kind: "undo",
    cursor: "c100-undo",
    lastValidNumber: 100,
    lastValidHash: hashFor(100),
  });
  assert.equal(staging.isOrphan({ chainId: 4663, number: 101n, hash: hashFor(101) } as NormalizedBlockRecord), true);
  assert.equal(graph.preservedCheckpoint().lastBlock, 99n);
  assert.equal(graph.cursor?.lastBlock, 100n);

  const replayOlder = session("graph-substreams");
  await replayOlder.session.apply({ kind: "block", cursor: "r100", processedBlocks: 1, egressBytes: 8, block: rawBlock(100) });
  await replayOlder.session.apply({ kind: "block", cursor: "r101", processedBlocks: 1, egressBytes: 8, block: rawBlock(101) });
  await replayOlder.session.apply({
    kind: "block",
    cursor: "r100",
    processedBlocks: 1,
    egressBytes: 8,
    replay: true,
    block: rawBlock(100),
  });
  assert.equal(replayOlder.session.cursor?.lastBlock, 101n);

  const resumed = session("graph-substreams");
  await resumed.session.apply({ kind: "block", cursor: "u100", processedBlocks: 1, egressBytes: 8, block: rawBlock(100) });
  await resumed.session.apply({ kind: "block", cursor: "u101", processedBlocks: 1, egressBytes: 8, block: rawBlock(101) });
  const resumedSession = new OfflineSubstreamsSession({
    provider: "graph-substreams",
    staging: resumed.sink,
    checkpoint: checkpoint(),
    coverage: new HistoricalCoverageLedger(),
    health: new IngestProviderHealthTracker(["graph-substreams"]),
  });
  resumedSession.open(encodeSubstreamsCursor(resumed.session.cursor!));
  await resumedSession.apply({
    kind: "undo",
    cursor: "u-undo",
    lastValidNumber: 100,
    lastValidHash: hashFor(100),
  });
  assert.equal(resumed.staging.isOrphan({ chainId: 4663, number: 101n, hash: hashFor(101) } as NormalizedBlockRecord), true);

  const coverage = new HistoricalCoverageLedger();
  const undoPast = new OfflineSubstreamsSession({
    provider: "graph-substreams",
    staging: memoryStagingSink(new MemoryIngestStaging()),
    checkpoint: { lastBlock: 101n, safeBlock: 101n, hash: hashFor(101) },
    coverage,
    health: new IngestProviderHealthTracker(["graph-substreams"]),
  });
  await undoPast.apply({ kind: "block", cursor: "p100", processedBlocks: 1, egressBytes: 16, block: rawBlock(100) });
  await assert.rejects(
    () => undoPast.apply({ kind: "undo", cursor: "p-undo", lastValidNumber: 99, lastValidHash: hashFor(99) }),
    /preserved checkpoint/,
  );
  assert.equal(undoPast.preservedCheckpoint().lastBlock, 101n);
}

async function caseMalformedQuotaAndCanonicalRefusal() {
  resetPinaxSharedQuotaLedgersForTests();
  const { session: graph } = session("graph-substreams");
  await assert.rejects(() => graph.apply({ kind: "block", cursor: "bad" }), /malformed|missing/);
  assert.equal(graph.preservedCheckpoint().lastBlock, 99n);
  const malformedHash = session("graph-substreams");
  const usedBefore = sharedGraphSubstreamsQuota().processed.used;
  await assert.rejects(
    () =>
      malformedHash.session.apply({
        kind: "block",
        cursor: "bad-hash",
        processedBlocks: 1,
        egressBytes: 8,
        block: { ...rawBlock(100), hash: "0xdead" },
      }),
    /malformed|incomplete/,
  );
  assert.equal(sharedGraphSubstreamsQuota().processed.used, usedBefore);
  const sharedA = session("graph-substreams");
  await sharedA.session.apply({ kind: "block", cursor: "g100", processedBlocks: 1, egressBytes: 8, block: rawBlock(100) });
  const sharedB = new OfflineSubstreamsSession({
    provider: "graph-substreams",
    staging: memoryStagingSink(),
    checkpoint: checkpoint(),
    coverage: new HistoricalCoverageLedger(),
    health: new IngestProviderHealthTracker(["graph-substreams"]),
  });
  await sharedB.apply({ kind: "block", cursor: "g200", processedBlocks: 1, egressBytes: 8, block: rawBlock(200) });
  assert.equal(sharedGraphSubstreamsQuota().processed.used, 2);
  assert.throws(() => graph.writeCanonical(), /sole canonical mutator/);
  assert.throws(() => refuseUnauthorizedSubstreamsActivation("hosted sink"), /unauthorized/);
  assert.throws(() => openLiveSubstreamsTransport(describeGraphTransport()), /unauthorized/);
  assert.throws(() => refuseCredentialFileRead(".env"), /credential retrieval/);
  assert.throws(() => describePinaxTransport("robinhood-sepolia"), /Sepolia/);
  assert.throws(() => describeGraphTransport("robinhood-sepolia"), /unestablished|4663/);

  const limited = new OfflineSubstreamsSession({
    provider: "graph-substreams",
    staging: memoryStagingSink(new MemoryIngestStaging()),
    checkpoint: checkpoint(),
    coverage: new HistoricalCoverageLedger(),
    health: new IngestProviderHealthTracker(["graph-substreams"]),
    envelope: { ...PROPOSED_GRAPH_LIVE_ENVELOPE, maxProcessedBlocks: 1, maxEgressBytes: 1_000 },
  });
  await limited.apply({ kind: "block", cursor: "q100", processedBlocks: 1, egressBytes: 10, block: rawBlock(100) });
  await assert.rejects(
    () => limited.apply({ kind: "block", cursor: "q101", processedBlocks: 1, egressBytes: 10, block: rawBlock(101) }),
    /envelope|quota|cutoff|exceeded/,
  );
  assert.equal(limited.preservedCheckpoint().lastBlock, 99n);

  const pinax = session("pinax-substreams");
  await pinax.session.apply({ kind: "block", cursor: "p100", processedBlocks: 1, egressBytes: 10, block: rawBlock(100, [pairCreated]) });
  assert.equal(pinax.session.staged[0]?.source, "pinax-substreams");
  const graphRecords = normalizeGraphSubstreamsWindow({
    blocks: extractFilteredWindow([rawBlock(100, [pairCreated])]),
    deliveryId: "cmp-g",
    observedAt: OBSERVED,
  });
  const pinaxRecords = pinax.session.staged;
  assert.equal(graphRecords[0]?.hash, pinaxRecords[0]?.hash);
  assert.equal(graphRecords[0]?.logs.length, pinaxRecords[0]?.logs.length);
}

async function caseUnprovenReceiptsStayFailClosed() {
  const records = normalizeGraphSubstreamsWindow({
    blocks: extractFilteredWindow([rawBlock(100, [pairCreated]), rawBlock(101), rawBlock(102)]),
    deliveryId: "unproven",
    observedAt: OBSERVED,
  });
  const staging = new MemoryIngestStaging();
  for (const record of records) staging.write(record);
  assert.throws(
    () =>
      consumeStagedWindow({
        staging,
        chainId: 4663,
        from: 100n,
        to: 102n,
        checkpoint: checkpoint(),
        verificationHeaders: headersFor(records),
      }),
    /receiptsPresent or independent verification/,
  );
}

async function caseEnvelopeEnforcementIsLocal() {
  const graph = describeEnvelopeEnforcement(PROPOSED_GRAPH_LIVE_ENVELOPE);
  const pinax = describeEnvelopeEnforcement(PROPOSED_PINAX_LIVE_ENVELOPE);
  assert.equal(graph.processedBlocks, "local-counter-required");
  assert.equal(graph.providerHardCut, "unverified");
  assert.equal(pinax.sourceStopBlock, "client-enforceable");
  assert.equal(PROPOSED_GRAPH_LIVE_ENVELOPE.paidSpendUsd, 0);
  assert.equal(PROPOSED_PINAX_LIVE_ENVELOPE.maxUsdMicro, 10_000);
  assert.equal(describeGraphTransport().endpoint, "mainnet.robinhood.streamingfast.io:443");
  assert.equal(describeGraphTransport().endpointStatus, "documented");
  assert.equal(describePinaxTransport().endpoint, "https://robinhood.substreams.pinax.network:443");
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
}

async function caseDisposableStagingWrite() {
  assert.equal(INGEST_STAGING_MIGRATION_APPLIED, false);
  assert.equal(INGEST_RECEIVER_ACTIVATION_APPROVED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  const port = 55442;
  const database = "dexomo_ingest_staging_test";
  const dir = mkdtempSync(join(tmpdir(), "dexomo-substreams-staging-"));
  const url = `postgresql://postgres@127.0.0.1:${port}/${database}`;
  try {
    run("initdb", ["-D", dir, "-U", "postgres", "--auth=trust", "--no-sync"]);
    run("pg_ctl", ["-D", dir, "-l", join(dir, "server.log"), "-w", "start", "-o", `-h 127.0.0.1 -p ${port} -k ${dir}`]);
    run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", database]);
    const client = new Client({ connectionString: url });
    client.on("error", () => undefined);
    await client.connect();
    await applyDisposableStagingMigration(client);
    resetGraphSubstreamsQuotaForTests();
    const staging = new PgIngestStaging(client);
    const graph = new OfflineSubstreamsSession({
      provider: "graph-substreams",
      staging: pgStagingSink(staging, client),
      checkpoint: checkpoint(),
      coverage: new HistoricalCoverageLedger(),
      health: new IngestProviderHealthTracker(["graph-substreams"]),
    });
    await graph.apply({ kind: "block", cursor: "pg100", processedBlocks: 1, egressBytes: 20, block: rawBlock(100, [pairCreated, unrelated]) });
    const duplicate = await graph.apply({
      kind: "block",
      cursor: "pg100",
      processedBlocks: 1,
      egressBytes: 20,
      replay: true,
      block: rawBlock(100, [pairCreated, unrelated]),
    });
    assert.equal(duplicate.duplicate, true);
    assert.equal(await staging.lastDurableBlock(4663, "graph-substreams"), 100n);
    assert.throws(() => staging.refuseCanonical("CanonicalBlock"), /sole canonical mutator/);
    await client.end();
  } finally {
    spawnSync("pg_ctl", ["-D", dir, "-m", "fast", "stop"], { encoding: "utf8" });
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const cases: Array<[string, () => Promise<void>]> = [
    ["shared package and registry", caseSharedPackageAndRegistry],
    ["filtered extraction completeness", caseFilteredExtractionCompleteness],
    ["shared versus separate passes", caseSharedVersusSeparatePasses],
    ["duplicate disconnect undo checkpoint", caseSessionDuplicateDisconnectUndoAndCheckpoint],
    ["malformed quota canonical refusal", caseMalformedQuotaAndCanonicalRefusal],
    ["unproven receipts fail closed", caseUnprovenReceiptsStayFailClosed],
    ["envelope enforcement is local", caseEnvelopeEnforcementIsLocal],
    ["disposable staging write", caseDisposableStagingWrite],
  ];
  for (const [name, runCase] of cases) {
    await runCase();
    console.log(`ok ${name}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
