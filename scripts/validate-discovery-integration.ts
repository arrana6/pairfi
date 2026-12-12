/**
 * Combined Discovery window. Engine and contract adapter, no RPC and no database.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Address, Hex } from "viem";
import { contractPollerReads, CONTRACT_DISCOVERY_INDEXER_ENABLED } from "../lib/discovery/contract-creation";
import { discoveryReadModel, IntegratedDiscovery, type IntegratedBlock } from "../lib/discovery/integrated-window";
import { livePollerEnabled, discoveryVenueRegistry } from "../lib/discovery/venue-registry";
import { bindWriterFence, requireDiscoveryFence, resetDiscoveryFenceForTests, writerFenceFromClaim } from "../lib/discovery/writer-fence";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";
import { DISCOVERY_HEAD_PUBLICATION_ENABLED } from "../lib/discovery/head-publication";

const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const PAIR = addr(0xa1);
const POOL = addr(0xb2);
const ERC20 = addr(0x11);
const NON = addr(0x22);
const PROXY = addr(0x33);
const INTERNAL = addr(0x44);
const SENDER = addr(0x99);
const ZERO = addr(0);
const TOKEN0 = addr(0x10);
const TOKEN1 = addr(0x20);
const when = new Date("2026-06-01T00:00:00.000Z");

function abiString(value: string): string {
  const hex = Buffer.from(value, "utf8").toString("hex").padEnd(64, "0");
  return `0x${(32).toString(16).padStart(64, "0")}${value.length.toString(16).padStart(64, "0")}${hex}`;
}

function abiUint(value: number): string {
  return `0x${value.toString(16).padStart(64, "0")}`;
}

function tokenMeta() {
  return { code: "0x60806040", decimals: abiUint(18), symbol: abiString("ABC"), name: abiString("Example") };
}

function observation(number: bigint, hash: string, parent: string, traces: null | [], receiptAddress: string | null, internalAddress?: string): IntegratedBlock["contracts"] {
  return {
    chainId: 4663,
    number,
    hash,
    parentHash: parent,
    receipts: [{
      txHash: H(Number(number) + 100),
      txIndex: 0,
      status: receiptAddress === "reverted" ? "reverted" : "success",
      to: receiptAddress && receiptAddress !== "reverted" ? null : SENDER,
      contractAddress: receiptAddress && receiptAddress !== "reverted" ? receiptAddress : null,
    }],
    traces: traces === null
      ? null
      : internalAddress
        ? [{ txHash: H(Number(number) + 100), kind: "create2", success: true, address: internalAddress }]
        : [],
  };
}

function block(number: number, logs: IntegratedBlock["logs"], contracts: IntegratedBlock["contracts"]): IntegratedBlock {
  return {
    chainId: 4663,
    number: BigInt(number),
    hash: H(number),
    parentHash: H(number - 1),
    timestamp: when,
    logs,
    contracts,
  };
}

async function main() {
  assert.equal(CONTRACT_DISCOVERY_INDEXER_ENABLED, false);
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(DISCOVERY_HEAD_PUBLICATION_ENABLED, false);
  assert.deepEqual(contractPollerReads(), []);
  const indexer = readFileSync(new URL("../indexer/discovery/index.ts", import.meta.url), "utf8");
  assert.equal(indexer.includes("eth_getBlockReceipts"), false);
  assert.equal(indexer.includes("trace_block"), false);
  assert.equal(indexer.includes("skipContractScanWhileDisabled"), true);
  const v3 = discoveryVenueRegistry().find((entry) => entry.venueId === "uniswap-v3");
  assert.equal(v3 != null && livePollerEnabled(v3), false);

  requireDiscoveryFence();
  const fence = writerFenceFromClaim(4663, 7, 1n);
  await bindWriterFence(fence, async () => {
    const discovery = new IntegratedDiscovery();
    const first = block(1, [
      { kind: "v2-swap", logIndex: 2, txHash: H(201), pair: PAIR, event: { sender: SENDER, to: SENDER, amount0In: 1n, amount1In: 0n, amount0Out: 0n, amount1Out: 1n } },
      { kind: "v2-pair", logIndex: 0, txHash: H(200), event: { token0: TOKEN0, token1: TOKEN1, pair: PAIR } },
      { kind: "v2-sync", logIndex: 1, txHash: H(200), pair: PAIR, event: { reserve0: 10n, reserve1: 10n } },
    ], observation(1n, H(1), H(0), [], ERC20));
    first.metadata = new Map([[ERC20, tokenMeta()]]);
    await discovery.applyBlock(first);
    await discovery.applyBlock(first);
    assert.deepEqual(discovery.order.slice(0, 3), ["1:0:v2-pair", "1:1:v2-sync", "1:2:v2-swap"]);
    assert.equal([...discovery.store.markets.values()].filter((row) => row.venueId === "uniswap-v2").length, 1);
    assert.equal(discovery.store.swaps.size, 1);
    assert.equal(discovery.contracts.contracts.length, 1);
    assert.equal(discovery.store.snapshots.some((row) => row.source.startsWith("v2-sync:")), true);
    assert.equal(discovery.store.getCheckpoint("4663:uniswap-v2")?.lastBlock, 1n);

    await discovery.applyBlock({
      ...block(2, [
        { kind: "v3-pool", logIndex: 0, txHash: H(210), event: { token0: TOKEN0, token1: TOKEN1, fee: 3000, tickSpacing: 60, pool: POOL } },
        { kind: "v3-swap", logIndex: 1, txHash: H(211), pool: POOL, event: { sender: SENDER, recipient: SENDER, amount0: 1n, amount1: -1n, sqrtPriceX96: 1n << 96n, liquidity: 1n, tick: 0 } },
      ], {
        chainId: 4663,
        number: 2n,
        hash: H(2),
        parentHash: H(1),
        receipts: [
          { txHash: H(220), txIndex: 0, status: "success", to: null, contractAddress: NON },
          { txHash: H(221), txIndex: 1, status: "success", to: null, contractAddress: PROXY },
        ],
        traces: [],
      }),
      metadata: new Map([
        [NON, { code: "0x60806040", decimals: "0x", symbol: "0x", name: "0x" }],
        [PROXY, { code: `0x363d3d373d3d3d363d73${ERC20.slice(2)}5af43d82803e903d91602b57fd5bf3`, decimals: abiUint(18), symbol: abiString("P"), name: abiString("Proxy") }],
      ]),
    });
    await discovery.applyBlock(block(3, [
      { kind: "v4-init", logIndex: 0, txHash: H(230), event: { poolId: H(70), currency0: TOKEN0, currency1: TOKEN1, fee: 3000, tickSpacing: 60, hooks: ZERO, sqrtPriceX96: 1n << 96n, tick: 0 } },
      { kind: "v4-swap", logIndex: 1, txHash: H(231), event: { poolId: H(70), sender: SENDER, amount0: 1n, amount1: -1n, sqrtPriceX96: 1n << 96n, liquidity: 1n, tick: 0, fee: 3000 } },
    ], {
      chainId: 4663,
      number: 3n,
      hash: H(3),
      parentHash: H(2),
      receipts: [
        { txHash: H(230), txIndex: 0, status: "success", to: SENDER, contractAddress: null },
        { txHash: H(232), txIndex: 1, status: "reverted", to: null, contractAddress: addr(0x66) },
      ],
      traces: [{ txHash: H(230), kind: "create2", success: true, address: INTERNAL }],
    }));
    await discovery.applyBlock(block(4, [
      { kind: "v2-swap", logIndex: 0, txHash: H(240), pair: PAIR, event: { sender: SENDER, to: SENDER, amount0In: 2n, amount1In: 0n, amount0Out: 0n, amount1Out: 1n } },
    ], observation(4n, H(4), H(3), null, addr(0x55))));

    const classes = new Map(discovery.contracts.contracts.map((row) => [row.normalizedAddress, row.classification]));
    assert.equal(classes.get(ERC20), "erc20_like");
    assert.equal(classes.get(NON), "non_token");
    assert.equal(classes.get(PROXY), "proxy_incomplete");
    assert.equal(discovery.contracts.contracts.every((row) => row.verificationState === "unverified" && row.tradable === false), true);
    assert.equal([...discovery.store.markets.values()].some((row) => row.venueId === "uniswap-v3"), true);
    assert.equal([...discovery.store.markets.values()].some((row) => row.venueId === "uniswap-v4"), true);
    assert.equal(discovery.contracts.contracts.some((row) => row.detectionSource === "trace_create2"), true);
    assert.equal(discovery.contracts.contracts.some((row) => row.normalizedAddress === addr(0x55)), true);
    assert.equal(discovery.contracts.cursor.exhaustiveBlock, 3n);
    assert.equal(discovery.contracts.cursor.completeness, "incomplete");
    assert.equal(discovery.store.getCheckpoint("4663:uniswap-v2")?.lastBlock, 4n);
    assert.equal(discovery.store.getCheckpoint("4663:uniswap-v3")?.lastBlock, 2n);
    assert.equal(livePollerEnabled(v3!), false);

    const failed = new IntegratedDiscovery();
    await assert.rejects(() => failed.applyBlock({ ...first, failContractWrite: true }), /contract catalog write failed/);
    assert.equal(failed.contracts.cursor.exhaustiveBlock, null);
    assert.equal(failed.store.markets.size, 0);
    assert.equal(failed.store.getCheckpoint("4663:uniswap-v2"), undefined);

    discovery.reorg({ number: 3n, hash: H(3) }, []);
    assert.equal(discovery.contracts.contracts.find((row) => row.normalizedAddress === addr(0x55))?.canonicalStatus, "reorged");
    assert.equal([...discovery.store.swaps.values()].some((row) => row.blockNumber > 3n), false);
    assert.equal(discovery.store.getCheckpoint("4663:uniswap-v2")?.lastBlock, 3n);
    const replaced = block(4, [
      { kind: "v2-swap", logIndex: 0, txHash: H(241), pair: PAIR, event: { sender: SENDER, to: SENDER, amount0In: 1n, amount1In: 0n, amount0Out: 0n, amount1Out: 1n } },
    ], observation(4n, H(40), H(3), null, null));
    replaced.hash = H(40);
    await discovery.applyReplacement([replaced]);
    assert.equal(discovery.canonical.at(-1)?.hash, H(40));
    assert.equal([...discovery.store.swaps.values()].filter((row) => row.marketId.includes("uniswap-v2")).length, 2);

    await assert.rejects(() => discovery.applyBlock({ ...first, chainId: 46630 }), /other than 4663/);
    const read = discoveryReadModel({
      chainId: 4663,
      markets: [...discovery.store.markets.values()].map((row) => ({ venueId: row.venueId, poolId: row.poolId })),
      tokens: [{ address: ERC20 }],
      contracts: discovery.contracts.contracts.map((row) => ({ address: row.normalizedAddress, classification: row.classification, canonical: row.canonicalStatus === "canonical" })),
      coverage: discovery.contracts.cursor,
    });
    assert.equal(read.liquidityEvidence, "historical");
    assert.equal(read.liveLiquidityVerified, false);
    assert.equal(read.head, "unverified");
    assert.equal(read.v3LivePoller, false);
    assert.equal(read.contracts.some((row) => row.address === addr(0x55)), false);
    const native = discoveryReadModel({ chainId: 46630, markets: [{ venueId: "uniswap-v2", poolId: PAIR }], tokens: [], contracts: [], coverage: null });
    assert.equal(native.markets.length, 0);
    const down = discoveryReadModel({ chainId: 4663, markets: [], tokens: [], contracts: [], coverage: null, databaseError: true });
    assert.equal(down.evidence, "unavailable");
    assert.equal(down.contractExists, null);
  });
  console.log("validate-discovery-integration: ok (engine wiring, contract scan disabled, no RPC)");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  resetDiscoveryFenceForTests();
});
