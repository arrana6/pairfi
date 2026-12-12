/**
 * Offline contract discovery. Fixtures only. No PostgreSQL and no RPC.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lookupContractIdentity, CA_LOOKUP_MAX_CALLS, CA_LOOKUP_MAX_IN_FLIGHT, CA_LOOKUP_TIMEOUT_MS, classifyContractEvidence, type ReadOnlyChainProvider } from "../lib/discovery/ca-chain-lookup";
import { MemoryContractCatalog, commitContractDiscovery, rewindContractDiscovery } from "../lib/discovery/contract-catalog";
import { CONTRACT_DETECTION_LIMITS, CONTRACT_DISCOVERY_INDEXER_ENABLED, type ContractBlockObservation } from "../lib/discovery/contract-creation";
import { bindWriterFence, requireDiscoveryFence, resetDiscoveryFenceForTests, writerFenceFromClaim, WriterFenceStale } from "../lib/discovery/writer-fence";

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const C = "0x3333333333333333333333333333333333333333";
const D = "0x4444444444444444444444444444444444444444";
const FACTORY = "0x5555555555555555555555555555555555555555";
const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const TX = (n: number) => H(0xa0 + n);

function abiString(value: string): string {
  const hex = Buffer.from(value, "utf8").toString("hex").padEnd(64, "0");
  const length = value.length.toString(16).padStart(64, "0");
  const offset = (32).toString(16).padStart(64, "0");
  return `0x${offset}${length}${hex}`;
}

function abiUint(value: number): string {
  return `0x${value.toString(16).padStart(64, "0")}`;
}

function block(partial: Partial<ContractBlockObservation> & Pick<ContractBlockObservation, "number" | "hash" | "parentHash">): ContractBlockObservation {
  return {
    chainId: 4663,
    receipts: [],
    traces: null,
    ...partial,
  };
}

const tokenMeta = {
  code: "0x60806040",
  decimals: abiUint(18),
  symbol: abiString("ABC"),
  name: abiString("Example"),
};
const proxyCode = `0x363d3d373d3d3d363d73${A.slice(2)}5af43d82803e903d91602b57fd5bf3`;

async function main() {
  requireDiscoveryFence();
  const fence = writerFenceFromClaim(4663, 7, 1n);
  await bindWriterFence(fence, async () => {
    assert.equal(CONTRACT_DISCOVERY_INDEXER_ENABLED, false);
    assert.equal(CONTRACT_DETECTION_LIMITS.exhaustive.includes("both receipts and traces"), true);
    const catalogSource = readFileSync(new URL("../lib/discovery/contract-catalog.ts", import.meta.url), "utf8");
    const creationSource = readFileSync(new URL("../lib/discovery/contract-creation.ts", import.meta.url), "utf8");
    assert.equal(catalogSource.includes("prisma"), false);
    assert.equal(creationSource.includes("http("), false);
    const sql = readFileSync(new URL("../docs/discovery/discovery-contract-v1.sql", import.meta.url), "utf8");
    assert.match(sql, /NOT APPLIED/);
    assert.match(sql, /verificationState" = 'unverified'/);
    assert.match(sql, /completeness" <> 'exhaustive'/);

    const dex = { lastBlock: 9n };
    const top = new MemoryContractCatalog();
    const deployed = await commitContractDiscovery({
      catalog: top,
      blocks: [block({
        number: 10n,
        hash: H(10),
        parentHash: H(9),
        receipts: [{ txHash: TX(1), txIndex: 0, status: "success", to: null, contractAddress: A, input: "0x60806040" }],
      })],
      metadata: new Map([[A, tokenMeta]]),
    });
    assert.equal(deployed.contracts.length, 1);
    assert.equal(deployed.contracts[0]?.detectionSource, "top_level_receipt");
    assert.equal(deployed.contracts[0]?.classification, "erc20_like");
    assert.equal(deployed.contracts[0]?.verificationState, "unverified");
    assert.equal(deployed.contracts[0]?.legitimacyProven, false);
    assert.equal(deployed.contracts[0]?.tradable, false);
    assert.equal(deployed.cursor.completeness, "top_level_only");
    assert.equal(deployed.cursor.exhaustiveBlock, null);
    assert.equal(top.dexWrites, 0);
    assert.equal(dex.lastBlock, 9n);

    const failed = new MemoryContractCatalog();
    const reverted = await commitContractDiscovery({
      catalog: failed,
      blocks: [block({
        number: 10n,
        hash: H(10),
        parentHash: H(9),
        receipts: [{ txHash: TX(2), txIndex: 1, status: "reverted", to: null, contractAddress: A }],
        traces: [{ txHash: TX(2), kind: "create", success: true, address: A }],
      })],
    });
    assert.equal(reverted.contracts.length, 0);
    assert.equal(reverted.cursor.lastReceiptBlock, 10n);
    assert.equal(reverted.cursor.completeness, "exhaustive");

    const created = new MemoryContractCatalog();
    const internal = await commitContractDiscovery({
      catalog: created,
      blocks: [block({
        number: 4n,
        hash: H(4),
        parentHash: H(3),
        receipts: [{ txHash: TX(3), txIndex: 0, status: "success", to: FACTORY, contractAddress: null, input: "0xcreate" }],
        traces: [{ txHash: TX(3), kind: "create", success: true, address: B }],
      })],
    });
    assert.equal(internal.contracts.length, 1);
    assert.equal(internal.contracts[0]?.normalizedAddress, B);
    assert.equal(internal.contracts[0]?.detectionSource, "trace_create");
    assert.equal(internal.cursor.completeness, "exhaustive");
    assert.equal(internal.cursor.exhaustiveBlock, 4n);

    const create2 = new MemoryContractCatalog();
    const second = await commitContractDiscovery({
      catalog: create2,
      blocks: [block({
        number: 5n,
        hash: H(5),
        parentHash: H(4),
        receipts: [{ txHash: TX(4), txIndex: 0, status: "success", to: FACTORY, contractAddress: null }],
        traces: [{ txHash: TX(4), kind: "create2", success: true, address: C }],
      })],
    });
    assert.equal(second.contracts[0]?.detectionSource, "trace_create2");
    assert.equal(second.contracts[0]?.classification, "unknown");

    const untraced = new MemoryContractCatalog();
    const missing = await commitContractDiscovery({
      catalog: untraced,
      blocks: [block({
        number: 6n,
        hash: H(6),
        parentHash: H(5),
        receipts: [{ txHash: TX(5), txIndex: 0, status: "success", to: FACTORY, contractAddress: null, input: "0x6080604052" }],
        traces: null,
      })],
    });
    assert.equal(missing.contracts.length, 0);
    assert.equal(missing.cursor.traceSupport, "unsupported");
    assert.equal(missing.cursor.completeness, "top_level_only");
    assert.equal(missing.cursor.exhaustiveBlock, null);

    const many = new MemoryContractCatalog();
    const multi = await commitContractDiscovery({
      catalog: many,
      blocks: [block({
        number: 7n,
        hash: H(7),
        parentHash: H(6),
        receipts: [{ txHash: TX(6), txIndex: 2, status: "success", to: null, contractAddress: A }],
        traces: [
          { txHash: TX(6), kind: "create", success: true, address: B },
          { txHash: TX(6), kind: "create2", success: true, address: C },
          { txHash: TX(6), kind: "call", success: true, address: D },
        ],
        factoryEvents: [
          { txHash: TX(6), logIndex: 1, contractAddress: D, verified: false },
          { txHash: TX(6), logIndex: 2, contractAddress: D, verified: true },
        ],
      })],
      metadata: new Map([
        [A, tokenMeta],
        [B, { code: "0x60806040", decimals: "0x", symbol: "0x", name: "0x" }],
        [C, { code: proxyCode, decimals: tokenMeta.decimals, symbol: tokenMeta.symbol, name: tokenMeta.name }],
      ]),
    });
    assert.equal(multi.contracts.length, 4);
    assert.equal(multi.contracts.filter((row) => row.creationTxHash === TX(6)).length, 4);
    const byAddress = new Map(multi.contracts.map((row) => [row.normalizedAddress, row]));
    assert.equal(byAddress.get(A)?.classification, "erc20_like");
    assert.equal(byAddress.get(B)?.classification, "non_token");
    assert.equal(byAddress.get(C)?.classification, "proxy_incomplete");
    assert.equal(byAddress.get(C)?.legitimacyProven, false);
    assert.equal(byAddress.get(D)?.detectionSource, "factory_event");
    assert.equal(byAddress.get(D)?.classification, "unknown");
    assert.equal(classifyContractEvidence({ code: null }).classification, "unknown");

    const replay = await commitContractDiscovery({
      catalog: many,
      blocks: [block({
        number: 7n,
        hash: H(7),
        parentHash: H(6),
        receipts: [{ txHash: TX(6), txIndex: 2, status: "success", to: null, contractAddress: A }],
        traces: [
          { txHash: TX(6), kind: "create", success: true, address: B },
          { txHash: TX(6), kind: "create2", success: true, address: C },
        ],
        factoryEvents: [{ txHash: TX(6), logIndex: 2, contractAddress: D, verified: true }],
      })],
    });
    assert.equal(replay.contracts.length, 4);
    assert.equal(replay.cursor.tipBlock, 7n);

    const chain = new MemoryContractCatalog();
    await commitContractDiscovery({
      catalog: chain,
      blocks: [
        block({
          number: 1n,
          hash: H(1),
          parentHash: H(0),
          receipts: [{ txHash: TX(7), txIndex: 0, status: "success", to: null, contractAddress: A }],
          traces: [],
        }),
        block({
          number: 2n,
          hash: H(2),
          parentHash: H(1),
          receipts: [{ txHash: TX(8), txIndex: 0, status: "success", to: null, contractAddress: B }],
          traces: [],
        }),
        block({
          number: 3n,
          hash: H(3),
          parentHash: H(2),
          receipts: [{ txHash: TX(9), txIndex: 0, status: "success", to: null, contractAddress: C }],
          traces: [],
        }),
      ],
    });
    const reorg = await rewindContractDiscovery({
      catalog: chain,
      ancestor: { number: 2n, hash: H(2) },
      replacement: [block({
        number: 3n,
        hash: H(30),
        parentHash: H(2),
        receipts: [{ txHash: TX(10), txIndex: 0, status: "success", to: null, contractAddress: D }],
        traces: [],
      })],
    });
    const canonical = reorg.contracts.filter((row) => row.canonicalStatus === "canonical").map((row) => row.normalizedAddress);
    assert.deepEqual(canonical.sort(), [A, B, D].sort());
    assert.equal(reorg.contracts.find((row) => row.normalizedAddress === C)?.canonicalStatus, "reorged");
    assert.equal(reorg.cursor.tipHash, H(30));
    assert.equal(reorg.cursor.tipBlock, 3n);
    await assert.rejects(
      () => rewindContractDiscovery({
        catalog: chain,
        ancestor: { number: 1n, hash: H(99) },
        replacement: [],
      }),
      /not in the canonical journal/,
    );
    assert.equal(chain.snapshot().cursor.tipHash, H(30));

    const stale = new MemoryContractCatalog();
    stale.acceptedEpoch = 2n;
    await assert.rejects(
      () => commitContractDiscovery({
        catalog: stale,
        blocks: [block({
          number: 1n,
          hash: H(1),
          parentHash: H(0),
          receipts: [{ txHash: TX(1), txIndex: 0, status: "success", to: null, contractAddress: A }],
        })],
      }),
      (error: unknown) => error instanceof WriterFenceStale,
    );
    assert.equal(stale.snapshot().contracts.length, 0);
    assert.equal(stale.snapshot().cursor.tipBlock, null);

    const atomic = new MemoryContractCatalog();
    assert.throws(
      () => atomic.commit(fence, (draft) => {
        draft.contracts.push({
          chainId: 4663,
          normalizedAddress: A,
          creationTxHash: TX(1),
          creationBlock: 1n,
          creationBlockHash: H(1),
          creationTxIndex: 0,
          detectionSource: "top_level_receipt",
          classification: "unknown",
          metadataStatus: "not_read",
          verificationState: "unverified",
          canonicalStatus: "canonical",
          legitimacyProven: false,
          tradable: false,
        });
        draft.cursor.tipBlock = 1n;
        throw new Error("cursor write failed");
      }),
      /cursor write failed/,
    );
    assert.equal(atomic.snapshot().contracts.length, 0);
    assert.equal(atomic.snapshot().cursor.tipBlock, null);
    assert.equal(dex.lastBlock, 9n);

    const foreign = new MemoryContractCatalog();
    await assert.rejects(
      () => commitContractDiscovery({
        catalog: foreign,
        blocks: [block({
          chainId: 46630,
          number: 1n,
          hash: H(1),
          parentHash: H(0),
          receipts: [{ txHash: TX(1), txIndex: 0, status: "success", to: null, contractAddress: A }],
        })],
      }),
      /other than 4663/,
    );
    assert.equal(foreign.snapshot().contracts.length, 0);

    const indexedReader = throwingReader();
    const indexed = await lookupContractIdentity({
      query: A,
      catalog: {
        async findIndexed() {
          return { assets: 1, markets: [{ venue: "uniswap-v3", poolId: H(8) }] };
        },
      },
      env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
      reader: indexedReader.reader,
    });
    assert.equal(indexed.standing, "indexed_with_market");
    assert.equal(indexed.calls, 0);
    assert.equal(indexedReader.calls, 0);

    const discovered = await lookupContractIdentity({
      query: A.toUpperCase().replace("0X", "0x"),
      catalog: {
        async findIndexed() {
          return { assets: 0, markets: [] };
        },
        async findDiscovered() {
          return { classification: "erc20_like", canonical: true };
        },
      },
      env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
      reader: throwingReader().reader,
    });
    assert.equal(discovered.standing, "discovered_without_market");
    assert.equal(discovered.evidence, "discovered_without_market");
    assert.equal(discovered.calls, 0);
    assert.equal(discovered.legitimacyProven, false);
    assert.equal(discovered.supportedToken, true);

    let now = 0;
    const seen: string[] = [];
    const budgetReader: ReadOnlyChainProvider = {
      async chainId() {
        now += 300;
        seen.push("chain");
        return 4663;
      },
      async blockNumber() {
        now += 300;
        seen.push("block");
        return 8;
      },
      async getCode() {
        now += 300;
        seen.push("code");
        return "0x60806040";
      },
      async call() {
        seen.push("call");
        return tokenMeta.decimals;
      },
    };
    const timed = await lookupContractIdentity({
      query: A,
      catalog: { async findIndexed() { return { assets: 0, markets: [] }; } },
      env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
      reader: budgetReader,
      clock: () => now,
    });
    assert.deepEqual(seen, ["chain", "block", "code"]);
    assert.equal(timed.timedOut, true);
    assert.equal(timed.standing, "unavailable");
    assert.equal(timed.contractExists, null);
    assert.equal(timed.calls <= CA_LOOKUP_MAX_CALLS, true);
    assert.equal(CA_LOOKUP_MAX_IN_FLIGHT, 1);
    assert.equal(CA_LOOKUP_TIMEOUT_MS, 800);

    const unknown = await lookupContractIdentity({
      query: D,
      catalog: {
        async findIndexed() { return { assets: 0, markets: [] }; },
        async findDiscovered() { return { classification: "unknown", canonical: true }; },
      },
      env: {},
    });
    assert.equal(unknown.standing, "unknown");
    assert.equal(unknown.contractExists, true);

    const absent = await lookupContractIdentity({
      query: D,
      catalog: { async findIndexed() { return { assets: 0, markets: [] }; } },
      env: {},
    });
    assert.equal(absent.standing, "disabled");
    assert.equal(absent.contractExists, null);

    const pool = await lookupContractIdentity({
      query: H(12),
      catalog: { async findIndexed() { return { assets: 1, markets: [{ venue: "uniswap-v4", poolId: H(12) }] }; } },
      env: { DISCOVERY_CA_CHAIN_LOOKUP: "1" },
      reader: throwingReader().reader,
    });
    assert.equal(pool.standing, "v4_pool_id");
    assert.equal(pool.calls, 0);
  });
  console.log("validate-discovery-contracts: ok");
}

function throwingReader(): { reader: ReadOnlyChainProvider; calls: number } {
  const state = { calls: 0 };
  return {
    state,
    get calls() {
      return state.calls;
    },
    reader: {
      async chainId() {
        state.calls += 1;
        throw new Error("rpc");
      },
      async blockNumber() {
        state.calls += 1;
        throw new Error("rpc");
      },
      async getCode() {
        state.calls += 1;
        throw new Error("rpc");
      },
      async call() {
        state.calls += 1;
        throw new Error("rpc");
      },
    },
  } as { reader: ReadOnlyChainProvider; calls: number };
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    resetDiscoveryFenceForTests();
  });
