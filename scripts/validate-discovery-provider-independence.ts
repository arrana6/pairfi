/**
 * Offline Discovery provider-independence checks.
 * Fixtures and mocks only. No live RPC, stream, pipeline, writer, or database.
 */
import assert from "node:assert/strict";
import { encodeAbiParameters, toEventSelector, type Address, type Hex } from "viem";

import { ROBINHOOD_V2_VENUE } from "../lib/discovery/constants";
import { V2_PAIR_CREATED_EVENT, V2_SWAP_EVENT } from "../lib/discovery/events";
import {
  ALCHEMY_FREE_CU_PER_SECOND,
  ALCHEMY_FREE_GETLOGS_BLOCKS,
  alchemyFreeCuBudgetEnabled,
  discoveryGetLogsBlockLimit,
  discoveryRpcCuPerSecond,
} from "../lib/discovery/writer-rpc";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { WRITER_COMMIT_FENCE_MIGRATION_APPLIED } from "../lib/discovery/writer-commit-fence";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";
import {
  DiscoveryIngestBudget,
  DiscoveryIngestError,
  HistoricalCoverageLedger,
  IngestProviderHealthTracker,
  defaultIngestHealthTracker,
  MemoryIngestStaging,
  ProviderQuotaLedger,
  adapterCanonicalWriteGuard,
  assertTradingRpcIsolation,
  consumeStagedWindow,
  consumeStagedWindowThroughFence,
  detectReorg,
  documentedFreeQuotaPolicies,
  failClosedIfCoverageUnavailable,
  INGEST_RECEIVER_ACTIVATION_APPROVED,
  INGEST_STAGING_MIGRATION_APPLIED,
  normalizeAlchemyRpcWindow,
  normalizeChainstackRpcWindow,
  normalizeDrpcRpcWindow,
  normalizeGoldskyRawBlocksAndLogs,
  normalizeGraphSubstreamsWindow,
  normalizePinaxRpcWindow,
  normalizePinaxSubstreamsWindow,
  normalizeQuickNodeBlockWithReceipts,
  normalizeSelfHostedNodeBlock,
  normalizeValidationCloudRpcWindow,
  PinaxSharedQuotaLedger,
  pinaxSharedAllowancePolicy,
  quotaPolicyForProvider,
  resetPinaxSharedQuotaLedgersForTests,
  sharedPinaxQuotaLedger,
  pinaxUsdMicroForProcessedBlocks,
  preserveCheckpointOnFailover,
  preserveCheckpointOnFailure,
  projectorFingerprint,
  recordContentFingerprint,
  recordFingerprint,
  refuseUnauthorizedOverageWorkarounds,
  refuseUnauthorizedSubstreamsActivation,
  configuredVerificationProvider,
  resolveAllCapabilityRoutes,
  resolveCapabilityRoute,
  resolveIngestRouting,
  scheduleIngestWork,
  selectEligibleProvider,
  verifyNormalizedWindow,
  type IngestCheckpoint,
  type NormalizedBlockRecord,
} from "../lib/discovery/ingest";

const DISCOVERY = "https://discovery-rpc.example.invalid/v2/not-a-secret";
const DISCOVERY_ROTATED = "https://discovery-rpc.example.invalid/v2/rotated-not-a-secret";
const TRADING = "https://trading-rpc.example.invalid/live";
const VERIFY = "https://verify-rpc.example.invalid/v2/not-a-secret";
const FACTORY = ROBINHOOD_V2_VENUE.factory;
const TOKEN0 = "0x00000000000000000000000000000000000000a1" as Address;
const TOKEN1 = "0x00000000000000000000000000000000000000a2" as Address;
const PAIR = "0x00000000000000000000000000000000000000b1" as Address;
const SENDER = "0x00000000000000000000000000000000000000c1" as Address;
const OBSERVED = "2026-12-24T00:00:00.000Z";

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
const swap = {
  address: PAIR,
  topics: [toEventSelector(V2_SWAP_EVENT), topicAddress(SENDER), topicAddress(SENDER)],
  data: encodeAbiParameters(
    [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }],
    [1n, 0n, 0n, 1n],
  ),
};

type FixtureBlock = {
  number: number;
  logs: Array<typeof pairCreated>;
};

const WINDOW: FixtureBlock[] = [
  { number: 100, logs: [pairCreated] },
  { number: 101, logs: [] },
  { number: 102, logs: [swap] },
];

const NEXT_WINDOW: FixtureBlock[] = [
  { number: 103, logs: [swap] },
  { number: 104, logs: [] },
  { number: 105, logs: [pairCreated] },
];

function alchemyRecords(delivery = "alchemy-1", window: FixtureBlock[] = WINDOW): NormalizedBlockRecord[] {
  return normalizeAlchemyRpcWindow({
    blocks: window.map((block) => ({
      number: block.number,
      hash: hashFor(block.number),
      parentHash: hashFor(block.number - 1),
      timestamp: 1_700_000_000 + block.number,
      transactions: block.logs.map((_, index) => ({ hash: txFor(block.number + index), from: SENDER, to: PAIR })),
    })),
    logs: window.flatMap((block) =>
      block.logs.map((log, index) => ({
        ...log,
        logIndex: index,
        transactionHash: txFor(block.number + index),
        blockNumber: block.number,
        blockHash: hashFor(block.number),
      })),
    ),
    receiptsPresent: true,
    deliveryId: delivery,
    observedAt: OBSERVED,
  });
}

function quicknodeRecords(delivery = "qn-1", window: FixtureBlock[] = WINDOW): NormalizedBlockRecord[] {
  return window.map((block) =>
    normalizeQuickNodeBlockWithReceipts({
      block: {
        number: block.number,
        hash: hashFor(block.number),
        parentHash: hashFor(block.number - 1),
        timestamp: 1_700_000_000 + block.number,
        transactions: block.logs.map((_, index) => ({ hash: txFor(block.number + index), from: SENDER, to: PAIR })),
      },
      receipts: block.logs.map((log, index) => ({
        transactionHash: txFor(block.number + index),
        logs: [
          {
            ...log,
            logIndex: index,
            transactionHash: txFor(block.number + index),
            blockNumber: block.number,
            blockHash: hashFor(block.number),
          },
        ],
      })),
      deliveryId: `${delivery}:${block.number}`,
      observedAt: OBSERVED,
    }),
  );
}

function goldskyLogs(window: FixtureBlock[]) {
  return window.flatMap((block) =>
    block.logs.map((log, index) => ({
      ...log,
      log_index: index,
      transaction_hash: txFor(block.number + index),
      block_number: block.number,
      block_hash: hashFor(block.number),
      _gs_op: "i" as const,
    })),
  );
}

function goldskyBlocks(window: FixtureBlock[]) {
  return window.map((block) => ({
    block_number: block.number,
    block_hash: hashFor(block.number),
    parent_hash: hashFor(block.number - 1),
    timestamp: 1_700_000_000 + block.number,
    _gs_op: "i" as const,
  }));
}

function goldskyRecords(
  delivery = "gs-1",
  window: FixtureBlock[] = WINDOW,
  receipts?: Array<{ transactionHash?: string; logs?: ReturnType<typeof goldskyLogs> }>,
): NormalizedBlockRecord[] {
  return normalizeGoldskyRawBlocksAndLogs({
    blocks: goldskyBlocks(window),
    logs: goldskyLogs(window),
    receipts,
    deliveryId: delivery,
    observedAt: OBSERVED,
  });
}

function matchingGoldskyReceipts(window: FixtureBlock[]) {
  return window.flatMap((block) =>
    block.logs.map((log, index) => ({
      transactionHash: txFor(block.number + index),
      logs: [
        {
          ...log,
          log_index: index,
          transaction_hash: txFor(block.number + index),
          block_number: block.number,
          block_hash: hashFor(block.number),
          _gs_op: "i" as const,
        },
      ],
    })),
  );
}

function graphSubstreamsRecords(
  delivery = "ss-1",
  window: FixtureBlock[] = WINDOW,
  receipts = true,
): NormalizedBlockRecord[] {
  return normalizeGraphSubstreamsWindow({
    blocks: window.map((block) => ({
      number: block.number,
      hash: hashFor(block.number),
      parentHash: hashFor(block.number - 1),
      timestamp: 1_700_000_000 + block.number,
      transactions: block.logs.map((_, index) => ({ hash: txFor(block.number + index), from: SENDER, to: PAIR })),
      logs: block.logs.map((log, index) => ({
        ...log,
        logIndex: index,
        transactionHash: txFor(block.number + index),
        blockNumber: block.number,
        blockHash: hashFor(block.number),
      })),
      receipts: receipts
        ? block.logs.map((log, index) => ({
            transactionHash: txFor(block.number + index),
            logs: [
              {
                ...log,
                logIndex: index,
                transactionHash: txFor(block.number + index),
                blockNumber: block.number,
                blockHash: hashFor(block.number),
              },
            ],
          }))
        : undefined,
    })),
    deliveryId: delivery,
    observedAt: OBSERVED,
  });
}

function selfHostedRecords(delivery = "node-1", window: FixtureBlock[] = WINDOW): NormalizedBlockRecord[] {
  return window.map((block) =>
    normalizeSelfHostedNodeBlock({
      block: {
        number: block.number,
        hash: hashFor(block.number),
        parentHash: hashFor(block.number - 1),
        timestamp: 1_700_000_000 + block.number,
      },
      receipts: block.logs.map((log, index) => ({
        transactionHash: txFor(block.number + index),
        logs: [
          {
            ...log,
            logIndex: index,
            transactionHash: txFor(block.number + index),
            blockNumber: block.number,
            blockHash: hashFor(block.number),
          },
        ],
      })),
      deliveryId: `${delivery}:${block.number}`,
      observedAt: OBSERVED,
    }),
  );
}

function headersFor(records: NormalizedBlockRecord[], previous = 99) {
  const map = new Map<string, { number: bigint; hash: string; parentHash: string }>();
  map.set(String(previous), { number: BigInt(previous), hash: hashFor(previous), parentHash: hashFor(previous - 1) });
  for (const record of records) {
    map.set(record.number.toString(), {
      number: record.number,
      hash: record.hash,
      parentHash: record.parentHash,
    });
  }
  return map;
}

function checkpoint(): IngestCheckpoint {
  return { lastBlock: 99n, safeBlock: 99n, hash: hashFor(99) };
}

function stageAll(staging: MemoryIngestStaging, records: NormalizedBlockRecord[]) {
  for (const record of records) staging.write(record);
}

function fingerprints(records: NormalizedBlockRecord[]) {
  return records.map((record) => recordFingerprint({ ...record, source: "alchemy-rpc", deliveryId: "cmp", observedAt: OBSERVED }));
}

function contentFingerprints(records: NormalizedBlockRecord[]) {
  return records.map((record) => recordContentFingerprint({ ...record, source: "alchemy-rpc", deliveryId: "cmp", observedAt: OBSERVED }));
}

type OfflineFixtureAccount = {
  label: string;
  rpcUrl: string;
  provider: NormalizedBlockRecord["source"];
  records: (delivery: string, window?: FixtureBlock[]) => NormalizedBlockRecord[];
};

function alchemyAccount(rpcUrl: string, label: string): OfflineFixtureAccount {
  return { label, rpcUrl, provider: "alchemy-rpc", records: alchemyRecords };
}

function goldskyAccount(rpcUrl: string, label: string): OfflineFixtureAccount {
  return { label, rpcUrl, provider: "goldsky-raw-blocks-logs", records: goldskyRecords };
}

async function case1MultiProvider() {
  const env = {
    DISCOVERY_RPC_URL: DISCOVERY,
    DISCOVERY_VERIFY_RPC_URL: VERIFY,
    DISCOVERY_INGEST_PROFILE: "multi-provider",
    ROBINHOOD_MAINNET_RPC_URL: TRADING,
  };
  assertTradingRpcIsolation(env);
  const routing = resolveIngestRouting(env);
  assert.equal(routing.historicalIngestion, "alchemy-rpc");
  assert.equal(routing.liveIngestion, "quicknode-block-receipts");
  const staging = new MemoryIngestStaging();
  const historical = alchemyRecords("multi-hist");
  const live = quicknodeRecords("multi-live");
  stageAll(staging, historical);
  for (const record of live) {
    const result = staging.write(record);
    assert.equal(result.duplicate, false);
  }
  const consumed = consumeStagedWindow({
    staging,
    chainId: 4663,
    from: 100n,
    to: 102n,
    checkpoint: checkpoint(),
    verificationHeaders: headersFor(historical),
    independent: live,
  });
  assert.equal(consumed.records.length, 3);
  assert.equal(consumed.completeness.independentSourceMatch, true);
  assert.equal(consumed.nextCheckpoint.lastBlock, 102n);
}

async function case2AlchemyOnly() {
  const env = {
    DISCOVERY_RPC_URL: DISCOVERY,
    DISCOVERY_INGEST_PROFILE: "alchemy-only",
  };
  const routing = resolveIngestRouting(env);
  assert.deepEqual(Object.values(routing), ["alchemy-rpc", "alchemy-rpc", "alchemy-rpc", "alchemy-rpc", "alchemy-rpc"]);
  const records = alchemyRecords("alchemy-only");
  const staging = new MemoryIngestStaging();
  stageAll(staging, records);
  const consumed = consumeStagedWindow({
    staging,
    chainId: 4663,
    from: 100n,
    to: 102n,
    checkpoint: checkpoint(),
    verificationHeaders: headersFor(records),
  });
  assert.equal(consumed.records.every((record) => record.source === "alchemy-rpc"), true);
  assert.equal(consumed.records[1]?.logs.length, 0);
  assert.throws(
    () => resolveIngestRouting({ ...env, DISCOVERY_INGEST_LIVE_PROVIDER: "quicknode-block-receipts" }),
    /alchemy-only/,
  );
}

async function case3ProviderAndAccountSwitching() {
  const start = checkpoint();
  const accountA = alchemyAccount(DISCOVERY, "account-a");
  const accountB = goldskyAccount(DISCOVERY_ROTATED, "account-b");
  assertTradingRpcIsolation({ DISCOVERY_RPC_URL: accountA.rpcUrl, PAIRFI_LIVE_RPC_URL: TRADING });
  const firstRecords = accountA.records("switch-a");
  const staging = new MemoryIngestStaging();
  stageAll(staging, firstRecords);
  const first = consumeStagedWindow({
    staging,
    chainId: 4663,
    from: 100n,
    to: 102n,
    checkpoint: start,
    verificationHeaders: headersFor(firstRecords),
  });
  assert.equal(first.records.every((record) => record.source === accountA.provider), true);
  assert.equal(first.nextCheckpoint.lastBlock, 102n);

  const switchedEnv = {
    DISCOVERY_INGEST_PROFILE: "alternative-provider",
    DISCOVERY_INGEST_LIVE_PROVIDER: "goldsky-raw-blocks-logs",
    DISCOVERY_RPC_URL: accountB.rpcUrl,
    PAIRFI_LIVE_RPC_URL: TRADING,
  };
  assertTradingRpcIsolation(switchedEnv);
  const switched = resolveIngestRouting(switchedEnv);
  assert.equal(switched.liveIngestion, "goldsky-raw-blocks-logs");
  assert.notEqual(accountA.rpcUrl, accountB.rpcUrl);
  assert.notEqual(accountA.provider, accountB.provider);

  const continued = accountB.records("switch-b", NEXT_WINDOW);
  const independent = alchemyRecords("switch-b-ind", NEXT_WINDOW);
  assert.equal(continued.every((record) => record.source === "goldsky-raw-blocks-logs"), true);
  assert.equal(continued.every((record) => record.receiptsPresent), false);
  stageAll(staging, continued);
  const replayOld = staging.write(accountA.records("switch-a")[0]!);
  assert.equal(replayOld.duplicate, true);
  const second = consumeStagedWindow({
    staging,
    chainId: 4663,
    from: 103n,
    to: 105n,
    checkpoint: first.nextCheckpoint,
    verificationHeaders: headersFor([...firstRecords, ...continued, ...independent], 99),
    independent,
  });
  assert.equal(second.records.every((record) => record.source === accountB.provider), true);
  assert.equal(second.nextCheckpoint.lastBlock, 105n);
  assert.equal(second.nextCheckpoint.hash, hashFor(105));
  assert.equal(first.nextCheckpoint.lastBlock, 102n);
  assert.equal(start.lastBlock, 99n);
  assert.equal(start.hash, hashFor(99));

  // Offline fixture switching only. Production writer entrypoints stay unwired.
  const skipped = preserveCheckpointOnFailure(first.nextCheckpoint, () =>
    consumeStagedWindow({
      staging,
      chainId: 4663,
      from: 104n,
      to: 105n,
      checkpoint: first.nextCheckpoint,
      verificationHeaders: headersFor([...firstRecords, ...continued, ...independent], 99),
      independent,
    }),
  );
  assert.equal(skipped.checkpoint.lastBlock, 102n);
  assert.ok(skipped.error);
  assert.match(String(skipped.error), /lastBlock \+ 1/);

  const replayAfterSwitch = preserveCheckpointOnFailure(first.nextCheckpoint, () =>
    consumeStagedWindow({
      staging,
      chainId: 4663,
      from: 100n,
      to: 102n,
      checkpoint: first.nextCheckpoint,
      verificationHeaders: headersFor(firstRecords),
    }),
  );
  assert.equal(replayAfterSwitch.checkpoint.lastBlock, 102n);
  assert.ok(replayAfterSwitch.error);
  assert.match(String(replayAfterSwitch.error), /lastBlock \+ 1/);

  const unprovenAfterSwitch = preserveCheckpointOnFailure(first.nextCheckpoint, () =>
    consumeStagedWindow({
      staging,
      chainId: 4663,
      from: 103n,
      to: 105n,
      checkpoint: first.nextCheckpoint,
      verificationHeaders: headersFor([...firstRecords, ...continued], 99),
    }),
  );
  assert.equal(unprovenAfterSwitch.checkpoint.lastBlock, 102n);
  assert.ok(unprovenAfterSwitch.error);
  assert.match(String(unprovenAfterSwitch.error), /receiptsPresent or independent verification/);

  const duplicateContinue = staging.write(accountB.records("switch-b", NEXT_WINDOW)[0]!);
  assert.equal(duplicateContinue.duplicate, true);
  assert.equal(staging.size(), 6);
  assert.equal(second.nextCheckpoint.lastBlock, 105n);
}

async function case4CredentialRotation() {
  const accountBefore = alchemyAccount(DISCOVERY, "cred-a");
  const accountAfter = alchemyAccount(DISCOVERY_ROTATED, "cred-b");
  const before = {
    DISCOVERY_RPC_URL: accountBefore.rpcUrl,
    PAIRFI_LIVE_RPC_URL: TRADING,
  };
  const after = {
    DISCOVERY_RPC_URL: accountAfter.rpcUrl,
    PAIRFI_LIVE_RPC_URL: TRADING,
  };
  assertTradingRpcIsolation(before);
  assertTradingRpcIsolation(after);
  assert.notEqual(accountBefore.rpcUrl, accountAfter.rpcUrl);
  const start = checkpoint();
  const firstRecords = accountBefore.records("rotate-a");
  const staging = new MemoryIngestStaging();
  stageAll(staging, firstRecords);
  const first = consumeStagedWindow({
    staging,
    chainId: 4663,
    from: 100n,
    to: 102n,
    checkpoint: start,
    verificationHeaders: headersFor(firstRecords),
  });
  assert.equal(first.nextCheckpoint.hash, hashFor(102));

  const rotatedRecords = accountAfter.records("rotate-b", NEXT_WINDOW);
  stageAll(staging, rotatedRecords);
  const duplicate = staging.write(accountBefore.records("rotate-a")[1]!);
  assert.equal(duplicate.duplicate, true);
  const second = consumeStagedWindow({
    staging,
    chainId: 4663,
    from: 103n,
    to: 105n,
    checkpoint: first.nextCheckpoint,
    verificationHeaders: headersFor([...firstRecords, ...rotatedRecords]),
  });
  assert.equal(second.records.every((record) => record.source === "alchemy-rpc"), true);
  assert.equal(second.nextCheckpoint.lastBlock, 105n);
  assert.equal(first.nextCheckpoint.lastBlock, 102n);
  assert.equal(start.hash, hashFor(99));
  assert.equal(after.PAIRFI_LIVE_RPC_URL, TRADING);
  assert.throws(() => assertTradingRpcIsolation({ DISCOVERY_RPC_URL: TRADING, PAIRFI_LIVE_RPC_URL: TRADING }), /isolated/);

  // Offline credential rotation only. Production writer entrypoints stay unwired.
  const skipped = preserveCheckpointOnFailure(first.nextCheckpoint, () =>
    consumeStagedWindow({
      staging,
      chainId: 4663,
      from: 104n,
      to: 105n,
      checkpoint: first.nextCheckpoint,
      verificationHeaders: headersFor([...firstRecords, ...rotatedRecords]),
    }),
  );
  assert.equal(skipped.checkpoint.lastBlock, 102n);
  assert.ok(skipped.error);
  assert.match(String(skipped.error), /lastBlock \+ 1/);

  const replayRotated = staging.write(accountAfter.records("rotate-b", NEXT_WINDOW)[2]!);
  assert.equal(replayRotated.duplicate, true);
  const replayBeforeRotation = staging.write(accountBefore.records("rotate-a")[0]!);
  assert.equal(replayBeforeRotation.duplicate, true);
  assert.equal(staging.size(), 6);
  assert.equal(second.nextCheckpoint.hash, hashFor(105));
}

async function case5CreditExhaustionAndBudget() {
  const budget = new DiscoveryIngestBudget(ALCHEMY_FREE_CU_PER_SECOND, 100);
  budget.charge("eth_getLogs");
  budget.charge("eth_getBlockByNumber");
  assert.throws(() => budget.charge("eth_getLogs", 2), (error: unknown) => {
    assert.ok(error instanceof DiscoveryIngestError);
    assert.equal(error.code, "budget-exhausted");
    return true;
  });
  const start = checkpoint();
  const preserved = preserveCheckpointOnFailure(start, () => {
    budget.charge("eth_getLogs");
  });
  assert.equal(preserved.checkpoint.lastBlock, 99n);
  assert.ok(preserved.error);
  assert.equal(discoveryGetLogsBlockLimit({ DISCOVERY_RPC_URL: "https://robinhood-mainnet.g.alchemy.com/v2/x" }), 10n);
  assert.equal(discoveryRpcCuPerSecond({}), ALCHEMY_FREE_CU_PER_SECOND);
  assert.equal(discoveryRpcCuPerSecond({ DISCOVERY_RPC_URL: "https://robinhood-mainnet.g.alchemy.com/v2/x" }), ALCHEMY_FREE_CU_PER_SECOND);
  assert.equal(discoveryRpcCuPerSecond({ DISCOVERY_RPC_URL: DISCOVERY }), ALCHEMY_FREE_CU_PER_SECOND);
  assert.equal(discoveryRpcCuPerSecond({ DISCOVERY_RPC_CU_PER_SECOND: "500" }), 500);
  assert.equal(alchemyFreeCuBudgetEnabled("https://robinhood-mainnet.g.alchemy.com/v2/x", {}), true);
}

async function case6CheckpointPreservationAndMissingDataRecovery() {
  const start = checkpoint();
  const records = alchemyRecords("recover");
  const staging = new MemoryIngestStaging();
  staging.write(records[0]!);
  staging.write(records[2]!);
  const failed = preserveCheckpointOnFailure(start, () =>
    consumeStagedWindow({
      staging,
      chainId: 4663,
      from: 100n,
      to: 102n,
      checkpoint: start,
      verificationHeaders: headersFor(records),
    }),
  );
  assert.equal(failed.checkpoint.lastBlock, 99n);
  assert.ok(failed.error);
  staging.write(records[1]!);
  const recovered = consumeStagedWindow({
    staging,
    chainId: 4663,
    from: 100n,
    to: 102n,
    checkpoint: start,
    verificationHeaders: headersFor(records),
  });
  assert.equal(recovered.nextCheckpoint.lastBlock, 102n);
  assert.equal(staging.lastDurableBlock(4663), 102n);

  const discontinuous = preserveCheckpointOnFailure({ lastBlock: 50n, safeBlock: 50n, hash: hashFor(50) }, () =>
    consumeStagedWindow({
      staging,
      chainId: 4663,
      from: 100n,
      to: 100n,
      checkpoint: { lastBlock: 50n, safeBlock: 50n, hash: hashFor(50) },
      verificationHeaders: headersFor(records),
    }),
  );
  assert.equal(discontinuous.checkpoint.lastBlock, 50n);
  assert.ok(discontinuous.error);
  assert.match(String(discontinuous.error), /lastBlock \+ 1/);
}

async function case7DuplicatePreventionDuringMigration() {
  const staging = new MemoryIngestStaging();
  const first = alchemyRecords("mig-1");
  const replay = alchemyRecords("mig-1");
  stageAll(staging, first);
  const duplicate = staging.write(replay[0]!);
  assert.equal(duplicate.duplicate, true);
  const migrated = quicknodeRecords("mig-2");
  stageAll(staging, migrated);
  assert.equal(staging.size(), 6);
  const alchemyWindow = staging.contiguous(4663, 100n, 102n, "alchemy-rpc");
  const quicknodeWindow = staging.contiguous(4663, 100n, 102n, "quicknode-block-receipts");
  assert.deepEqual(contentFingerprints(alchemyWindow), contentFingerprints(quicknodeWindow));
  const logs = alchemyWindow.flatMap((record) => record.logs.map((log) => `${log.transactionHash}:${log.logIndex}`));
  assert.equal(new Set(logs).size, logs.length);
}

async function case8EquivalentNormalizedDataAndProjectors() {
  const alchemy = alchemyRecords("eq-a");
  const quicknode = quicknodeRecords("eq-q");
  const goldsky = goldskyRecords("eq-g");
  const substreams = graphSubstreamsRecords("eq-s");
  const node = selfHostedRecords("eq-n");
  assert.equal(goldsky.every((record) => record.receiptsPresent), false);
  assert.deepEqual(contentFingerprints(alchemy), contentFingerprints(quicknode));
  assert.deepEqual(contentFingerprints(alchemy), contentFingerprints(goldsky));
  assert.deepEqual(contentFingerprints(alchemy), contentFingerprints(substreams));
  assert.deepEqual(contentFingerprints(alchemy), contentFingerprints(node));
  assert.notDeepEqual(fingerprints(alchemy), fingerprints(goldsky));
  const projected = projectorFingerprint(alchemy);
  assert.equal(projectorFingerprint(quicknode), projected);
  assert.equal(projectorFingerprint(goldsky), projected);
  assert.equal(projectorFingerprint(substreams), projected);
  assert.equal(projectorFingerprint(node), projected);
  assert.match(projected, /"pair":"0x00000000000000000000000000000000000000b1"/i);
}

async function case9CapabilityMismatchAndFailClosed() {
  assert.equal(discoveryGetLogsBlockLimit({}), null);
  assert.equal(
    discoveryGetLogsBlockLimit({ DISCOVERY_RPC_PROVIDER: "quicknode" }),
    ALCHEMY_FREE_GETLOGS_BLOCKS,
  );
  const alternative = resolveAllCapabilityRoutes({
    DISCOVERY_INGEST_PROFILE: "alternative-provider",
    DISCOVERY_RPC_URL: DISCOVERY,
  });
  assert.equal(alternative.stateVerification.status, "fallback");
  assert.equal(alternative.tokenMetadata.status, "fallback");
  assert.equal(alternative.stateVerification.status === "fallback" && alternative.stateVerification.provider !== "alchemy-rpc", true);
  assert.equal(alternative.tokenMetadata.status === "fallback" && alternative.tokenMetadata.provider !== "alchemy-rpc", true);
  assert.equal(alternative.liveIngestion.status, "unavailable");
  const goldskyLive = resolveCapabilityRoute("liveIngestion", {
    DISCOVERY_INGEST_PROFILE: "alternative-provider",
    DISCOVERY_INGEST_LIVE_PROVIDER: "goldsky-raw-blocks-logs",
  });
  assert.equal(goldskyLive.status, "unavailable");
  const quicknodeLive = resolveCapabilityRoute("liveIngestion", {
    DISCOVERY_INGEST_PROFILE: "multi-provider",
  });
  assert.equal(quicknodeLive.status, "unavailable");
  const selfHostedEnv = {
    DISCOVERY_INGEST_PROFILE: "self-hosted",
    DISCOVERY_RPC_URL: DISCOVERY,
  };
  const selfHostedHistorical = resolveCapabilityRoute("historicalIngestion", selfHostedEnv);
  const selfHostedMetadata = resolveCapabilityRoute("tokenMetadata", selfHostedEnv);
  const selfHostedContracts = resolveCapabilityRoute("contractIdentification", selfHostedEnv);
  assert.equal(selfHostedHistorical.status, "unavailable");
  assert.equal(selfHostedMetadata.status, "unavailable");
  assert.equal(selfHostedContracts.status, "unavailable");
  const selfHostedConfigured = resolveCapabilityRoute("tokenMetadata", {
    ...selfHostedEnv,
    DISCOVERY_SELF_HOSTED_NODE_URL: "https://self-hosted-node.example.invalid/rpc",
  });
  assert.equal(selfHostedConfigured.status, "fallback");
  const missingVerify = resolveCapabilityRoute("stateVerification", {
    DISCOVERY_INGEST_PROFILE: "alternative-provider",
  });
  assert.equal(missingVerify.status, "unavailable");

  const goldskyStateEnv = {
    DISCOVERY_INGEST_PROFILE: "alternative-provider",
    DISCOVERY_INGEST_STATE_PROVIDER: "goldsky-raw-blocks-logs",
    DISCOVERY_RPC_URL: DISCOVERY,
  };
  const goldskyStateRouting = resolveIngestRouting(goldskyStateEnv);
  assert.equal(goldskyStateRouting.stateVerification, "goldsky-raw-blocks-logs");
  const goldskyStateFallback = resolveCapabilityRoute("stateVerification", goldskyStateEnv, goldskyStateRouting);
  assert.equal(goldskyStateFallback.status, "fallback");
  assert.equal(
    goldskyStateFallback.status === "fallback" && goldskyStateFallback.provider !== "goldsky-raw-blocks-logs",
    true,
  );
  assert.equal(configuredVerificationProvider(goldskyStateEnv, goldskyStateRouting) !== "goldsky-raw-blocks-logs", true);
  const goldskyMetadataFallback = resolveCapabilityRoute("tokenMetadata", {
    ...goldskyStateEnv,
    DISCOVERY_INGEST_METADATA_PROVIDER: "goldsky-raw-blocks-logs",
  });
  assert.equal(goldskyMetadataFallback.status, "fallback");
  assert.equal(
    goldskyMetadataFallback.status === "fallback" && goldskyMetadataFallback.provider !== "goldsky-raw-blocks-logs",
    true,
  );
  const goldskyStateNoRpc = resolveCapabilityRoute("stateVerification", {
    DISCOVERY_INGEST_PROFILE: "alternative-provider",
    DISCOVERY_INGEST_STATE_PROVIDER: "goldsky-raw-blocks-logs",
  });
  assert.equal(goldskyStateNoRpc.status, "unavailable");

  assert.throws(
    () =>
      normalizeGoldskyRawBlocksAndLogs({
        blocks: [],
        logs: [],
        deliveryId: "logs-only",
        observedAt: OBSERVED,
      }),
    /Raw Blocks/,
  );
  const unprovenGoldsky = goldskyRecords("unproven");
  assert.equal(unprovenGoldsky.every((record) => record.receiptsPresent), false);
  const emptyReceiptGoldsky = goldskyRecords("empty-receipts", WINDOW, []);
  assert.equal(emptyReceiptGoldsky.every((record) => record.receiptsPresent), false);
  const dummyReceiptGoldsky = goldskyRecords("dummy-receipts", WINDOW, [{}]);
  assert.equal(dummyReceiptGoldsky.every((record) => record.receiptsPresent), false);
  const provenLogsOnlyWindow: FixtureBlock[] = [
    { number: 100, logs: [pairCreated] },
    { number: 101, logs: [swap] },
  ];
  const provenReceiptGoldsky = goldskyRecords("proven-receipts", provenLogsOnlyWindow, matchingGoldskyReceipts(provenLogsOnlyWindow));
  assert.equal(provenReceiptGoldsky.every((record) => record.receiptsPresent), true);
  const provenReceiptStaging = new MemoryIngestStaging();
  stageAll(provenReceiptStaging, provenReceiptGoldsky);
  const provenReceiptConsumed = consumeStagedWindow({
    staging: provenReceiptStaging,
    chainId: 4663,
    from: 100n,
    to: 101n,
    checkpoint: checkpoint(),
    verificationHeaders: headersFor(provenReceiptGoldsky),
  });
  assert.equal(provenReceiptConsumed.nextCheckpoint.lastBlock, 101n);
  assert.equal(provenReceiptConsumed.completeness.receiptsPresent, true);
  const goldskyStaging = new MemoryIngestStaging();
  stageAll(goldskyStaging, unprovenGoldsky);
  assert.throws(
    () =>
      consumeStagedWindow({
        staging: goldskyStaging,
        chainId: 4663,
        from: 100n,
        to: 102n,
        checkpoint: checkpoint(),
        verificationHeaders: headersFor(unprovenGoldsky),
      }),
    /receiptsPresent or independent verification/,
  );
  const emptyReceiptStaging = new MemoryIngestStaging();
  stageAll(emptyReceiptStaging, emptyReceiptGoldsky);
  assert.throws(
    () =>
      consumeStagedWindow({
        staging: emptyReceiptStaging,
        chainId: 4663,
        from: 100n,
        to: 102n,
        checkpoint: checkpoint(),
        verificationHeaders: headersFor(emptyReceiptGoldsky),
      }),
    /receiptsPresent or independent verification/,
  );
  const dummyReceiptStaging = new MemoryIngestStaging();
  stageAll(dummyReceiptStaging, dummyReceiptGoldsky);
  assert.throws(
    () =>
      consumeStagedWindow({
        staging: dummyReceiptStaging,
        chainId: 4663,
        from: 100n,
        to: 102n,
        checkpoint: checkpoint(),
        verificationHeaders: headersFor(dummyReceiptGoldsky),
      }),
    /receiptsPresent or independent verification/,
  );
  const verifiedGoldsky = consumeStagedWindow({
    staging: goldskyStaging,
    chainId: 4663,
    from: 100n,
    to: 102n,
    checkpoint: checkpoint(),
    verificationHeaders: headersFor(unprovenGoldsky),
    independent: alchemyRecords("goldsky-ind"),
  });
  assert.equal(verifiedGoldsky.completeness.independentSourceMatch, true);
  assert.equal(verifiedGoldsky.nextCheckpoint.lastBlock, 102n);
  assert.throws(
    () =>
      normalizeAlchemyRpcWindow({
        chainId: 1,
        blocks: [],
        logs: [],
        receiptsPresent: true,
        deliveryId: "wrong-chain",
        observedAt: OBSERVED,
      }),
    /chain 1/,
  );
  assert.throws(() => adapterCanonicalWriteGuard(), /sole canonical mutator/);
}

async function case10ReorgsAndIndependentCompleteness() {
  const records = alchemyRecords("reorg");
  const headers = headersFor(records);
  const ok = verifyNormalizedWindow({
    records,
    verificationHeaders: headers,
    previous: { number: 99n, hash: hashFor(99), parentHash: hashFor(98) },
    independent: quicknodeRecords("reorg-ind"),
  });
  assert.equal(ok.parentLinked, true);
  assert.equal(ok.independentSourceMatch, true);
  const substreams = graphSubstreamsRecords("reorg-ss");
  assert.deepEqual(contentFingerprints(records), contentFingerprints(substreams));
  const shallow = detectReorg({
    stored: { number: 102n, hash: hashFor(102), parentHash: hashFor(101) },
    observed: { number: 102n, hash: hashFor(202), parentHash: hashFor(101) },
    depth: 2n,
  });
  assert.equal(shallow.reorg, true);
  assert.equal(shallow.refuse, false);
  const deep = detectReorg({
    stored: { number: 102n, hash: hashFor(102), parentHash: hashFor(101) },
    observed: { number: 102n, hash: hashFor(202), parentHash: hashFor(101) },
    depth: 65n,
  });
  assert.equal(deep.refuse, true);
  const mismatched = records.map((record, index) =>
    index === 2 ? { ...record, hash: hashFor(999), logs: record.logs.map((log) => ({ ...log, blockHash: hashFor(999) })) } : record,
  );
  assert.throws(
    () =>
      verifyNormalizedWindow({
        records: mismatched,
        verificationHeaders: headers,
        previous: { number: 99n, hash: hashFor(99), parentHash: hashFor(98) },
      }),
    /verification RPC/,
  );
}

async function case11QuotaThresholdsResetsExpiryAndConcurrency() {
  const alchemy = documentedFreeQuotaPolicies().find((policy) => policy.provider === "alchemy-rpc")!;
  const ledger = new ProviderQuotaLedger("discovery", { ...alchemy, hardLimit: 100, uncertaintyBps: 0 }, new Date("2026-12-01T00:00:00.000Z"));
  const first = ledger.reserve({ amount: 70, priority: "P2", domain: "discovery", now: new Date("2026-12-01T00:00:00.000Z") });
  ledger.commit(first.id);
  assert.equal(ledger.snapshot(new Date("2026-12-01T00:00:00.000Z")).band, "reduce-low-priority");
  assert.throws(
    () => ledger.reserve({ amount: 1, priority: "P4", domain: "discovery", now: new Date("2026-12-01T00:00:00.000Z") }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "priority-throttled",
  );
  const essential = ledger.reserve({ amount: 15, priority: "P1", domain: "discovery", now: new Date("2026-12-01T00:00:00.000Z") });
  ledger.commit(essential.id);
  assert.equal(ledger.snapshot(new Date("2026-12-01T00:00:00.000Z")).band, "reserve-essential");
  assert.throws(
    () => ledger.reserve({ amount: 1, priority: "P2", domain: "discovery", now: new Date("2026-12-01T00:00:00.000Z") }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "priority-throttled",
  );
  const cutoff = ledger.reserve({ amount: 15, priority: "P0", domain: "discovery", now: new Date("2026-12-01T00:00:00.000Z") });
  ledger.commit(cutoff.id);
  assert.equal(ledger.snapshot(new Date("2026-12-01T00:00:00.000Z")).band, "hard-cutoff");
  assert.throws(
    () => ledger.reserve({ amount: 1, priority: "P0", domain: "discovery", now: new Date("2026-12-01T00:00:00.000Z") }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "budget-exhausted",
  );
  const reset = ledger.snapshot(new Date("2027-01-01T00:00:00.000Z"));
  assert.equal(reset.used, 0);
  assert.equal(reset.band, "normal");

  const expiring = new ProviderQuotaLedger(
    "discovery",
    { ...alchemy, hardLimit: 100, creditExpiresAt: "2026-12-15T00:00:00.000Z", monthlyReset: false },
    new Date("2026-12-01T00:00:00.000Z"),
  );
  assert.throws(
    () => expiring.reserve({ amount: 1, priority: "P0", domain: "discovery", now: new Date("2026-12-15T00:00:00.000Z") }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "credit-expired",
  );

  const concurrent = new ProviderQuotaLedger(
    "discovery",
    { ...alchemy, hardLimit: 100, maxConcurrentWorkers: 1, uncertaintyBps: 0 },
    new Date("2026-12-01T00:00:00.000Z"),
  );
  const inflight = concurrent.reserve({ amount: 10, priority: "P1", domain: "discovery" });
  assert.throws(
    () => concurrent.reserve({ amount: 10, priority: "P1", domain: "discovery" }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "concurrency-limit",
  );
  concurrent.release(inflight.id);
  const restarted = concurrent.reserve({ amount: 10, priority: "P1", domain: "discovery" });
  concurrent.commit(restarted.id);
  concurrent.recoverAfterRestart({ used: 10, period: "2026-12" });
  assert.equal(concurrent.used, 10);
  concurrent.applyProviderReport(40);
  assert.equal(concurrent.used, 40);
  concurrent.applyProviderReport(12);
  assert.equal(concurrent.used, 40);

  const streams = new ProviderQuotaLedger(
    "discovery",
    {
      ...documentedFreeQuotaPolicies().find((policy) => policy.provider === "graph-substreams" && policy.unit === "processed-blocks")!,
      hardLimit: 100,
      uncertaintyBps: 0,
    },
  );
  const streamA = streams.reserve({ amount: 1, priority: "P2", domain: "discovery", workers: 2, streams: 1 });
  const streamB = streams.reserve({ amount: 1, priority: "P2", domain: "discovery", workers: 2, streams: 1 });
  assert.equal(streams.snapshot().streams, 2);
  assert.throws(
    () => streams.reserve({ amount: 1, priority: "P2", domain: "discovery", streams: 1 }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "concurrency-limit",
  );
  streams.commit(streamA.id);
  streams.release(streamB.id);
  assert.equal(streams.snapshot().streams, 0);
  assert.equal(streams.snapshot().workers, 0);
  const overage = streams.reserve({ amount: 1, priority: "P0", domain: "discovery" });
  assert.throws(
    () => streams.commit(overage.id, 200),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "budget-exhausted",
  );
  streams.release(overage.id);
  const concurrentCutoff = new ProviderQuotaLedger("discovery", { ...alchemy, hardLimit: 100, uncertaintyBps: 0 });
  const holdA = concurrentCutoff.reserve({ amount: 50, priority: "P0", domain: "discovery" });
  const holdB = concurrentCutoff.reserve({ amount: 50, priority: "P0", domain: "discovery" });
  assert.throws(
    () => concurrentCutoff.commit(holdA.id, 60),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "budget-exhausted",
  );
  concurrentCutoff.release(holdA.id);
  concurrentCutoff.release(holdB.id);

  const unestablished = new ProviderQuotaLedger(
    "discovery",
    documentedFreeQuotaPolicies().find((policy) => policy.provider === "quicknode-block-receipts")!,
  );
  assert.throws(
    () => unestablished.reserve({ amount: 1, priority: "P0", domain: "discovery" }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "hard-limit-unestablished",
  );
  assert.throws(() => refuseUnauthorizedOverageWorkarounds("public-rpc-fallback"), /workaround/);
}

async function case12IsolatedDiscoveryAndTradingBudgets() {
  const alchemy = documentedFreeQuotaPolicies().find((policy) => policy.provider === "alchemy-rpc")!;
  const discovery = new ProviderQuotaLedger("discovery", { ...alchemy, hardLimit: 50, uncertaintyBps: 0 });
  const trading = new ProviderQuotaLedger("trading", { ...alchemy, hardLimit: 50, uncertaintyBps: 0 });
  const reserved = discovery.reserve({ amount: 10, priority: "P0", domain: "discovery" });
  discovery.commit(reserved.id);
  assert.throws(
    () => discovery.reserve({ amount: 1, priority: "P0", domain: "trading" }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "budget-domain-mismatch",
  );
  const tradingReserved = trading.reserve({ amount: 10, priority: "P0", domain: "trading" });
  trading.commit(tradingReserved.id);
  assert.equal(discovery.used, 10);
  assert.equal(trading.used, 10);
}

async function case13HealthFailoverAndDisconnect() {
  const health = new IngestProviderHealthTracker(["alchemy-rpc", "quicknode-block-receipts", "graph-substreams"]);
  health.recordSuccess("alchemy-rpc", OBSERVED);
  health.recordFailure("quicknode-block-receipts", OBSERVED, "provider-error", "fixture disconnect");
  health.recordFailure("quicknode-block-receipts", OBSERVED, "provider-error", "fixture disconnect");
  health.recordFailure("quicknode-block-receipts", OBSERVED, "provider-error", "fixture disconnect");
  assert.equal(health.get("quicknode-block-receipts").status, "disconnected");
  const alchemy = documentedFreeQuotaPolicies().find((policy) => policy.provider === "alchemy-rpc")!;
  const quicknode = documentedFreeQuotaPolicies().find((policy) => policy.provider === "quicknode-block-receipts")!;
  const selected = selectEligibleProvider({
    capability: "historicalIngestion",
    priority: "P2",
    health,
    env: { DISCOVERY_INGEST_PROFILE: "multi-provider", DISCOVERY_RPC_URL: DISCOVERY },
    candidates: [
      { provider: "quicknode-block-receipts", quota: new ProviderQuotaLedger("discovery", { ...quicknode, hardLimit: 100 }) },
      { provider: "alchemy-rpc", quota: new ProviderQuotaLedger("discovery", alchemy) },
    ],
  });
  assert.equal(selected, "alchemy-rpc");
  health.recordSuccess("graph-substreams", OBSERVED);
  assert.throws(
    () =>
      selectEligibleProvider({
        capability: "stateVerification",
        priority: "P0",
        health,
        env: {
          DISCOVERY_INGEST_PROFILE: "alternative-provider",
          DISCOVERY_RPC_URL: DISCOVERY,
        },
        candidates: [
          {
            provider: "graph-substreams",
            quota: new ProviderQuotaLedger(
              "discovery",
              documentedFreeQuotaPolicies().find((policy) => policy.provider === "graph-substreams" && policy.unit === "processed-blocks")!,
            ),
          },
        ],
      }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "no-eligible-provider",
  );
  const start = checkpoint();
  const preserved = preserveCheckpointOnFailover(start, () => {
    throw new DiscoveryIngestError("provider-error", "disconnected");
  });
  assert.equal(preserved.checkpoint.lastBlock, 99n);
  assert.ok(preserved.error);
}

async function case14CoverageFreshnessAndFailClosedDownstream() {
  const coverage = new HistoricalCoverageLedger();
  coverage.advanceHistoricalCursor({ lastBlock: 102n, hash: hashFor(102) });
  coverage.advanceNearHeadCursor({ lastBlock: 200n, hash: hashFor(200) });
  coverage.markComplete(100n, 101n);
  coverage.recordGap(102n, 102n);
  const report = coverage.report({
    nowMs: Date.parse(OBSERVED),
    lastObservedMs: Date.parse(OBSERVED),
    staleAfterMs: 60_000,
    requiredFrom: 100n,
    requiredTo: 102n,
  });
  assert.equal(report.cursorAdvanced, true);
  assert.equal(report.completeCoverage, false);
  assert.equal(report.freshness, "gap");
  assert.equal(coverage.historical?.lastBlock, 102n);
  assert.equal(coverage.nearHead?.lastBlock, 200n);
  assert.throws(() => failClosedIfCoverageUnavailable(report, "terminal"), /fails closed/);
  assert.throws(() => coverage.markComplete(102n, 102n), /cannot hide a recorded gap/);
  coverage.recoverGap(102n, 102n);
  assert.equal(coverage.gaps().length, 0);
  assert.equal(coverage.covers(100n, 102n), true);
  const stale = coverage.report({
    nowMs: Date.parse(OBSERVED) + 120_000,
    lastObservedMs: Date.parse(OBSERVED),
    staleAfterMs: 60_000,
    requiredFrom: 100n,
    requiredTo: 101n,
  });
  assert.equal(stale.freshness, "stale");
}

async function case15SchedulerPauseAndSubstreamsFailClosed() {
  const health = new IngestProviderHealthTracker(["alchemy-rpc", "graph-substreams"]);
  health.recordSuccess("alchemy-rpc", OBSERVED);
  const alchemy = documentedFreeQuotaPolicies().find((policy) => policy.provider === "alchemy-rpc")!;
  const quota = new ProviderQuotaLedger("discovery", { ...alchemy, hardLimit: 100, uncertaintyBps: 0 });
  const reserved = quota.reserve({ amount: 100, priority: "P0", domain: "discovery" });
  quota.commit(reserved.id);
  const coverage = new HistoricalCoverageLedger();
  const paused = scheduleIngestWork({
    work: { kind: "historical", priority: "P2", from: 100n, to: 102n },
    provider: "alchemy-rpc",
    quota,
    health,
    checkpoint: checkpoint(),
    coverage,
  });
  assert.equal(paused.status, "paused");
  assert.equal(paused.status === "paused" && paused.checkpoint.lastBlock, 99n);
  assert.equal(coverage.gaps().length, 1);
  coverage.recoverGap(100n, 102n);
  assert.equal(coverage.covers(100n, 102n), true);

  const live = resolveCapabilityRoute("liveIngestion", {
    DISCOVERY_INGEST_PROFILE: "alternative-provider",
    DISCOVERY_INGEST_LIVE_PROVIDER: "graph-substreams",
  });
  assert.equal(live.status, "unavailable");
  const historical = resolveCapabilityRoute("historicalIngestion", {
    DISCOVERY_INGEST_PROFILE: "alternative-provider",
    DISCOVERY_INGEST_HISTORICAL_PROVIDER: "graph-substreams",
  });
  assert.equal(historical.status, "unavailable");
  assert.throws(() => refuseUnauthorizedSubstreamsActivation("hosted sink"), /unauthorized/);
  assert.throws(
    () =>
      normalizeGraphSubstreamsWindow({
        blocks: [],
        deliveryId: "empty",
        observedAt: OBSERVED,
        liveStream: true,
      }),
    /unauthorized/,
  );
  const unproven = graphSubstreamsRecords("ss-unproven", WINDOW, false);
  assert.equal(unproven.every((record) => record.receiptsPresent), false);
  const dummyReceipts = normalizeGraphSubstreamsWindow({
    blocks: [
      {
        number: 100,
        hash: hashFor(100),
        parentHash: hashFor(99),
        timestamp: 1_700_000_100,
        logs: [
          {
            ...pairCreated,
            logIndex: 0,
            transactionHash: txFor(100),
            blockNumber: 100,
            blockHash: hashFor(100),
          },
        ],
        receipts: [
          {
            transactionHash: txFor(100),
            logs: [
              {
                ...pairCreated,
                data: "0xdead",
                logIndex: 0,
                transactionHash: txFor(100),
                blockNumber: 100,
                blockHash: hashFor(100),
              },
            ],
          },
        ],
      },
    ],
    deliveryId: "ss-dummy",
    observedAt: OBSERVED,
  });
  assert.equal(dummyReceipts[0]?.receiptsPresent, false);
  assert.throws(
    () =>
      normalizeGraphSubstreamsWindow({
        blocks: [{ number: 100, hash: hashFor(100), parentHash: hashFor(99), timestamp: 1, logs: undefined as unknown as [] }],
        deliveryId: "missing-logs",
        observedAt: OBSERVED,
      }),
    /missing required/,
  );
  const staging = new MemoryIngestStaging();
  for (const record of unproven) staging.write(record);
  assert.throws(
    () =>
      consumeStagedWindow({
        staging,
        chainId: 4663,
        from: 100n,
        to: 102n,
        checkpoint: checkpoint(),
        verificationHeaders: headersFor(unproven),
      }),
    /receiptsPresent or independent verification/,
  );
  const proven = graphSubstreamsRecords("ss-proven");
  const provenStaging = new MemoryIngestStaging();
  for (const record of proven) provenStaging.write(record);
  const consumed = consumeStagedWindow({
    staging: provenStaging,
    chainId: 4663,
    from: 100n,
    to: 102n,
    checkpoint: checkpoint(),
    verificationHeaders: headersFor(proven),
    independent: alchemyRecords("ss-ind"),
  });
  assert.equal(consumed.nextCheckpoint.lastBlock, 102n);
  assert.deepEqual(contentFingerprints(proven), contentFingerprints(alchemyRecords("ss-cmp")));
}

async function case16OutOfOrderDuplicateAndMissingBlocks() {
  const records = alchemyRecords("ooo");
  const staging = new MemoryIngestStaging();
  staging.write(records[2]!);
  staging.write(records[0]!);
  const duplicate = staging.write(records[0]!);
  assert.equal(duplicate.duplicate, true);
  const missing = preserveCheckpointOnFailure(checkpoint(), () =>
    consumeStagedWindow({
      staging,
      chainId: 4663,
      from: 100n,
      to: 102n,
      checkpoint: checkpoint(),
      verificationHeaders: headersFor(records),
    }),
  );
  assert.equal(missing.checkpoint.lastBlock, 99n);
  assert.ok(missing.error);
  staging.write(records[1]!);
  const recovered = consumeStagedWindow({
    staging,
    chainId: 4663,
    from: 100n,
    to: 102n,
    checkpoint: checkpoint(),
    verificationHeaders: headersFor(records),
  });
  assert.equal(recovered.nextCheckpoint.lastBlock, 102n);
  assert.throws(
    () =>
      normalizeGraphSubstreamsWindow({
        blocks: [{ number: 100, hash: hashFor(100), parentHash: hashFor(99), timestamp: 1, logs: [] }].map((block) => ({
          ...block,
          hash: "",
        })),
        deliveryId: "incomplete",
        observedAt: OBSERVED,
      }),
    /incomplete|malformed|missing required/,
  );
  assert.throws(
    () =>
      normalizeGraphSubstreamsWindow({
        blocks: [
          { number: 100, hash: hashFor(100), parentHash: hashFor(99), timestamp: 1, logs: [] },
          { number: 102, hash: hashFor(102), parentHash: hashFor(101), timestamp: 2, logs: [] },
        ],
        deliveryId: "gap-window",
        observedAt: OBSERVED,
      }),
    /contiguous and parent-linked/,
  );
}

async function case17AlchemyOnlyAndMultiProviderUnchanged() {
  const alchemyOnly = resolveIngestRouting({ DISCOVERY_INGEST_PROFILE: "alchemy-only" });
  assert.deepEqual(Object.values(alchemyOnly), ["alchemy-rpc", "alchemy-rpc", "alchemy-rpc", "alchemy-rpc", "alchemy-rpc"]);
  const multi = resolveIngestRouting({ DISCOVERY_INGEST_PROFILE: "multi-provider" });
  assert.equal(multi.historicalIngestion, "alchemy-rpc");
  assert.equal(multi.liveIngestion, "quicknode-block-receipts");
  assert.throws(
    () => resolveIngestRouting({ DISCOVERY_INGEST_PROFILE: "alchemy-only", DISCOVERY_INGEST_LIVE_PROVIDER: "graph-substreams" }),
    /alchemy-only/,
  );
  assert.throws(
    () => resolveIngestRouting({ DISCOVERY_INGEST_PROFILE: "alchemy-only", DISCOVERY_INGEST_LIVE_PROVIDER: "validation-cloud-rpc" }),
    /alchemy-only/,
  );
}

function rpcWindow(sourceRecords: (input: {
  blocks: Array<{ number: number; hash: string; parentHash: string; timestamp: number; transactions?: Array<{ hash: string; from: string; to?: string | null }> }>;
  logs: Array<typeof pairCreated & { logIndex: number; transactionHash: string; blockNumber: number; blockHash: string }>;
  receiptsPresent: boolean;
  deliveryId: string;
  observedAt: string;
}) => NormalizedBlockRecord[], delivery: string): NormalizedBlockRecord[] {
  return sourceRecords({
    blocks: WINDOW.map((block) => ({
      number: block.number,
      hash: hashFor(block.number),
      parentHash: hashFor(block.number - 1),
      timestamp: 1_700_000_000 + block.number,
      transactions: block.logs.map((_, index) => ({ hash: txFor(block.number + index), from: SENDER, to: PAIR })),
    })),
    logs: WINDOW.flatMap((block) =>
      block.logs.map((log, index) => ({
        ...log,
        logIndex: index,
        transactionHash: txFor(block.number + index),
        blockNumber: block.number,
        blockHash: hashFor(block.number),
      })),
    ),
    receiptsPresent: true,
    deliveryId: delivery,
    observedAt: OBSERVED,
  });
}

async function case18NewProviderFixturesAndFailClosedRoutes() {
  const alchemy = alchemyRecords("eq-new");
  const drpc = rpcWindow(normalizeDrpcRpcWindow, "drpc");
  const validation = rpcWindow(normalizeValidationCloudRpcWindow, "vc");
  const chainstack = rpcWindow(normalizeChainstackRpcWindow, "cs");
  const pinaxRpc = rpcWindow(normalizePinaxRpcWindow, "pinax-rpc");
  assert.deepEqual(contentFingerprints(alchemy), contentFingerprints(drpc));
  assert.deepEqual(contentFingerprints(alchemy), contentFingerprints(validation));
  assert.deepEqual(contentFingerprints(alchemy), contentFingerprints(chainstack));
  assert.deepEqual(contentFingerprints(alchemy), contentFingerprints(pinaxRpc));
  const pinaxSubstreams = normalizePinaxSubstreamsWindow({
    blocks: WINDOW.map((block) => ({
      number: block.number,
      hash: hashFor(block.number),
      parentHash: hashFor(block.number - 1),
      timestamp: 1_700_000_000 + block.number,
      logs: block.logs.map((log, index) => ({
        ...log,
        logIndex: index,
        transactionHash: txFor(block.number + index),
        blockNumber: block.number,
        blockHash: hashFor(block.number),
      })),
    })),
    deliveryId: "pinax-ss",
    observedAt: OBSERVED,
  });
  assert.deepEqual(contentFingerprints(alchemy), contentFingerprints(pinaxSubstreams));
  assert.throws(() => normalizePinaxSubstreamsWindow({ blocks: [], deliveryId: "sep", observedAt: OBSERVED, network: "robinhood-sepolia" }), /Sepolia/);
  for (const provider of ["drpc-rpc", "validation-cloud-rpc", "chainstack-rpc", "pinax-rpc"] as const) {
    for (const capability of ["historicalIngestion", "liveIngestion", "contractIdentification", "stateVerification", "tokenMetadata"] as const) {
      const route = resolveCapabilityRoute(capability, {
        DISCOVERY_INGEST_PROFILE: "alternative-provider",
        DISCOVERY_INGEST_HISTORICAL_PROVIDER: provider,
        DISCOVERY_INGEST_LIVE_PROVIDER: provider,
        DISCOVERY_INGEST_CONTRACT_PROVIDER: provider,
        DISCOVERY_INGEST_STATE_PROVIDER: provider,
        DISCOVERY_INGEST_METADATA_PROVIDER: provider,
      });
      assert.equal(route.status, "unavailable");
    }
  }
  const pinaxLive = resolveCapabilityRoute("liveIngestion", {
    DISCOVERY_INGEST_PROFILE: "alternative-provider",
    DISCOVERY_INGEST_LIVE_PROVIDER: "pinax-substreams",
  });
  assert.equal(pinaxLive.status, "unavailable");
}

async function case19ProviderSpecificQuotaUnitsAreNotInterchangeable() {
  const drpc = new ProviderQuotaLedger(
    "discovery",
    documentedFreeQuotaPolicies().find((policy) => policy.provider === "drpc-rpc")!,
  );
  const chainstack = new ProviderQuotaLedger(
    "discovery",
    documentedFreeQuotaPolicies().find((policy) => policy.provider === "chainstack-rpc")!,
  );
  const documentedPinax = documentedFreeQuotaPolicies().filter((policy) => policy.unit === "usd-micro");
  assert.equal(documentedPinax.length, 1);
  assert.equal(documentedPinax[0]?.hardLimit, 25_000_000);
  assert.throws(
    () => quotaPolicyForProvider("pinax-rpc"),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "shared-allowance-required",
  );
  assert.throws(
    () => quotaPolicyForProvider("pinax-substreams"),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "shared-allowance-required",
  );
  assert.throws(
    () => new ProviderQuotaLedger("discovery", pinaxSharedAllowancePolicy()),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "shared-allowance-required",
  );
  assert.throws(
    () => new ProviderQuotaLedger("discovery", pinaxSharedAllowancePolicy("pinax-substreams")),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "shared-allowance-required",
  );
  assert.throws(
    () => new PinaxSharedQuotaLedger(),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "shared-allowance-required",
  );
  resetPinaxSharedQuotaLedgersForTests();
  const sharedPinax = sharedPinaxQuotaLedger();
  assert.equal(sharedPinaxQuotaLedger(), sharedPinax);
  const rpcHold = sharedPinax.reserveRpc(1, "P0");
  sharedPinax.ledger.commit(rpcHold.id);
  const blockHold = sharedPinax.reserveProcessedBlocks(1, "P0");
  sharedPinax.ledger.commit(blockHold.id);
  assert.equal(sharedPinax.ledger.used, 8);
  assert.equal(sharedPinaxQuotaLedger().ledger.used, 8);
  const drpcHold = drpc.reserve({ amount: 20, priority: "P0", domain: "discovery" });
  drpc.commit(drpcHold.id);
  const chainHold = chainstack.reserve({ amount: 1, priority: "P0", domain: "discovery" });
  chainstack.commit(chainHold.id);
  assert.equal(drpc.snapshot().unit, "compute-units");
  assert.equal(chainstack.snapshot().unit, "request-units");
  assert.equal(sharedPinax.ledger.snapshot().unit, "usd-micro");
  assert.equal(drpc.used, 20);
  assert.equal(chainstack.used, 1);
  assert.equal(sharedPinax.ledger.used, 8);
  assert.equal(pinaxUsdMicroForProcessedBlocks(1), 2);
  const quicknode = new ProviderQuotaLedger(
    "discovery",
    documentedFreeQuotaPolicies().find((policy) => policy.provider === "quicknode-block-receipts")!,
  );
  assert.throws(
    () => quicknode.reserve({ amount: 1, priority: "P0", domain: "discovery" }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "hard-limit-unestablished",
  );
  const goldsky = new ProviderQuotaLedger(
    "discovery",
    documentedFreeQuotaPolicies().find((policy) => policy.provider === "goldsky-raw-blocks-logs")!,
  );
  assert.throws(
    () => goldsky.reserve({ amount: 1, priority: "P0", domain: "discovery" }),
    (error: unknown) => error instanceof DiscoveryIngestError && error.code === "hard-limit-unestablished",
  );
}

async function case21AlchemyOnlyAndMultiProviderIdenticalOutputs() {
  const alchemyOnly = alchemyRecords("profile-alchemy");
  const alchemyStaging = new MemoryIngestStaging();
  stageAll(alchemyStaging, alchemyOnly);
  const alchemyConsumed = consumeStagedWindow({
    staging: alchemyStaging,
    chainId: 4663,
    from: 100n,
    to: 102n,
    checkpoint: checkpoint(),
    verificationHeaders: headersFor(alchemyOnly),
  });

  const multiHistorical = alchemyRecords("profile-multi");
  const multiLive = quicknodeRecords("profile-live");
  const multiStaging = new MemoryIngestStaging();
  stageAll(multiStaging, multiHistorical);
  for (const record of multiLive) multiStaging.write(record);
  const multiConsumed = consumeStagedWindow({
    staging: multiStaging,
    chainId: 4663,
    from: 100n,
    to: 102n,
    checkpoint: checkpoint(),
    verificationHeaders: headersFor(multiHistorical),
    independent: multiLive,
  });
  assert.deepEqual(contentFingerprints(alchemyConsumed.records), contentFingerprints(multiConsumed.records));
  assert.equal(alchemyConsumed.nextCheckpoint.hash, multiConsumed.nextCheckpoint.hash);
  assert.equal(alchemyConsumed.projector, multiConsumed.projector);

  const preserved = preserveCheckpointOnFailover(alchemyConsumed.nextCheckpoint, () => {
    throw new Error("provider failed");
  });
  assert.equal(preserved.checkpoint.hash, alchemyConsumed.nextCheckpoint.hash);
  assert.equal(preserved.checkpoint.lastBlock, 102n);

  const health = defaultIngestHealthTracker();
  for (const provider of ["drpc-rpc", "validation-cloud-rpc", "chainstack-rpc", "pinax-rpc", "pinax-substreams"] as const) {
    assert.equal(health.get(provider).status, "unknown");
    assert.equal(health.eligible(provider), false);
  }
}

async function case20StagingFlagsRemainOff() {
  assert.equal(INGEST_STAGING_MIGRATION_APPLIED, false);
  assert.equal(INGEST_RECEIVER_ACTIVATION_APPROVED, false);
  const records = alchemyRecords("fence");
  const staging = new MemoryIngestStaging();
  for (const record of records) staging.write(record);
  await assert.rejects(
    () =>
      consumeStagedWindowThroughFence({
        staging,
        chainId: 4663,
        from: 100n,
        to: 102n,
        checkpoint: checkpoint(),
        verificationHeaders: headersFor(records),
        venueId: "uniswap-v2",
        tx: {} as never,
      }),
    /fence|WriterFenceRequired|required/i,
  );
}

async function main() {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(WRITER_COMMIT_FENCE_MIGRATION_APPLIED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);

  const cases: Array<[string, () => Promise<void>]> = [
    ["1 multi-provider ingestion", case1MultiProvider],
    ["2 alchemy-only ingestion", case2AlchemyOnly],
    ["3 provider and account switching", case3ProviderAndAccountSwitching],
    ["4 credential rotation", case4CredentialRotation],
    ["5 credit exhaustion and budget enforcement", case5CreditExhaustionAndBudget],
    ["6 checkpoint preservation and missing-data recovery", case6CheckpointPreservationAndMissingDataRecovery],
    ["7 duplicate prevention during provider migration", case7DuplicatePreventionDuringMigration],
    ["8 equivalent normalized data and projector outputs", case8EquivalentNormalizedDataAndProjectors],
    ["9 provider capability mismatch and fail-closed behavior", case9CapabilityMismatchAndFailClosed],
    ["10 reorgs and independent completeness verification", case10ReorgsAndIndependentCompleteness],
    ["11 quota thresholds, resets, expiry, and concurrency", case11QuotaThresholdsResetsExpiryAndConcurrency],
    ["12 isolated discovery and trading budgets", case12IsolatedDiscoveryAndTradingBudgets],
    ["13 health, failover, and disconnect", case13HealthFailoverAndDisconnect],
    ["14 coverage, freshness, and fail-closed downstream", case14CoverageFreshnessAndFailClosedDownstream],
    ["15 scheduler pause and Substreams fail-closed", case15SchedulerPauseAndSubstreamsFailClosed],
    ["16 out-of-order, duplicate, and missing blocks", case16OutOfOrderDuplicateAndMissingBlocks],
    ["17 alchemy-only and multi-provider routing", case17AlchemyOnlyAndMultiProviderUnchanged],
    ["18 new provider fixtures and fail-closed routes", case18NewProviderFixturesAndFailClosedRoutes],
    ["19 provider-specific quota units are not interchangeable", case19ProviderSpecificQuotaUnitsAreNotInterchangeable],
    ["20 staging and receiver flags remain off", case20StagingFlagsRemainOff],
    ["21 alchemy-only and multi-provider identical outputs", case21AlchemyOnlyAndMultiProviderIdenticalOutputs],
  ];

  for (const [name, run] of cases) {
    await run();
    console.log(`PASS ${name}`);
  }
  console.log("PASS discovery provider-independence offline validation");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
