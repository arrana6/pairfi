/**
 * Explicit historical V2 Swap/Sync/Mint/Burn replay.
 * Invoked only by `pnpm discovery:replay`. The live indexer does not start it.
 * It boots through the same writer lock, fence, and activation constants.
 * With those constants false, this process exits before RPC or the database.
 */
import "dotenv/config";
import { pathToFileURL } from "node:url";
import type { Log, PublicClient } from "viem";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";
import { CanonicalAdvanceRefused, assessIndexerWindow } from "@/lib/discovery/canonical-advance";
import { canonicalJournal } from "@/lib/discovery/canonical-journal";
import { decodeV2Burn, decodeV2Mint, decodeV2Swap, decodeV2Sync } from "@/lib/discovery/events";
import { completeCanonicalHeaders, type HistoricalV2EventDraft } from "@/lib/discovery/historical-store";
import type { CanonicalRecord } from "@/lib/discovery/canonical-store";
import {
  REPLAY_MAX_PAIRS,
  hashAtAncestor,
  poolDiscoveryCoverageBlock,
  resolveHistoricalReplayControls,
  runHistoricalReplayLoop,
  type ReplayControls,
  type ReplayMaterial,
  type ReplayReport,
} from "@/lib/discovery/historical-replay";
import { V2_EVENT_VENUE_ID, scanV2HistoricalEvents } from "@/lib/discovery/historical-events";
import { liveCatalogReader } from "@/lib/discovery/live-catalog-db";
import { createDiscoveryClient } from "@/lib/discovery/live";
import { commitHistoricalRewind, commitVerifiedReplayWindow, loadCheckpoint } from "@/lib/discovery/persist";
import {
  MemoryV2LiquidityStore,
  liquidityDraftFromLog,
  verifiedV2PairSet,
  type HistoricalV2LiquidityDraft,
} from "@/lib/discovery/v2";
import { formatRpcError, withRpcRetry } from "@/lib/discovery/rpc";
import { historyCheckpointVenueId, provenVenueStartBlock } from "@/lib/discovery/start-blocks";
import { discoveryProjector } from "@/lib/indexer/canonical";
import { bootDiscoveryWriter, type DiscoveryWriterConnect } from "@/lib/discovery/writer-startup";
import { DISCOVERY_WRITER_CHAIN_ID } from "@/lib/discovery/writer-controls";

async function blockHeader(client: PublicClient, cache: Map<bigint, { timestamp: Date; hash: string; parentHash: string }>, block: bigint) {
  const cached = cache.get(block);
  if (cached) return cached;
  const header = await client.getBlock({ blockNumber: block });
  const timestamp = new Date(Number(header.timestamp) * 1000);
  if (!header.hash || !header.parentHash || !Number.isFinite(timestamp.getTime())) {
    throw new Error(`Block ${block.toString()} has no canonical header. Replay stopped without moving the event cursor.`);
  }
  const row = { timestamp, hash: header.hash.toLowerCase(), parentHash: header.parentHash.toLowerCase() };
  cache.set(block, row);
  return row;
}

async function loadReplayPairs(chainId: number): Promise<{ pairs: string[]; complete: boolean }> {
  const pairs: string[] = [];
  for await (const pair of liveCatalogReader(chainId).v2PairAddresses()) {
    pairs.push(pair);
    if (pairs.length > REPLAY_MAX_PAIRS) return { pairs: [], complete: false };
  }
  return { pairs, complete: true };
}

async function materializeLogs(
  client: PublicClient,
  chainId: number,
  logs: Log[],
  verifiedPairs: ReadonlySet<string>,
): Promise<ReplayMaterial> {
  const headers = new Map<bigint, { timestamp: Date; hash: string; parentHash: string }>();
  const events: HistoricalV2EventDraft[] = [];
  const liquidityEvents: HistoricalV2LiquidityDraft[] = [];
  for (const log of logs) {
    if (log.blockNumber == null || log.transactionHash == null || log.logIndex == null || typeof log.data !== "string" || !log.topics) {
      throw new Error("Historical replay received a log the scanner had already accepted.");
    }
    const header = await blockHeader(client, headers, log.blockNumber);
    const body = { data: log.data, topics: log.topics };
    const swap = decodeV2Swap(body);
    const sync = swap ? null : decodeV2Sync(body);
    const mint = swap || sync ? null : decodeV2Mint(body);
    const burn = swap || sync || mint ? null : decodeV2Burn(body);
    if (!swap && !sync && !mint && !burn) throw new Error("Historical replay could not decode a log the scanner accepted.");
    const base = {
      chainId,
      poolAddress: log.address.toLowerCase(),
      blockNumber: log.blockNumber,
      blockHash: header.hash,
      parentHash: header.parentHash,
      txHash: log.transactionHash.toLowerCase(),
      logIndex: log.logIndex,
      timestamp: header.timestamp,
    };
    if (swap) {
      events.push({
        ...base,
        kind: "swap",
        sender: swap.sender.toLowerCase(),
        recipient: swap.to.toLowerCase(),
        amount0In: swap.amount0In.toString(),
        amount1In: swap.amount1In.toString(),
        amount0Out: swap.amount0Out.toString(),
        amount1Out: swap.amount1Out.toString(),
        reserve0: null,
        reserve1: null,
      });
    } else if (sync) {
      events.push({
        ...base,
        kind: "sync",
        sender: null,
        recipient: null,
        amount0In: null,
        amount1In: null,
        amount0Out: null,
        amount1Out: null,
        reserve0: sync.reserve0.toString(),
        reserve1: sync.reserve1.toString(),
      });
    } else {
      const draft = liquidityDraftFromLog({
        chainId,
        log: {
          address: log.address,
          data: log.data,
          topics: log.topics,
          blockNumber: log.blockNumber,
          blockHash: header.hash,
          parentHash: header.parentHash,
          logIndex: log.logIndex,
          transactionHash: log.transactionHash,
          timestamp: header.timestamp,
        },
        parentHash: header.parentHash,
        verifiedPairs,
      });
      if (!draft) throw new Error("Historical replay refused a Mint or Burn from an unverified pair.");
      liquidityEvents.push(draft);
    }
  }
  return { events, liquidityEvents, unmapped: 0 };
}

export async function runDiscoveryHistoricalReplay(input: {
  client: PublicClient;
  controls: ReplayControls;
  assertHeld: () => Promise<void> | void;
}): Promise<ReplayReport> {
  if (input.controls.to < provenVenueStartBlock("uniswap-v2")) {
    throw new Error("Historical replay ends before the proven V2 factory block. Refusing to invent earlier coverage.");
  }
  const rpcChain = await withRpcRetry(() => input.client.getChainId());
  if (rpcChain !== ROBINHOOD_CHAIN_ID) {
    throw new Error(`DISCOVERY_RPC_URL returned chain ${rpcChain}, expected ${ROBINHOOD_CHAIN_ID}.`);
  }
  const chainId = DISCOVERY_WRITER_CHAIN_ID;
  const [live, history, events] = await Promise.all([
    loadCheckpoint(chainId, "uniswap-v2"),
    loadCheckpoint(chainId, historyCheckpointVenueId("uniswap-v2")),
    loadCheckpoint(chainId, V2_EVENT_VENUE_ID),
  ]);
  const liquidityStore = new MemoryV2LiquidityStore();
  let verifiedPairs = verifiedV2PairSet([]);
  return runHistoricalReplayLoop({
    chainId,
    controls: input.controls,
    poolBlock: poolDiscoveryCoverageBlock([live, history]),
    eventCheckpoint: events ?? null,
    now: () => new Date(),
    assertHeld: input.assertHeld,
    loadPairs: async () => {
      const loaded = await loadReplayPairs(chainId);
      verifiedPairs = verifiedV2PairSet(loaded.pairs);
      return loaded;
    },
    assess: async (from, to, checkpointBlock) => {
      const assessed = await assessIndexerWindow({
        chainId,
        venueId: V2_EVENT_VENUE_ID,
        from,
        to,
        checkpointBlock,
        durable: true,
        readHeader: (number) => input.client.getBlock({ blockNumber: number }),
      });
      if (assessed.rewound) {
        const headers = canonicalJournal.list(discoveryProjector(chainId, V2_EVENT_VENUE_ID));
        return { ...assessed, ancestorHash: hashAtAncestor(headers, assessed.ancestor) };
      }
      const headers = new Map<bigint, { timestamp: Date; hash: string; parentHash: string }>();
      const readHeader = async (number: bigint): Promise<CanonicalRecord> => {
        const header = await blockHeader(input.client, headers, number);
        return { number, hash: header.hash, parentHash: header.parentHash, timestamp: header.timestamp };
      };
      const seed = [...assessed.record];
      if (checkpointBlock != null && !seed.some((header) => header.number === checkpointBlock)) {
        seed.push(await readHeader(checkpointBlock));
      }
      const record = await completeCanonicalHeaders({ from, to, seed, readHeader });
      return { rewound: false, ancestor: null, ancestorHash: null, record };
    },
    scan: (pairs, from, to) => scanV2HistoricalEvents({
      client: input.client,
      chainId,
      pairs,
      fromBlock: from,
      toBlock: to,
      catalogScanned: true,
    }),
    materialize: (logs) => materializeLogs(input.client, chainId, logs, verifiedPairs),
    commit: (checkpoint, events, canonical, liquidityEvents) =>
      commitVerifiedReplayWindow({ checkpoint, events, canonical, liquidityEvents }),
    commitLiquidity: (rows) => {
      for (const row of rows) {
        const written = liquidityStore.write(row);
        if (written === "conflict") {
          throw new Error(`Historical V2 liquidity event ${row.txHash}:${row.logIndex} conflicts with the stored row.`);
        }
      }
    },
    rewind: (checkpoint, ancestorNumber, ancestorHash) => commitHistoricalRewind({
      checkpoint,
      ancestorNumber,
      ancestorHash,
    }).then(() => undefined),
    rewindLiquidity: (ancestorNumber, ancestorHash) => {
      liquidityStore.invalidateFork({ chainId, ancestorNumber, ancestorHash });
    },
    recordCanonical: (headers) => {
      canonicalJournal.record(discoveryProjector(chainId, V2_EVENT_VENUE_ID), headers);
    },
  });
}

export async function startDiscoveryHistoricalReplay(hooks: {
  createClient?: () => PublicClient;
  connect?: DiscoveryWriterConnect;
} = {}): Promise<ReplayReport> {
  const controls = resolveHistoricalReplayControls(process.env);
  return bootDiscoveryWriter(async (lock) => {
    const client = (hooks.createClient ?? createDiscoveryClient)();
    return runDiscoveryHistoricalReplay({
      client,
      controls,
      assertHeld: () => lock.assertHeld(),
    });
  }, { connect: hooks.connect });
}

async function main() {
  const report = await startDiscoveryHistoricalReplay();
  console.log(JSON.stringify({
    source: "discovery-replay",
    chainId: ROBINHOOD_CHAIN_ID,
    stop: report.stop,
    reason: report.reason,
    windows: report.windows,
    eventBlock: report.eventBlock?.toString() ?? null,
    eventCoverageVerified: report.eventCoverageVerified,
    metricsDerived: report.metricsDerived,
    observed: report.evidence?.observed ?? null,
    durable: report.evidence?.durable ?? null,
    excludedByRetention: report.evidence?.excludedByRetention ?? null,
    syncsObserved: report.evidence?.syncsObserved ?? null,
  }));
  if (report.stop !== "completed-range" && report.stop !== "max-windows") process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    if (err instanceof CanonicalAdvanceRefused) {
      console.error(err.message);
      process.exit(2);
    }
    console.error(formatRpcError(err));
    process.exit(1);
  });
}
