/**
 * Local filtered extraction for the shared Substreams package.
 *
 * This is an offline stand-in for a later compiled map module. It does not
 * install Substreams tooling, open a stream, or decode Uniswap events.
 */
import type { GraphSubstreamsBlockFixture, GraphSubstreamsLogFixture } from "../adapters/graph-substreams";
import { DiscoveryIngestError } from "../types";
import { isDiscoveryLog, SHARED_SUBSTREAMS_PACKAGE_ID, SHARED_SUBSTREAMS_TOPICS } from "./package";

export type SubstreamsRawLog = GraphSubstreamsLogFixture;

export type SubstreamsRawBlock = {
  number: bigint | number | string;
  hash: string;
  parentHash: string;
  timestamp: bigint | number | string;
  transactions?: Array<{ hash: string; from: string; to?: string | null }>;
  logs: SubstreamsRawLog[];
  receipts?: GraphSubstreamsBlockFixture["receipts"];
};

export type FilteredExtractionPass = "shared" | "uniswap-v2" | "uniswap-v3" | "uniswap-v4";

const V2_TOPICS = new Set<string>([
  SHARED_SUBSTREAMS_TOPICS.v2PairCreated,
  SHARED_SUBSTREAMS_TOPICS.v2Swap,
  SHARED_SUBSTREAMS_TOPICS.v2Sync,
  SHARED_SUBSTREAMS_TOPICS.v2Mint,
  SHARED_SUBSTREAMS_TOPICS.v2Burn,
]);
const V3_TOPICS = new Set<string>([
  SHARED_SUBSTREAMS_TOPICS.v3PoolCreated,
  SHARED_SUBSTREAMS_TOPICS.v3Swap,
  SHARED_SUBSTREAMS_TOPICS.v3Mint,
  SHARED_SUBSTREAMS_TOPICS.v3Burn,
]);
const V4_TOPICS = new Set<string>([
  SHARED_SUBSTREAMS_TOPICS.v4Initialize,
  SHARED_SUBSTREAMS_TOPICS.v4Swap,
  SHARED_SUBSTREAMS_TOPICS.v4ModifyLiquidity,
]);

function topic0(log: SubstreamsRawLog): string {
  return log.topics?.[0]?.trim().toLowerCase() ?? "";
}

function keepForPass(log: SubstreamsRawLog, pass: FilteredExtractionPass): boolean {
  if (!isDiscoveryLog(log)) return false;
  if (pass === "shared") return true;
  const topic = topic0(log);
  if (pass === "uniswap-v2") return V2_TOPICS.has(topic);
  if (pass === "uniswap-v3") return V3_TOPICS.has(topic);
  return V4_TOPICS.has(topic);
}

export function extractFilteredBlock(
  block: SubstreamsRawBlock,
  pass: FilteredExtractionPass = "shared",
): GraphSubstreamsBlockFixture {
  if (block.number == null || !block.hash || !block.parentHash || block.timestamp == null || !Array.isArray(block.logs)) {
    throw new DiscoveryIngestError("incomplete-response", "Substreams raw block is missing required fields.");
  }
  return {
    number: block.number,
    hash: block.hash,
    parentHash: block.parentHash,
    timestamp: block.timestamp,
    transactions: block.transactions,
    logs: block.logs.filter((log) => keepForPass(log, pass)),
    receipts: block.receipts,
  };
}

export function extractFilteredWindow(
  blocks: readonly SubstreamsRawBlock[],
  pass: FilteredExtractionPass = "shared",
): GraphSubstreamsBlockFixture[] {
  if (blocks.length === 0) {
    throw new DiscoveryIngestError("incomplete-response", "Substreams extraction window is empty.");
  }
  return blocks.map((block) => extractFilteredBlock(block, pass));
}

export function estimateHistoricalPasses(input: {
  sourceBlocks: number;
  mode: "shared" | "separate-venues";
  replayPasses?: number;
}): {
  packageId: string;
  sourceBlocks: number;
  expectedProcessedBlocks: number;
  notes: string;
} {
  if (!Number.isInteger(input.sourceBlocks) || input.sourceBlocks < 0) {
    throw new DiscoveryIngestError("malformed", "Source block count is malformed.");
  }
  const replayPasses = input.replayPasses ?? 1;
  if (!Number.isInteger(replayPasses) || replayPasses < 1) {
    throw new DiscoveryIngestError("malformed", "Replay pass count is malformed.");
  }
  const venuePasses = input.mode === "shared" ? 1 : 3;
  return {
    packageId: SHARED_SUBSTREAMS_PACKAGE_ID,
    sourceBlocks: input.sourceBlocks,
    expectedProcessedBlocks: input.sourceBlocks * venuePasses * replayPasses,
    notes:
      input.mode === "shared"
        ? "One shared filtered pass is expected to bill about one processed block per source block. Actual multipliers remain unverified."
        : "Separate V2, V3, and V4 streams are expected to reprocess the same source blocks. Actual multipliers remain unverified.",
  };
}
