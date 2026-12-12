/**
 * One in-memory commit path for venue logs and contract observations.
 * It uses the existing engine and the contract adapter. It does not open RPC.
 * The live poller does not call it, and contract scanning stays disabled.
 */
import { CANONICAL_REORG_BOUND } from "@/lib/indexer/canonical";
import { DISCOVERY_HEAD_PUBLICATION_ENABLED } from "@/lib/discovery/head-publication";
import { METADATA_STATUS, USDG_ADDRESS, WETH_ADDRESS } from "@/lib/discovery/constants";
import {
  applyContractBlocks,
  emptyContractDiscoveryState,
  rewindContractBlocks,
  type ContractBlockObservation,
  type ContractDiscoveryState,
  type ContractMetadataEvidence,
} from "@/lib/discovery/contract-creation";
import { DiscoveryEngine, MemoryDiscoveryStore } from "@/lib/discovery/engine";
import { forgetOrphanedEvidence } from "@/lib/discovery/canonical-rewind";
import { WriterFenceRequired, assertDiscoveryFencePresent, currentWriterFence } from "@/lib/discovery/writer-fence";
import { checkpointId } from "@/lib/discovery/identity";
import type { V2PairCreatedDecoded, V2SwapDecoded, V2SyncDecoded, V3PoolCreatedDecoded, V3SwapDecoded, V4InitializeEvent, V4SwapDecoded } from "@/lib/discovery/types";
import { discoveryVenueRegistry, livePollerEnabled } from "@/lib/discovery/venue-registry";

export type IntegratedLog =
  | { kind: "v2-pair"; logIndex: number; txHash: string; event: V2PairCreatedDecoded }
  | { kind: "v2-swap"; logIndex: number; txHash: string; pair: string; event: V2SwapDecoded }
  | { kind: "v2-sync"; logIndex: number; txHash: string; pair: string; event: V2SyncDecoded }
  | { kind: "v3-pool"; logIndex: number; txHash: string; event: V3PoolCreatedDecoded }
  | { kind: "v3-swap"; logIndex: number; txHash: string; pool: string; event: V3SwapDecoded }
  | { kind: "v4-init"; logIndex: number; txHash: string; event: V4InitializeEvent }
  | { kind: "v4-swap"; logIndex: number; txHash: string; event: V4SwapDecoded };

export type IntegratedBlock = {
  chainId: number;
  number: bigint;
  hash: string;
  parentHash: string;
  timestamp: Date;
  logs: IntegratedLog[];
  contracts?: ContractBlockObservation | null;
  metadata?: ReadonlyMap<string, ContractMetadataEvidence>;
  failContractWrite?: boolean;
  /** Offline proof of the enabled scanner. The production flag is not this field. */
  scan?: "disabled" | "enabled";
  receiptsAvailable?: boolean;
};

export class IntegratedDiscovery {
  readonly store = new MemoryDiscoveryStore();
  readonly engine = new DiscoveryEngine(this.store, async () => ({
    name: "Token",
    symbol: "TKN",
    decimals: 18,
    totalSupply: null,
    status: METADATA_STATUS.RESOLVED,
    error: null,
  }));
  contracts: ContractDiscoveryState = emptyContractDiscoveryState();
  order: string[] = [];
  canonical: { number: bigint; hash: string }[] = [];
  /** Last block whose logs, including an empty range, were fully processed. */
  processedBlock: bigint | null = null;
  /** Last block that contained a swap. Independent of processedBlock. */
  lastSwapBlock: bigint | null = null;

  async applyBlock(block: IntegratedBlock): Promise<void> {
    heldFence();
    if (block.chainId !== 4663) throw new Error("Integrated discovery refuses a chain other than 4663.");
    const draft = cloneContracts(this.contracts);
    if (block.failContractWrite) throw new Error("contract catalog write failed");
    if (block.scan === "enabled" && block.receiptsAvailable === false) {
      throw new Error("receipt coverage incomplete");
    }
    if (this.canonical.some((row) => row.number === block.number && row.hash === block.hash)) return;
    if (block.contracts && (block.contracts.hash !== block.hash || block.contracts.number !== block.number)) {
      throw new Error("Contract observation does not match the canonical block.");
    }
    if (block.contracts) applyContractBlocks(draft, [block.contracts], block.metadata);
    const logs = [...block.logs].sort((a, b) => a.logIndex - b.logIndex);
    for (const log of logs) {
      await this.applyLog(block, log);
      this.order.push(`${block.number}:${log.logIndex}:${log.kind}`);
    }
    this.contracts = draft;
    this.canonical.push({ number: block.number, hash: block.hash });
    this.processedBlock = block.number;
    if (logs.some((log) => log.kind === "v2-swap" || log.kind === "v3-swap" || log.kind === "v4-swap")) {
      this.lastSwapBlock = block.number;
    }
    const touched = new Set(logs.map(venueOf));
    const venues = new Set<"uniswap-v2" | "uniswap-v3" | "uniswap-v4">(["uniswap-v2", "uniswap-v4", ...touched]);
    for (const venueId of venues) {
      if (venueId === "uniswap-v3" && !touched.has("uniswap-v3")) continue;
      const id = checkpointId(4663, venueId);
      const current = this.store.getCheckpoint(id);
      this.store.upsertCheckpoint({
        id,
        chainId: 4663,
        venueId,
        lastBlock: block.number,
        safeBlock: current?.safeBlock ?? block.number,
        startBlock: current?.startBlock ?? block.number,
      });
    }
  }

  reorg(ancestor: { number: bigint; hash: string }, replacement: IntegratedBlock[]): void {
    heldFence();
    const tip = this.canonical.at(-1);
    if (!tip) throw new Error("Integrated discovery has no tip.");
    if (tip.number - ancestor.number > CANONICAL_REORG_BOUND) {
      throw new Error("Integrated reorg is outside the shallow canonical bound.");
    }
    if (!this.canonical.some((row) => row.number === ancestor.number && row.hash === ancestor.hash)) {
      throw new Error("Integrated reorg ancestor is not canonical.");
    }
    const orphanNotBefore = replacement[0]?.timestamp ?? new Date(0);
    rewindContractBlocks(this.contracts, ancestor, []);
    for (const venueId of ["uniswap-v2", "uniswap-v3", "uniswap-v4"] as const) {
      forgetOrphanedEvidence(this.store, { chainId: 4663, venueId, ancestor: ancestor.number, orphanNotBefore });
    }
    this.canonical = this.canonical.filter((row) => row.number <= ancestor.number);
    this.processedBlock = this.canonical.at(-1)?.number ?? null;
    this.lastSwapBlock = null;
    for (const swap of this.store.swaps.values()) {
      if (this.lastSwapBlock == null || swap.blockNumber > this.lastSwapBlock) this.lastSwapBlock = swap.blockNumber;
    }
  }

  async applyReplacement(blocks: IntegratedBlock[]): Promise<void> {
    for (const block of blocks) await this.applyBlock(block);
  }

  persistedThrough(venueId: string): bigint {
    let max = 0n;
    for (const market of this.store.markets.values()) {
      if (market.venueId === venueId && market.createdBlock > max) max = market.createdBlock;
    }
    for (const swap of this.store.swaps.values()) {
      if (swap.marketId.startsWith(`4663:${venueId}:`) && swap.blockNumber > max) max = swap.blockNumber;
    }
    for (const snapshot of this.store.snapshots) {
      if (snapshot.marketId.startsWith(`4663:${venueId}:`) && snapshot.blockNumber > max) max = snapshot.blockNumber;
    }
    return max;
  }

  private async applyLog(block: IntegratedBlock, log: IntegratedLog): Promise<void> {
    const ctx = { timestamp: block.timestamp, txHash: log.txHash, logIndex: log.logIndex, blockNumber: block.number };
    if (log.kind === "v2-pair") await this.engine.ingestV2PairCreated(4663, log.event, ctx);
    else if (log.kind === "v2-swap") this.engine.ingestV2Swap(4663, log.pair, log.event, ctx);
    else if (log.kind === "v2-sync") this.engine.ingestV2Sync(4663, log.pair, log.event, ctx);
    else if (log.kind === "v3-pool") await this.engine.ingestV3PoolCreated(4663, log.event, ctx);
    else if (log.kind === "v3-swap") this.engine.ingestV3Swap(4663, log.pool, log.event, ctx);
    else if (log.kind === "v4-init") await this.engine.ingestV4Initialize(4663, log.event, ctx);
    else this.engine.ingestV4Swap(4663, log.event, ctx);
  }
}

export function discoveryReadModel(input: {
  chainId: number;
  markets: readonly { venueId: string; poolId: string }[];
  tokens: readonly { address: string }[];
  contracts: readonly { address: string; classification: string; canonical: boolean }[];
  coverage: { completeness: string; exhaustiveBlock: bigint | null; traceSupport: string } | null;
  databaseError?: boolean;
  rpcError?: boolean;
}) {
  const v3 = discoveryVenueRegistry().find((entry) => entry.venueId === "uniswap-v3");
  if (input.chainId === 46630) {
    return {
      chainId: 46630,
      chainRole: "native_testnet" as const,
      markets: [],
      tokens: [],
      contracts: [],
      liquidityEvidence: "historical" as const,
      liveLiquidityVerified: false,
      head: "unverified" as const,
      headPublicationEnabled: DISCOVERY_HEAD_PUBLICATION_ENABLED,
      contractCoverage: null,
      v3LivePoller: false,
      evidence: "isolated" as const,
    };
  }
  if (input.databaseError || input.rpcError) {
    return {
      chainId: input.chainId,
      chainRole: "discovery" as const,
      markets: input.markets,
      tokens: input.tokens,
      contracts: [],
      liquidityEvidence: "historical" as const,
      liveLiquidityVerified: false,
      head: "unavailable" as const,
      headPublicationEnabled: DISCOVERY_HEAD_PUBLICATION_ENABLED,
      contractCoverage: null,
      v3LivePoller: v3 ? livePollerEnabled(v3) : false,
      evidence: "unavailable" as const,
      contractExists: null,
    };
  }
  return {
    chainId: input.chainId,
    chainRole: "discovery" as const,
    markets: input.markets,
    tokens: input.tokens,
    contracts: input.contracts.filter((row) => row.canonical),
    liquidityEvidence: "historical" as const,
    liveLiquidityVerified: false,
    head: DISCOVERY_HEAD_PUBLICATION_ENABLED ? "published" : "unverified",
    headPublicationEnabled: DISCOVERY_HEAD_PUBLICATION_ENABLED,
    contractCoverage: input.coverage,
    v3LivePoller: v3 ? livePollerEnabled(v3) : false,
    evidence: "loaded" as const,
    quotes: { usdg: USDG_ADDRESS, weth: WETH_ADDRESS },
  };
}

function heldFence(): void {
  assertDiscoveryFencePresent();
  if (!currentWriterFence()) throw new WriterFenceRequired("Integrated discovery requires the current writer fence.");
}

function venueOf(log: IntegratedLog): "uniswap-v2" | "uniswap-v3" | "uniswap-v4" {
  if (log.kind.startsWith("v2")) return "uniswap-v2";
  if (log.kind.startsWith("v3")) return "uniswap-v3";
  return "uniswap-v4";
}

function cloneContracts(state: ContractDiscoveryState): ContractDiscoveryState {
  return {
    contracts: state.contracts.map((row) => ({ ...row })),
    headers: state.headers.map((row) => ({ ...row })),
    cursor: { ...state.cursor },
  };
}
