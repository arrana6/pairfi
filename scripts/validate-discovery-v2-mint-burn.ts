/**
 * Offline Uniswap V2 Mint/Burn checks. No RPC, no production database, no writer.
 */
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, toEventSelector, type Address, type Hex } from "viem";

import { METADATA_STATUS, ROBINHOOD_V2_VENUE, USDG_ADDRESS } from "../lib/discovery/constants";
import { DiscoveryEngine, MemoryDiscoveryStore } from "../lib/discovery/engine";
import {
  decodeV2Burn,
  decodeV2Mint,
  V2_BURN_EVENT,
  V2_MINT_EVENT,
  V2_PAIR_CREATED_EVENT,
} from "../lib/discovery/events";
import { scanV2HistoricalEvents } from "../lib/discovery/historical-events";
import {
  classifyReplayEvidence,
  runHistoricalReplayLoop,
  type ReplayLoopInput,
} from "../lib/discovery/historical-replay";
import { consumeStagedWindow } from "../lib/discovery/ingest/consumer";
import { projectNormalizedLog } from "../lib/discovery/ingest/project";
import { MemoryIngestStaging } from "../lib/discovery/ingest/staging";
import type { NormalizedBlockRecord } from "../lib/discovery/ingest/types";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { WRITER_COMMIT_FENCE_MIGRATION_APPLIED } from "../lib/discovery/writer-commit-fence";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";
import {
  acceptV2Burn,
  acceptV2Mint,
  applyV2Logs,
  MemoryV2LiquidityStore,
  projectStagedV2Liquidity,
  verifiedV2PairSet,
  v2LogsFromNormalizedRecord,
  type V2IndexedLog,
} from "../lib/discovery/v2";
import type { CanonicalRecord } from "../lib/discovery/canonical-store";
import type { PublicClient } from "viem";

const FACTORY = ROBINHOOD_V2_VENUE.factory;
const TOKEN0 = "0x00000000000000000000000000000000000000a1" as Address;
const TOKEN1 = USDG_ADDRESS;
const PAIR = "0x00000000000000000000000000000000000000b1" as Address;
const UNKNOWN = "0x00000000000000000000000000000000000000b2" as Address;
const SENDER = "0x00000000000000000000000000000000000000c1" as Address;
const TO = "0x00000000000000000000000000000000000000c2" as Address;
const HASH = `0x${"11".repeat(32)}` as Hex;
const PARENT = `0x${"22".repeat(32)}` as Hex;
const FORK_HASH = `0x${"33".repeat(32)}` as Hex;
const TX = `0x${"ab".repeat(32)}` as Hex;
const WHEN = new Date("2026-12-28T00:00:00.000Z");

function topicAddress(value: Address): Hex {
  return `0x${value.toLowerCase().slice(2).padStart(64, "0")}` as Hex;
}

function mintLog(address: Address = PAIR, amount0 = 5n, amount1 = 7n): { data: Hex; topics: Hex[] } {
  return {
    topics: encodeEventTopics({ abi: [V2_MINT_EVENT], eventName: "Mint", args: { sender: SENDER } }) as Hex[],
    data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [amount0, amount1]),
  };
}

function burnLog(address: Address = PAIR, amount0 = 3n, amount1 = 4n): { data: Hex; topics: Hex[] } {
  return {
    topics: encodeEventTopics({ abi: [V2_BURN_EVENT], eventName: "Burn", args: { sender: SENDER, to: TO } }) as Hex[],
    data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [amount0, amount1]),
  };
}

function pairCreatedLog(): { data: Hex; topics: Hex[] } {
  return {
    topics: encodeEventTopics({
      abi: [V2_PAIR_CREATED_EVENT],
      eventName: "PairCreated",
      args: { token0: TOKEN0, token1: TOKEN1 },
    }) as Hex[],
    data: encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [PAIR, 1n]),
  };
}

function indexed(
  event: { data: Hex; topics: Hex[] },
  address: Address,
  logIndex: number,
  extras: Partial<V2IndexedLog> = {},
): V2IndexedLog {
  return {
    address,
    data: event.data,
    topics: event.topics,
    blockNumber: extras.blockNumber ?? 10n,
    blockHash: extras.blockHash ?? HASH,
    parentHash: extras.parentHash ?? PARENT,
    logIndex,
    transactionHash: extras.transactionHash ?? (`0x${(1000 + logIndex).toString(16).padStart(64, "0")}` as Hex),
    timestamp: extras.timestamp ?? WHEN,
  };
}

function harness() {
  const store = new MemoryDiscoveryStore();
  const engine = new DiscoveryEngine(store, async (address) => ({
    name: null,
    symbol: null,
    decimals: address.toLowerCase() === TOKEN0.toLowerCase() || address.toLowerCase() === TOKEN1.toLowerCase() ? 18 : null,
    totalSupply: null,
    status: METADATA_STATUS.RESOLVED,
    error: null,
  }));
  return { engine, store };
}

function stagedRecord(logs: NormalizedBlockRecord["logs"], hash = HASH, parentHash = PARENT, number = 10n): NormalizedBlockRecord {
  return {
    chainId: 4663,
    number,
    hash,
    parentHash,
    timestamp: 1_767_000_000n,
    logs,
    receiptsPresent: true,
    source: "self-hosted-node",
    deliveryId: `delivery-${number.toString()}-${hash.slice(2, 10)}`,
    observedAt: "2026-12-28T00:00:00.000Z",
  };
}

function normalizedLog(event: { data: Hex; topics: Hex[] }, address: Address, logIndex: number, hash = HASH, number = 10n) {
  return {
    address: address.toLowerCase(),
    topics: event.topics.map((topic) => topic.toLowerCase()),
    data: event.data.toLowerCase(),
    logIndex,
    transactionHash: TX,
    blockNumber: number,
    blockHash: hash,
  };
}

async function main() {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(WRITER_COMMIT_FENCE_MIGRATION_APPLIED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.equal(toEventSelector(V2_MINT_EVENT), "0x4c209b5fc8ad50758f13e2e1088ba56a560dff690a1c6fef26394f4c03821c4f");
  assert.equal(toEventSelector(V2_BURN_EVENT), "0xdccd412f0b1252819cb1fd330b93224ca42612892bb3f4f789976e6d81936496");

  const mint = mintLog();
  const burn = burnLog();
  assert.equal(decodeV2Mint(mint)?.sender.toLowerCase(), SENDER.toLowerCase());
  assert.equal(decodeV2Mint(mint)?.amount0, 5n);
  assert.equal(decodeV2Mint(mint)?.amount1, 7n);
  assert.equal(decodeV2Burn(burn)?.sender.toLowerCase(), SENDER.toLowerCase());
  assert.equal(decodeV2Burn(burn)?.to.toLowerCase(), TO.toLowerCase());
  assert.equal(decodeV2Burn(burn)?.amount0, 3n);
  assert.equal(decodeV2Burn(burn)?.amount1, 4n);
  assert.equal(decodeV2Mint({ data: "0x", topics: mint.topics }), null);
  assert.equal(decodeV2Burn({ data: burn.data, topics: [burn.topics[0]!] }), null);
  assert.equal(decodeV2Mint({ data: mint.data, topics: [`0x${"12".repeat(32)}` as Hex] }), null);

  const verified = verifiedV2PairSet([PAIR]);
  assert.equal(acceptV2Mint({ address: PAIR, ...mint }, verified)?.amount0, 5n);
  assert.equal(acceptV2Mint({ address: UNKNOWN, ...mint }, verified), null);
  assert.equal(acceptV2Burn({ address: UNKNOWN, ...burn }, verified), null);

  const { engine } = harness();
  const liquidity = new MemoryV2LiquidityStore();
  const created = await applyV2Logs(engine, 4663, [indexed(pairCreatedLog(), FACTORY, 0)], liquidity);
  assert.equal(created.applied, 1);
  const applied = await applyV2Logs(
    engine,
    4663,
    [indexed(mint, PAIR, 1), indexed(burn, PAIR, 2)],
    liquidity,
  );
  assert.equal(applied.applied, 2);
  assert.equal(liquidity.size(), 2);
  assert.equal(engine.store.listSnapshots(engine.store.listMarkets()[0]!.id).length, 0);

  const unknown = await applyV2Logs(engine, 4663, [indexed(mintLog(), UNKNOWN, 3)], liquidity);
  assert.equal(unknown.unknownPair, 1);
  assert.equal(liquidity.size(), 2);

  const malformed = await applyV2Logs(
    engine,
    4663,
    [indexed({ data: "0x", topics: mint.topics }, PAIR, 4)],
    liquidity,
  );
  assert.equal(malformed.malformed, 1);

  const duplicate = await applyV2Logs(
    engine,
    4663,
    [indexed(mint, PAIR, 1), indexed(mint, PAIR, 1)],
    liquidity,
  );
  assert.equal(duplicate.duplicates, 2);
  assert.equal(liquidity.size(), 2);

  const wrongFactory = await applyV2Logs(
    engine,
    4663,
    [indexed(pairCreatedLog(), UNKNOWN, 5)],
    liquidity,
  );
  assert.equal(wrongFactory.ignoredFactory, 1);

  const staging = new MemoryIngestStaging();
  const record = stagedRecord([
    normalizedLog(pairCreatedLog(), FACTORY, 0),
    normalizedLog(mint, PAIR, 1),
    normalizedLog(burn, PAIR, 2),
  ]);
  assert.equal(staging.write(record).inserted, true);
  assert.equal(staging.write(record).duplicate, true);
  const consumed = consumeStagedWindow({
    staging,
    chainId: 4663,
    from: 10n,
    to: 10n,
    checkpoint: { lastBlock: 9n, safeBlock: 9n, hash: PARENT },
    verificationHeaders: new Map([
      ["9", { number: 9n, hash: PARENT, parentHash: `0x${"00".repeat(32)}` }],
      ["10", { number: 10n, hash: HASH, parentHash: PARENT }],
    ]),
  });
  const projected = consumed.records.flatMap((row) => row.logs.map(projectNormalizedLog));
  assert.equal(projected.filter((row) => row.v2Mint).length, 1);
  assert.equal(projected.filter((row) => row.v2Burn).length, 1);
  const stagedDrafts = projectStagedV2Liquidity(consumed.records, verifiedV2PairSet([PAIR]));
  assert.equal(stagedDrafts.length, 2);
  assert.equal(projectStagedV2Liquidity(consumed.records, verifiedV2PairSet([])).length, 0);

  const mintBurnLogs = [
    {
      address: PAIR,
      data: mint.data,
      topics: mint.topics,
      blockNumber: 10n,
      blockHash: HASH,
      logIndex: 1,
      transactionHash: TX,
    },
    {
      address: PAIR,
      data: burn.data,
      topics: burn.topics,
      blockNumber: 10n,
      blockHash: HASH,
      logIndex: 2,
      transactionHash: TX,
    },
  ];
  const scanned = await scanV2HistoricalEvents({
    client: {
      getLogs: async (params: { fromBlock?: bigint; toBlock?: bigint }) => {
        if ((params.fromBlock ?? 0n) <= 10n && (params.toBlock ?? 0n) >= 10n) return mintBurnLogs;
        return [];
      },
    } as unknown as PublicClient,
    chainId: 4663,
    pairs: [PAIR],
    fromBlock: 10n,
    toBlock: 11n,
    catalogScanned: true,
  });
  assert.equal(scanned.status, "complete");
  assert.equal(scanned.ids.length, 2);

  const unknownScan = await scanV2HistoricalEvents({
    client: {
      getLogs: async (params: { fromBlock?: bigint; toBlock?: bigint }) => {
        if ((params.fromBlock ?? 0n) <= 10n && (params.toBlock ?? 0n) >= 10n) {
          return [{
            address: UNKNOWN,
            data: mint.data,
            topics: mint.topics,
            blockNumber: 10n,
            blockHash: HASH,
            logIndex: 1,
            transactionHash: TX,
          }];
        }
        return [];
      },
    } as unknown as PublicClient,
    chainId: 4663,
    pairs: [PAIR],
    fromBlock: 10n,
    toBlock: 11n,
    catalogScanned: true,
  });
  assert.equal(unknownScan.status, "incomplete");

  const replayStore = new MemoryV2LiquidityStore();
  const commits: bigint[] = [];
  const headers = (from: bigint, to: bigint, hash = HASH, parent = PARENT): CanonicalRecord[] => {
    const rows: CanonicalRecord[] = [];
    let previous = parent;
    for (let number = from; number <= to; number += 1n) {
      const blockHash = number === 10n ? hash : (`0x${number.toString(16).padStart(64, "0")}` as Hex);
      rows.push({ number, hash: blockHash, parentHash: previous, timestamp: WHEN });
      previous = blockHash;
    }
    return rows;
  };
  const loopInput: ReplayLoopInput = {
    chainId: 4663,
    controls: { from: 10n, to: 10n, maxWindows: 1 },
    poolBlock: 10n,
    eventCheckpoint: null,
    now: () => WHEN,
    assertHeld: () => undefined,
    loadPairs: async () => ({ pairs: [PAIR], complete: true }),
    assess: async (from, to) => ({ rewound: false, ancestor: null, ancestorHash: null, record: headers(from, to) }),
    scan: async () => ({ status: "complete", reason: "indexed", logs: [{} as never], ids: ["mint"] }),
    materialize: async () => ({
      events: [],
      liquidityEvents: stagedDrafts,
      unmapped: 0,
    }),
    commit: async (checkpoint) => {
      commits.push(checkpoint.lastBlock);
    },
    commitLiquidity: (rows) => {
      for (const row of rows) replayStore.write(row);
    },
    rewind: async () => undefined,
    rewindLiquidity: (ancestorNumber, ancestorHash) => {
      replayStore.invalidateFork({ chainId: 4663, ancestorNumber, ancestorHash });
    },
    anchor: { blockNumber: 10n, blockHash: HASH },
  };
  const replayed = await runHistoricalReplayLoop(loopInput);
  assert.equal(replayed.stop, "completed-range");
  assert.equal(replayed.evidence?.reason, "historical-liquidity-decoded");
  assert.equal(replayStore.size(), 2);
  assert.deepEqual(commits, [10n]);

  const evidence = classifyReplayEvidence({
    scanComplete: true,
    events: [],
    liquidityEvents: stagedDrafts,
    unmapped: 0,
    now: WHEN,
  });
  assert.equal(evidence.coverage, "verified-persisted");
  assert.equal(evidence.durable, 0);

  const reorgStore = new MemoryV2LiquidityStore();
  for (const row of stagedDrafts) reorgStore.write(row);
  reorgStore.write({
    ...stagedDrafts[0]!,
    blockNumber: 11n,
    blockHash: FORK_HASH,
    parentHash: HASH,
    txHash: `0x${"cd".repeat(32)}`,
    logIndex: 0,
  });
  assert.equal(reorgStore.size(), 3);
  assert.equal(reorgStore.invalidateFork({ chainId: 4663, ancestorNumber: 10n, ancestorHash: HASH }), 1);
  assert.equal(reorgStore.size(), 2);
  assert.equal(reorgStore.invalidateFork({ chainId: 4663, ancestorNumber: 10n, ancestorHash: FORK_HASH }), 2);
  assert.equal(reorgStore.size(), 0);

  staging.markOrphan(4663, 10n, HASH);
  assert.equal(staging.read(4663, 10n, HASH), null);

  const stagedApply = harness();
  const stagedLiquidity = new MemoryV2LiquidityStore();
  const stagedLogs = v2LogsFromNormalizedRecord(record, WHEN);
  await applyV2Logs(stagedApply.engine, 4663, stagedLogs, stagedLiquidity);
  assert.equal(stagedLiquidity.size(), 2);

  console.log("validate-discovery-v2-mint-burn: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
