/**
 * Offline historical-completeness and writer-fence regression.
 * No database and no Robinhood RPC.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { encodeAbiParameters, encodeEventTopics, parseAbiItem, type PublicClient } from "viem";

import {
  CURSOR_INVARIANTS,
  FENCED_WRITER_FILES,
  V2_EVENT_VENUE_ID,
  classifyDiscoveryCursor,
  finishHistoricalEventWindow,
  historicalEventCheckpoint,
  historicalEventsComplete,
  liveWindowIndexesEvents,
  planV2HistoricalEvents,
  poolDiscoveryProvesEvents,
  rewindEventCheckpoint,
  scanV2HistoricalEvents,
  unseenEventIds,
} from "../lib/discovery/historical-events";
import { nextMetricCursorState } from "../lib/discovery/live-storage";

const PAIR = "0x1111111111111111111111111111111111111111";
const TX = `0x${"ab".repeat(32)}` as `0x${string}`;

function syncLog(block: bigint, logIndex: number) {
  const event = parseAbiItem("event Sync(uint112 reserve0, uint112 reserve1)");
  return {
    address: PAIR,
    data: encodeAbiParameters([{ type: "uint112" }, { type: "uint112" }], [1n, 2n]),
    topics: encodeEventTopics({ abi: [event], eventName: "Sync" }),
    blockNumber: block,
    logIndex,
    transactionHash: TX,
    blockHash: `0x${"44".repeat(32)}`,
  };
}

function client(getLogs: (params: { address?: string | string[]; fromBlock?: bigint; toBlock?: bigint }) => Promise<unknown>): PublicClient {
  return { getLogs } as unknown as PublicClient;
}

async function main(): Promise<void> {
  assert.equal(classifyDiscoveryCursor("uniswap-v2"), "pool-discovery");
  assert.equal(classifyDiscoveryCursor("uniswap-v2-history"), "pool-discovery");
  assert.equal(classifyDiscoveryCursor("uniswap-v4-history-s3"), "catalog-shard");
  assert.equal(classifyDiscoveryCursor("catalog-target"), "catalog-cap");
  assert.equal(classifyDiscoveryCursor(V2_EVENT_VENUE_ID), "historical-events");
  assert.equal(poolDiscoveryProvesEvents("uniswap-v2"), false);
  assert.equal(poolDiscoveryProvesEvents("uniswap-v2-history"), false);
  assert.ok(CURSOR_INVARIANTS.some((line) => line.includes("do not mean") || line.includes("does not mean") || line.includes("not trades") || line.includes("not index")));
  assert.equal(liveWindowIndexesEvents(true), false);
  assert.equal(historicalEventsComplete({
    poolDiscoveryBlock: 500n,
    eventBlock: null,
    target: 500n,
    unresolved: false,
  }), false);
  assert.equal(historicalEventsComplete({
    poolDiscoveryBlock: 500n,
    eventBlock: 500n,
    target: 500n,
    unresolved: true,
  }), false);
  assert.equal(historicalEventsComplete({
    poolDiscoveryBlock: 500n,
    eventBlock: 500n,
    target: 500n,
    unresolved: false,
  }), true);
  assert.equal(historicalEventsComplete({
    poolDiscoveryBlock: 500n,
    eventBlock: 500n,
    target: 500n,
    unresolved: false,
    liveCanonicalCoverage: "tail",
  }), false);
  assert.equal(historicalEventsComplete({
    poolDiscoveryBlock: 500n,
    eventBlock: 500n,
    target: 500n,
    unresolved: false,
    liveCanonicalCoverage: "full",
  }), false);

  const blocked = planV2HistoricalEvents({
    poolDiscoveryBlock: null,
    startBlock: 10n,
    requestedTarget: 1000n,
  });
  assert.equal(blocked.blocked, "pool-discovery-behind");
  assert.equal(blocked.done, false);
  const planned = planV2HistoricalEvents({
    poolDiscoveryBlock: 1_000n,
    eventCheckpoint: { lastBlock: 100n },
    startBlock: 10n,
    requestedTarget: 5_000n,
    batch: 50n,
  });
  assert.equal(planned.done, false);
  assert.equal(planned.from, 101n);
  assert.equal(planned.to, 150n);
  assert.ok(planned.to <= 1_000n);

  const queries: Array<string | string[] | undefined> = [];
  const scanned = await scanV2HistoricalEvents({
    client: client(async (params) => {
      queries.push(params.address);
      if (!Array.isArray(params.address) || params.address.length === 0) throw new Error("unfiltered query");
      if ((params.fromBlock ?? 0n) <= 101n && (params.toBlock ?? 0n) >= 101n) return [syncLog(101n, 1)];
      return [];
    }),
    chainId: 4663,
    pairs: [PAIR, PAIR.toLowerCase()],
    fromBlock: 101n,
    toBlock: 150n,
    catalogScanned: true,
  });
  assert.equal(scanned.status, "complete");
  assert.equal(scanned.ids.length, 1);
  assert.equal(queries.length, 3);
  assert.ok(queries.every((address) => Array.isArray(address) && address.length > 0));
  assert.deepEqual(unseenEventIds([...scanned.ids, ...scanned.ids], new Set()), scanned.ids);

  let calls = 0;
  const empty = await scanV2HistoricalEvents({
    client: client(async () => {
      calls += 1;
      return [];
    }),
    chainId: 4663,
    pairs: [],
    fromBlock: 1n,
    toBlock: 2n,
    catalogScanned: true,
  });
  assert.equal(empty.status, "complete");
  assert.equal(empty.reason, "no-pairs");
  assert.equal(calls, 0);

  const unknownCatalog = await scanV2HistoricalEvents({
    client: client(async () => []),
    chainId: 4663,
    pairs: [],
    fromBlock: 1n,
    toBlock: 2n,
    catalogScanned: false,
  });
  assert.equal(unknownCatalog.status, "incomplete");
  assert.equal(unknownCatalog.reason, "catalog-not-scanned");

  const rpc = await scanV2HistoricalEvents({
    client: client(async () => {
      throw new Error("header not found");
    }),
    chainId: 4663,
    pairs: [PAIR],
    fromBlock: 1n,
    toBlock: 20n,
    catalogScanned: true,
  });
  assert.equal(rpc.status, "incomplete");
  assert.equal(rpc.reason, "rpc");

  const partial = await scanV2HistoricalEvents({
    client: client(async (params) => {
      const addresses = Array.isArray(params.address) ? params.address : [];
      if (addresses.length === 1) throw new Error("timeout");
      return [syncLog(1n, 0)];
    }),
    chainId: 4663,
    pairs: Array.from({ length: 41 }, (_, index) => `0x${(index + 1).toString(16).padStart(40, "0")}`),
    fromBlock: 1n,
    toBlock: 2n,
    catalogScanned: true,
  });
  assert.equal(partial.status, "incomplete");
  assert.equal(partial.logs.length, 0);

  const undecodable = await scanV2HistoricalEvents({
    client: client(async (params) => {
      if ((params.fromBlock ?? 0n) > 4n || (params.toBlock ?? 0n) < 4n) return [];
      return [{
        address: PAIR,
        data: "0x",
        topics: [`0x${"12".repeat(32)}`],
        blockNumber: 4n,
        blockHash: `0x${"44".repeat(32)}`,
        logIndex: 0,
        transactionHash: TX,
      }];
    }),
    chainId: 4663,
    pairs: [PAIR],
    fromBlock: 1n,
    toBlock: 5n,
    catalogScanned: true,
  });
  assert.equal(undecodable.status, "incomplete");
  assert.equal(undecodable.reason, "undecodable");

  const missingTx = await scanV2HistoricalEvents({
    client: client(async () => [{ address: PAIR, data: "0x", topics: [], blockNumber: 4n, logIndex: null, transactionHash: null }]),
    chainId: 4663,
    pairs: [PAIR],
    fromBlock: 1n,
    toBlock: 5n,
    catalogScanned: true,
  });
  assert.equal(missingTx.reason, "rpc");

  const checkpoint = historicalEventCheckpoint({ chainId: 4663, startBlock: 10n, toBlock: 150n });
  let persisted = 0;
  let saved: bigint | null = null;
  assert.equal(await finishHistoricalEventWindow({
    scan: rpc,
    checkpoint,
    persistEvents: async () => { persisted += 1; },
    persistCheckpoint: async (row) => { saved = row.lastBlock; },
  }), "held");
  assert.equal(persisted, 0);
  assert.equal(saved, null);

  await assert.rejects(() => finishHistoricalEventWindow({
    scan: scanned,
    checkpoint,
    persistEvents: async () => { throw new Error("db down"); },
    persistCheckpoint: async (row) => { saved = row.lastBlock; },
  }), /db down/);
  assert.equal(saved, null);

  assert.equal(await finishHistoricalEventWindow({
    scan: scanned,
    checkpoint,
    persistEvents: async () => { persisted += 1; },
    persistCheckpoint: async (row) => { saved = row.lastBlock; },
  }), "advanced");
  assert.equal(persisted, 1);
  assert.equal(saved, 150n);

  const rewound = rewindEventCheckpoint({ lastBlock: 150n, safeBlock: 150n, venueId: V2_EVENT_VENUE_ID }, 120n);
  assert.equal(rewound.lastBlock, 120n);
  assert.equal(rewound.safeBlock, 120n);
  assert.equal(historicalEventsComplete({
    poolDiscoveryBlock: 1_000n,
    eventBlock: rewound.lastBlock,
    target: 150n,
    unresolved: false,
  }), false);

  const through = new Date("2026-12-17T00:00:00Z");
  const heldCursor = nextMetricCursorState({
    cursor: { lastBlock: 70n, since: through, through },
    eventComplete: false,
    nextBlock: 80n,
    since: null,
    through,
  });
  assert.equal(heldCursor?.lastBlock, 70n);
  assert.equal(heldCursor?.since, null);
  assert.equal(nextMetricCursorState({
    cursor: null,
    eventComplete: false,
    nextBlock: 80n,
    since: null,
    through,
  }), null);
  const advanced = nextMetricCursorState({
    cursor: { lastBlock: 70n, since: null, through },
    eventComplete: true,
    nextBlock: 90n,
    since: through,
    through,
  });
  assert.equal(advanced?.lastBlock, 90n);

  const root = new URL("../", import.meta.url);
  for (const file of FENCED_WRITER_FILES) {
    const source = readFileSync(new URL(file, root), "utf8");
    assert.match(source, /guardWriterFence|guardBoundWriterFence|transactionHoldsWriterFence|FOR UPDATE/);
  }
  const fenceTest = readFileSync(new URL("scripts/validate-discovery-fence-concurrency.ts", root), "utf8");
  assert.match(fenceTest, /commitIndexerWindow/);
  assert.match(fenceTest, /persistCheckpoint\(/);
  assert.doesNotMatch(fenceTest, /MemoryFenceTable/);
  for (const entry of ["indexer/discovery/index.ts", "indexer/discovery/backfill.ts", "indexer/discovery/shard.ts"]) {
    assert.match(readFileSync(new URL(entry, root), "utf8"), /bootDiscoveryWriter/);
  }
  assert.match(readFileSync(new URL("lib/discovery/on-demand.ts", root), "utf8"), /tryDiscoveryOwnership/);

  console.log("PASS historical events stay incomplete until a fenced persist, and pool discovery is not trade history");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
