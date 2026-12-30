/**
 * Live V2 Mint/Burn fetch + decode proof (offline, no DB, no RPC).
 * Verifies:
 *  - ingestV2Range handles Mint/Burn logs without marking them malformed
 *  - drafts land in engine.store.v2LiquidityEvents for known pairs
 *  - unknown-pair Mint/Burn is silently skipped (not malformed)
 *  - clearVolatile() empties v2LiquidityEvents and v4LiquidityEvents
 *  - source assertions that live path passes includeLiquidity and persists V2 liquidity
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  encodeAbiParameters,
  encodeEventTopics,
  type Address,
  type Hex,
  type Log,
  type PublicClient,
} from "viem";

import { MemoryDiscoveryStore } from "../lib/discovery/engine";
import { V2_BURN_EVENT, V2_MINT_EVENT } from "../lib/discovery/events";
import { createDiscoveryEngine, ingestV2Range, type PrefetchedRange } from "../lib/discovery/live";

const PAIR = "0x00000000000000000000000000000000000000b1" as Address;
const UNKNOWN = "0x00000000000000000000000000000000000000c1" as Address;
const SENDER = "0x00000000000000000000000000000000000000d1" as Address;
const TO = "0x00000000000000000000000000000000000000d2" as Address;

function hashFor(n: number): Hex {
  return `0x${n.toString(16).padStart(64, "0")}` as Hex;
}
function txFor(n: number): Hex {
  return `0x${(1000 + n).toString(16).padStart(64, "0")}` as Hex;
}

function mintTemplate() {
  return {
    topics: encodeEventTopics({ abi: [V2_MINT_EVENT], eventName: "Mint", args: { sender: SENDER } }) as Hex[],
    data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [5n, 7n]) as Hex,
  };
}

function burnTemplate() {
  return {
    topics: encodeEventTopics({ abi: [V2_BURN_EVENT], eventName: "Burn", args: { sender: SENDER, to: TO } }) as Hex[],
    data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [3n, 4n]) as Hex,
  };
}

function toLog(
  template: { topics: Hex[]; data: Hex },
  address: Address,
  blockNumber: bigint,
  logIndex: number,
): Log {
  return {
    address,
    topics: template.topics,
    data: template.data,
    blockNumber,
    transactionHash: txFor(Number(blockNumber) * 10 + logIndex),
    transactionIndex: 0,
    blockHash: hashFor(Number(blockNumber)),
    logIndex,
    removed: false,
  } as unknown as Log;
}

const fakeClient = {} as unknown as PublicClient;

function seedMarket(store: MemoryDiscoveryStore, poolId: Address) {
  store.upsertMarket({
    id: `4663:uniswap-v2:${poolId.toLowerCase()}`,
    chainId: 4663,
    venueId: "uniswap-v2",
    poolId: poolId.toLowerCase(),
  } as any);
}

async function main() {
  // ---- Test 1: known pair + Mint ----
  {
    const store = new MemoryDiscoveryStore();
    seedMarket(store, PAIR);
    const engine = createDiscoveryEngine(store, fakeClient);
    const timestamps = new Map<bigint, Date>([[100n, new Date("2026-12-30T00:00:00Z")]]);
    const prefetched: PrefetchedRange = {
      from: 100n,
      to: 100n,
      logs: [],
      pairLogs: [toLog(mintTemplate(), PAIR, 100n, 0)],
      timestamps,
      getLogsMs: 0,
      timestampsMs: 0,
    };
    const malformedBefore = engine.stats.skippedMalformedLogs;
    await ingestV2Range(engine, fakeClient, 100n, 100n, { catchUp: false, prefetched });
    assert.equal(engine.stats.skippedMalformedLogs, malformedBefore, "valid Mint must not be malformed");
    assert.equal(store.v2LiquidityEvents.length, 1, "one draft pushed");
    assert.equal(store.v2LiquidityEvents[0]!.kind, "mint");
    assert.equal(store.v2LiquidityEvents[0]!.amount0, "5");
    assert.equal(store.v2LiquidityEvents[0]!.amount1, "7");
    assert.equal(store.v2LiquidityEvents[0]!.recipient, null);
  }

  // ---- Test 2: known pair + Burn ----
  {
    const store = new MemoryDiscoveryStore();
    seedMarket(store, PAIR);
    const engine = createDiscoveryEngine(store, fakeClient);
    const timestamps = new Map<bigint, Date>([[101n, new Date("2026-12-30T00:00:01Z")]]);
    const prefetched: PrefetchedRange = {
      from: 101n,
      to: 101n,
      logs: [],
      pairLogs: [toLog(burnTemplate(), PAIR, 101n, 0)],
      timestamps,
      getLogsMs: 0,
      timestampsMs: 0,
    };
    await ingestV2Range(engine, fakeClient, 101n, 101n, { catchUp: false, prefetched });
    assert.equal(engine.stats.skippedMalformedLogs, 0, "valid Burn must not be malformed");
    assert.equal(store.v2LiquidityEvents.length, 1);
    assert.equal(store.v2LiquidityEvents[0]!.kind, "burn");
    assert.equal(store.v2LiquidityEvents[0]!.amount0, "3");
    assert.equal(store.v2LiquidityEvents[0]!.amount1, "4");
    assert.equal(store.v2LiquidityEvents[0]!.recipient?.toLowerCase(), TO.toLowerCase());
  }

  // ---- Test 3: unknown pair + Mint ----
  {
    const store = new MemoryDiscoveryStore();
    seedMarket(store, PAIR);
    const engine = createDiscoveryEngine(store, fakeClient);
    const timestamps = new Map<bigint, Date>([[102n, new Date("2026-12-30T00:00:02Z")]]);
    const prefetched: PrefetchedRange = {
      from: 102n,
      to: 102n,
      logs: [],
      pairLogs: [toLog(mintTemplate(), UNKNOWN, 102n, 0)],
      timestamps,
      getLogsMs: 0,
      timestampsMs: 0,
    };
    await ingestV2Range(engine, fakeClient, 102n, 102n, { catchUp: false, prefetched });
    assert.equal(engine.stats.skippedMalformedLogs, 0, "unknown-pair Mint not malformed");
    assert.equal(store.v2LiquidityEvents.length, 0, "unknown-pair Mint not persisted");
  }

  // ---- Test 4: clearVolatile empties both buffers ----
  {
    const store = new MemoryDiscoveryStore();
    store.v2LiquidityEvents.push({
      chainId: 4663,
      poolAddress: PAIR.toLowerCase(),
      kind: "mint",
      blockNumber: 1n,
      blockHash: hashFor(1),
      parentHash: hashFor(0),
      txHash: txFor(1),
      logIndex: 0,
      timestamp: new Date(),
      sender: SENDER.toLowerCase(),
      recipient: null,
      amount0: "1",
      amount1: "2",
    } as any);
    store.v4LiquidityEvents.push({
      chainId: 4663,
      poolId: "0x00",
      blockNumber: 1n,
      blockHash: hashFor(1),
      txHash: txFor(1),
      logIndex: 0,
      timestamp: new Date(),
      sender: SENDER.toLowerCase(),
      tickLower: 0,
      tickUpper: 0,
      liquidityDelta: "0",
      salt: "0x00",
    } as any);
    assert.equal(store.v2LiquidityEvents.length, 1);
    assert.equal(store.v4LiquidityEvents.length, 1);
    store.clearVolatile();
    assert.equal(store.v2LiquidityEvents.length, 0, "clearVolatile empties v2");
    assert.equal(store.v4LiquidityEvents.length, 0, "clearVolatile empties v4");
  }

  // ---- Test 5: source assertions ----
  {
    const liveSrc = readFileSync("lib/discovery/live.ts", "utf8");
    assert.match(liveSrc, /includeLiquidity:\s*true/, "live.ts passes includeLiquidity:true");
    assert.match(liveSrc, /decodeV2Mint\(log\)/, "live.ts decodes V2 Mint");
    assert.match(liveSrc, /decodeV2Burn\(log\)/, "live.ts decodes V2 Burn");

    const liveStorageSrc = readFileSync("lib/discovery/live-storage.ts", "utf8");
    assert.match(liveStorageSrc, /persistHistoricalV2LiquidityEvents\(tx,\s*v2Liquidity\)/, "live-storage.ts persists V2 liquidity");

    const engineSrc = readFileSync("lib/discovery/engine.ts", "utf8");
    assert.match(engineSrc, /this\.v2LiquidityEvents\s*=\s*\[\];/, "engine.ts clears v2LiquidityEvents in clearVolatile");
  }

  console.log("PASS V2 Mint/Burn live: known-pair mint/burn, unknown-pair skip, clearVolatile, source assertions");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
