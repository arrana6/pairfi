/**
 * Offline scan and checkpoint proof. No RPC and no database.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Address, Hex } from "viem";
import { collectContractBlock } from "../lib/discovery/contract-scan";
import { CONTRACT_DISCOVERY_INDEXER_ENABLED } from "../lib/discovery/contract-creation";
import { IntegratedDiscovery } from "../lib/discovery/integrated-window";
import { DISCOVERY_HEAD_PUBLICATION_ENABLED } from "../lib/discovery/head-publication";
import { caChainLookupEnabled } from "../lib/discovery/ca-chain-lookup";
import { WRITER_FENCING_MIGRATION_APPLIED, bindWriterFence, requireDiscoveryFence, resetDiscoveryFenceForTests, writerFenceFromClaim } from "../lib/discovery/writer-fence";
import { DISCOVERY_CACHE_CONTROL, DISCOVERY_RESPONSE_LIMIT, boundedDiscoveryLimit, discoveryAuth, discoveryRoute, rejectWrongChain } from "./discovery-api/http";

const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const PAIR = addr(0xa1);
const TOKEN0 = addr(0x10);
const TOKEN1 = addr(0x20);
const SENDER = addr(0x99);
const DEPLOYED = addr(0x11);
const INTERNAL = addr(0x44);
const when = new Date("2026-06-01T00:00:00.000Z");

function abiString(value: string): string {
  const hex = Buffer.from(value, "utf8").toString("hex").padEnd(64, "0");
  return `0x${(32).toString(16).padStart(64, "0")}${value.length.toString(16).padStart(64, "0")}${hex}`;
}

async function main() {
  assert.equal(CONTRACT_DISCOVERY_INDEXER_ENABLED, false);
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(DISCOVERY_HEAD_PUBLICATION_ENABLED, false);
  assert.equal(caChainLookupEnabled({}), false);
  const indexer = readFileSync(new URL("../indexer/discovery/index.ts", import.meta.url), "utf8");
  assert.equal(indexer.includes("collectContractBlock"), false);
  assert.equal(indexer.includes("eth_getBlockReceipts"), false);

  let providerCalls = 0;
  const disabled = await collectContractBlock({
    enabled: false,
    chainId: 4663,
    number: 1n,
    hash: H(1),
    parentHash: H(0),
    provider: {
      async receipts() { providerCalls += 1; throw new Error("receipts"); },
      async traces() { providerCalls += 1; throw new Error("traces"); },
    },
  });
  assert.deepEqual(disabled.calls, []);
  assert.equal(disabled.observation, null);
  assert.equal(providerCalls, 0);

  const enabled = await collectContractBlock({
    enabled: true,
    chainId: 4663,
    number: 2n,
    hash: H(2),
    parentHash: H(1),
    provider: {
      async receipts() {
        return [
          { txHash: H(20), txIndex: 0, status: "success", to: null, contractAddress: DEPLOYED },
          { txHash: H(21), txIndex: 1, status: "success", to: SENDER, contractAddress: null },
          { txHash: H(22), txIndex: 2, status: "reverted", to: null, contractAddress: addr(0x66) },
        ];
      },
      async traces() {
        return [{ txHash: H(21), kind: "create2", success: true, address: INTERNAL }];
      },
      async metadata(address) {
        if (address === DEPLOYED) return { code: "0x60806040", decimals: `0x${(18).toString(16).padStart(64, "0")}`, symbol: abiString("ABC"), name: abiString("Example") };
        return { code: "0x60806040", decimals: "0x", symbol: "0x", name: "0x" };
      },
    },
  });
  assert.deepEqual(enabled.calls.slice(0, 2), ["receipts", "traces"]);
  assert.equal(enabled.traceSupport, "present");
  assert.equal(enabled.observation?.receipts?.length, 3);

  const unavailable = await collectContractBlock({
    enabled: true,
    chainId: 4663,
    number: 3n,
    hash: H(3),
    parentHash: H(2),
    provider: {
      async receipts() { return [{ txHash: H(30), txIndex: 0, status: "success", to: SENDER, contractAddress: null }]; },
      async traces() { return null; },
    },
  });
  assert.equal(unavailable.traceSupport, "unavailable");
  assert.equal(unavailable.observation?.traces, null);
  await assert.rejects(() => collectContractBlock({
    enabled: true,
    chainId: 4663,
    number: 4n,
    hash: H(4),
    parentHash: H(3),
    provider: {
      async receipts() { return []; },
      async traces() { throw new Error("trace down"); },
    },
  }), /trace provider failed/);

  const covered = await collectContractBlock({
    enabled: true,
    chainId: 4663,
    number: 1n,
    hash: H(1),
    parentHash: H(0),
    provider: { async receipts() { return []; }, async traces() { return []; } },
  });
  const deployed = await collectContractBlock({
    enabled: true,
    chainId: 4663,
    number: 2n,
    hash: H(2),
    parentHash: H(1),
    provider: {
      async receipts() {
        return [
          { txHash: H(20), txIndex: 0, status: "success", to: null, contractAddress: DEPLOYED },
          { txHash: H(21), txIndex: 1, status: "success", to: SENDER, contractAddress: null },
          { txHash: H(22), txIndex: 2, status: "reverted", to: null, contractAddress: addr(0x66) },
        ];
      },
      async traces() {
        return [{ txHash: H(21), kind: "create2", success: true, address: INTERNAL }];
      },
      async metadata(address) {
        if (address === DEPLOYED.toLowerCase()) return { code: "0x60806040", decimals: `0x${(18).toString(16).padStart(64, "0")}`, symbol: abiString("ABC"), name: abiString("Example") };
        return { code: "0x60806040", decimals: "0x", symbol: "0x", name: "0x" };
      },
    },
  });
  assert.equal(deployed.traceSupport, "present");
  assert.deepEqual(deployed.calls.slice(0, 2), ["receipts", "traces"]);

  requireDiscoveryFence();
  await bindWriterFence(writerFenceFromClaim(4663, 7, 1n), async () => {
    const discovery = new IntegratedDiscovery();
    await assert.rejects(() => collectContractBlock({
      enabled: true,
      chainId: 4663,
      number: 9n,
      hash: H(9),
      parentHash: H(8),
      provider: {
        async receipts() { return []; },
        async traces() { throw new Error("trace down"); },
      },
    }), /trace provider failed/);
    assert.equal(discovery.processedBlock, null);

    await discovery.applyBlock({
      chainId: 4663, number: 1n, hash: H(1), parentHash: H(0), timestamp: when,
      logs: [{ kind: "v2-pair", logIndex: 0, txHash: H(10), event: { token0: TOKEN0, token1: TOKEN1, pair: PAIR } },
        { kind: "v2-swap", logIndex: 1, txHash: H(11), pair: PAIR, event: { sender: SENDER, to: SENDER, amount0In: 1n, amount1In: 0n, amount0Out: 0n, amount1Out: 1n } }],
      scan: "enabled",
      contracts: covered.observation,
      metadata: covered.metadata,
    });
    await discovery.applyBlock({
      chainId: 4663, number: 2n, hash: H(2), parentHash: H(1), timestamp: when, logs: [],
      scan: "enabled",
      contracts: deployed.observation,
      metadata: deployed.metadata,
    });
    await discovery.applyBlock({
      chainId: 4663, number: 3n, hash: H(3), parentHash: H(2), timestamp: when, logs: [],
      scan: "enabled",
      contracts: unavailable.observation,
    });
    await discovery.applyBlock({
      chainId: 4663, number: 3n, hash: H(3), parentHash: H(2), timestamp: when, logs: [],
      contracts: unavailable.observation,
    });
    assert.equal(discovery.processedBlock, 3n);
    assert.equal(discovery.lastSwapBlock, 1n);
    assert.equal(discovery.store.getCheckpoint("4663:uniswap-v2")?.lastBlock, 3n);
    assert.equal(discovery.store.getCheckpoint("4663:uniswap-v4")?.lastBlock, 3n);
    assert.equal(discovery.store.getCheckpoint("4663:uniswap-v3"), undefined);
    assert.equal(discovery.store.swaps.size, 1);
    assert.equal(discovery.contracts.contracts.find((row) => row.normalizedAddress === DEPLOYED.toLowerCase())?.classification, "erc20_like");
    assert.equal(discovery.contracts.contracts.some((row) => row.detectionSource === "trace_create2"), true);
    assert.equal(discovery.contracts.contracts.some((row) => row.normalizedAddress === addr(0x66)), false);
    assert.equal(discovery.contracts.cursor.exhaustiveBlock, 2n);
    assert.equal(discovery.contracts.cursor.lastReceiptBlock, 3n);
    assert.equal(discovery.contracts.cursor.completeness, "incomplete");

    const before = discovery.processedBlock;
    await assert.rejects(() => discovery.applyBlock({
      chainId: 4663, number: 4n, hash: H(4), parentHash: H(3), timestamp: when,
      logs: [{ kind: "v2-swap", logIndex: 0, txHash: H(40), pair: PAIR, event: { sender: SENDER, to: SENDER, amount0In: 1n, amount1In: 0n, amount0Out: 0n, amount1Out: 1n } }],
      scan: "enabled",
      receiptsAvailable: false,
    }), /receipt coverage incomplete/);
    assert.equal(discovery.processedBlock, before);
    assert.equal(discovery.store.swaps.size, 1);
    assert.equal(discovery.contracts.cursor.lastReceiptBlock, 3n);

    discovery.reorg({ number: 1n, hash: H(1) }, []);
    assert.equal(discovery.processedBlock, 1n);
    assert.equal(discovery.lastSwapBlock, 1n);
    assert.equal(discovery.store.getCheckpoint("4663:uniswap-v2")?.lastBlock, 1n);
    assert.equal(discovery.store.getCheckpoint("4663:uniswap-v4")?.lastBlock, 1n);
    assert.equal(discovery.contracts.contracts.find((row) => row.normalizedAddress === DEPLOYED.toLowerCase())?.canonicalStatus, "reorged");
  });

  const token = "a".repeat(32);
  assert.equal(discoveryAuth(`Bearer ${token}`, token), true);
  assert.equal(discoveryAuth("Bearer short", token), false);
  assert.equal(DISCOVERY_CACHE_CONTROL, "no-store");
  assert.equal(boundedDiscoveryLimit(1000), DISCOVERY_RESPONSE_LIMIT);
  assert.equal(rejectWrongChain("/markets/46630/uniswap-v2/0x11"), true);
  assert.equal(discoveryRoute("/status").kind, "status");
  assert.equal(discoveryRoute(`/contracts/${DEPLOYED}`).kind, "contract");
  assert.equal(discoveryRoute("/markets/4663/uniswap-v3/0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb").kind, "market");
  console.log("validate-discovery-read-path: ok (injected scan, empty blocks, no RPC)");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => resetDiscoveryFenceForTests());
