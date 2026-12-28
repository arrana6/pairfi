/**
 * Local Substreams consumption accounting.
 *
 * Source blocks are chain heights in the requested range. Processed blocks
 * are the provider billing unit. Workers, module stages, undo, and replay
 * can make those counts diverge. Multipliers remain unverified until a
 * later approved live measurement.
 */
import { pinaxUsdMicroForEgressBytes, pinaxUsdMicroForProcessedBlocks } from "../quota";
import { DiscoveryIngestError } from "../types";

export type SubstreamsConsumption = {
  sourceBlocks: number;
  processedBlocks: number;
  egressBytes: number;
  workers: number;
  streams: number;
  replayedBlocks: number;
  usdMicro: number;
};

export type SubstreamsEnvelope = {
  maxProcessedBlocks: number;
  maxEgressBytes: number;
  maxWorkers: number;
  maxStreams: number;
  maxDurationMs: number;
  maxUsdMicro: number | null;
  paidSpendUsd: 0;
};

export const PROPOSED_GRAPH_LIVE_ENVELOPE: SubstreamsEnvelope = {
  maxProcessedBlocks: 1_000,
  maxEgressBytes: 16 * 1024 * 1024,
  maxWorkers: 1,
  maxStreams: 1,
  maxDurationMs: 10 * 60 * 1000,
  maxUsdMicro: 0,
  paidSpendUsd: 0,
};

export const PROPOSED_PINAX_LIVE_ENVELOPE: SubstreamsEnvelope = {
  maxProcessedBlocks: 100,
  maxEgressBytes: 4 * 1024 * 1024,
  maxWorkers: 1,
  maxStreams: 1,
  maxDurationMs: 10 * 60 * 1000,
  maxUsdMicro: 10_000,
  paidSpendUsd: 0,
};

export function emptyConsumption(): SubstreamsConsumption {
  return {
    sourceBlocks: 0,
    processedBlocks: 0,
    egressBytes: 0,
    workers: 1,
    streams: 1,
    replayedBlocks: 0,
    usdMicro: 0,
  };
}

export function pinaxUsdMicroForConsumption(processedBlocks: number, egressBytes: number): number {
  return pinaxUsdMicroForProcessedBlocks(processedBlocks) + pinaxUsdMicroForEgressBytes(egressBytes);
}

export function assertEnvelope(consumption: SubstreamsConsumption, envelope: SubstreamsEnvelope, elapsedMs: number): void {
  if (consumption.workers > envelope.maxWorkers || consumption.streams > envelope.maxStreams) {
    throw new DiscoveryIngestError("envelope-concurrency", "Substreams envelope concurrency would be exceeded.");
  }
  if (consumption.processedBlocks > envelope.maxProcessedBlocks) {
    throw new DiscoveryIngestError("envelope-processed-blocks", "Substreams processed-block envelope would be exceeded.");
  }
  if (consumption.egressBytes > envelope.maxEgressBytes) {
    throw new DiscoveryIngestError("envelope-egress", "Substreams egress envelope would be exceeded.");
  }
  if (elapsedMs > envelope.maxDurationMs) {
    throw new DiscoveryIngestError("envelope-timeout", "Substreams duration envelope would be exceeded.");
  }
  if (envelope.maxUsdMicro != null && envelope.maxUsdMicro > 0 && consumption.usdMicro > envelope.maxUsdMicro) {
    throw new DiscoveryIngestError("envelope-usd", "Substreams included-credit envelope would be exceeded.");
  }
}

export function sourceRangeLength(from: bigint, to: bigint): number {
  if (to < from) {
    throw new DiscoveryIngestError("malformed", "Substreams source range is inverted.");
  }
  const length = to - from + 1n;
  if (length > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new DiscoveryIngestError("malformed", "Substreams source range is too large for local accounting.");
  }
  return Number(length);
}

/**
 * Client-side stop-block bounds source height only. Processed-block billing
 * still needs a local counter because replay, undo, and unverified module
 * multipliers can exceed the source range.
 */
export function describeEnvelopeEnforcement(envelope: SubstreamsEnvelope): {
  sourceStopBlock: "client-enforceable";
  processedBlocks: "local-counter-required";
  egress: "observe-and-abort";
  duration: "client-timeout";
  workersAndStreams: "client-request-params";
  paidSpend: "refuse-paid-upgrade";
  providerHardCut: "unverified";
  notes: string[];
} {
  return {
    sourceStopBlock: "client-enforceable",
    processedBlocks: "local-counter-required",
    egress: "observe-and-abort",
    duration: "client-timeout",
    workersAndStreams: "client-request-params",
    paidSpend: "refuse-paid-upgrade",
    providerHardCut: "unverified",
    notes: [
      `Processed-block cap ${envelope.maxProcessedBlocks} cannot be inferred from source stop-block alone.`,
      "Replay after disconnect must count toward the processed-block cap.",
      "Module initialBlock must equal the request start block, or Substreams back-processing can bill blocks before the requested range.",
      "Development mode is required for a bounded probe. Production mode can forward-process beyond the requested range.",
      "Pinax Free documents 5 workers per stream as fixed; a 1-worker request may be ignored.",
      "Graph Market Free honor of a 1-worker request is unverified.",
      "CLI --limit-processed-blocks defaults to 10,000 and is a preflight estimate reject, not a documented mid-stream kill.",
      "CLI --stop-block is exclusive. There is no documented substreams run wall-clock timeout or max-egress flag.",
      "A later authorized probe should set --max-retries 0. Progress messages count as egress.",
      "Provider free-plan cutoff remains documented, not live-verified. Pinax Free cutoff is checked about once a minute and usage can lag.",
    ],
  };
}
