/**
 * Explicit V2 Swap/Sync replay. The live indexer does not import this module.
 * Startup still requires the production activation and fence flags. Those flags
 * are source constants, and this module cannot turn them on.
 */
import type { Log } from "viem";
import { CanonicalAdvanceRefused } from "./canonical-advance";
import type { CanonicalRecord } from "./canonical-store";
import {
  historicalEventCheckpoint,
  planV2HistoricalEvents,
  rewindEventCheckpoint,
  type HistoricalScan,
} from "./historical-events";
import {
  assertFirstWindowAnchor,
  type HistoricalCanonicalAnchor,
} from "./historical-anchor";
import {
  assertHistoricalCanonicalContinuity,
  canonicalHeadersForLinkedEvents,
  type HistoricalV2EventDraft,
} from "./historical-store";
import type { HistoricalV2LiquidityDraft } from "./v2";
import { discoveryStoragePolicy, selectRawSwapsForPersist, type StoragePolicy } from "./storage-policy";
import type { DiscoveryCheckpoint } from "./types";
import { WriterConfigError } from "./writer-controls";

export const REPLAY_MAX_WINDOWS = 20;
export const REPLAY_MAX_SPAN = 2_000n;
export const REPLAY_MAX_PAIRS = 20_000;

export type ReplayControls = {
  from: bigint;
  to: bigint;
  maxWindows: number;
};

export type ReplayCoverage = "verified-empty" | "verified-persisted" | "unverified";

export type ReplayEvidence = {
  observed: number;
  durable: number;
  excludedByRetention: number;
  syncsObserved: number;
  unmapped: number;
  metricsDerived: false;
  coverage: ReplayCoverage;
  reason: string;
};

export type ReplayStop =
  | "completed-range"
  | "max-windows"
  | "pool-discovery-behind"
  | "scan-incomplete"
  | "not-durable"
  | "reorg"
  | "canonical-refused";

export type ReplayReport = {
  stop: ReplayStop;
  reason: string;
  windows: number;
  eventBlock: bigint | null;
  evidence: ReplayEvidence | null;
  metricsDerived: false;
  /** Verified event coverage of the requested range. This is not derived metrics. */
  eventCoverageVerified: boolean;
};

export type ReplayMaterial = {
  events: HistoricalV2EventDraft[];
  liquidityEvents?: HistoricalV2LiquidityDraft[];
  unmapped: number;
};

const EMPTY_MATERIAL: ReplayMaterial = {
  events: [],
  liquidityEvents: [],
  unmapped: 0,
};

function requiredBlock(value: string | undefined, name: string): bigint {
  if (!value || !/^[0-9]+$/.test(value)) {
    throw new WriterConfigError(`${name} is required and must be a non-negative integer block.`);
  }
  return BigInt(value);
}

/** Opt-in range. Missing, inverted, or unbounded input refuses before RPC or the database. */
export function resolveHistoricalReplayControls(env: Record<string, string | undefined>): ReplayControls {
  if (env.DISCOVERY_HISTORICAL_REPLAY !== "1") {
    throw new WriterConfigError(
      "Historical V2 replay is off. Refusing to start. Set DISCOVERY_HISTORICAL_REPLAY=1 only for one explicit invocation.",
    );
  }
  const from = requiredBlock(env.DISCOVERY_REPLAY_FROM, "DISCOVERY_REPLAY_FROM");
  const to = requiredBlock(env.DISCOVERY_REPLAY_TO, "DISCOVERY_REPLAY_TO");
  if (to < from) throw new WriterConfigError("DISCOVERY_REPLAY_TO is below DISCOVERY_REPLAY_FROM.");
  if (to - from + 1n > REPLAY_MAX_SPAN) {
    throw new WriterConfigError(`Historical replay span exceeds ${REPLAY_MAX_SPAN.toString()} blocks.`);
  }
  const raw = env.DISCOVERY_REPLAY_MAX_WINDOWS;
  if (!raw || !/^[0-9]+$/.test(raw)) {
    throw new WriterConfigError(`DISCOVERY_REPLAY_MAX_WINDOWS is required and must be an integer from 1 to ${REPLAY_MAX_WINDOWS}.`);
  }
  const maxWindows = Number(raw);
  if (maxWindows < 1 || maxWindows > REPLAY_MAX_WINDOWS) {
    throw new WriterConfigError(`DISCOVERY_REPLAY_MAX_WINDOWS is required and must be an integer from 1 to ${REPLAY_MAX_WINDOWS}.`);
  }
  return { from, to, maxWindows };
}

/** The surviving header at the ancestor. A later journal tip is not that hash. */
export function hashAtAncestor(
  headers: readonly { number: bigint; hash: string }[],
  ancestor: bigint | null,
): string | null {
  if (ancestor == null) return null;
  const match = headers.find((header) => header.number === ancestor);
  return match ? match.hash.toLowerCase() : null;
}

/** The furthest pool-discovery cursor. A missing cursor is not coverage. */
export function poolDiscoveryCoverageBlock(
  cursors: Array<{ lastBlock: bigint } | null | undefined>,
): bigint | null {
  let best: bigint | null = null;
  for (const cursor of cursors) {
    if (!cursor) continue;
    if (best == null || cursor.lastBlock > best) best = cursor.lastBlock;
  }
  return best;
}

/**
 * HistoricalV2Event rows are the durable set. Raw-swap retention is counted
 * and does not decide coverage. Sync rows are included. Metrics stay underived.
 */
export function classifyReplayEvidence(input: {
  scanComplete: boolean;
  scanReason?: string;
  events: readonly HistoricalV2EventDraft[];
  liquidityEvents?: readonly HistoricalV2LiquidityDraft[];
  unmapped: number;
  now: Date;
  policy?: StoragePolicy;
}): ReplayEvidence {
  const swaps = input.events.filter((event) => event.kind === "swap");
  const kept = selectRawSwapsForPersist(swaps, input.now, input.policy);
  const syncs = input.events.length - swaps.length;
  const liquidity = input.liquidityEvents ?? [];
  const evidence: ReplayEvidence = {
    observed: input.events.length + liquidity.length + input.unmapped,
    durable: 0,
    excludedByRetention: swaps.length - kept.length,
    syncsObserved: syncs,
    unmapped: input.unmapped,
    metricsDerived: false,
    coverage: "unverified",
    reason: input.scanReason ?? "scan-incomplete",
  };
  if (!input.scanComplete) return evidence;
  if (input.unmapped > 0) return { ...evidence, reason: "unmapped-swap" };
  if (input.events.length === 0 && liquidity.length === 0) {
    return { ...evidence, coverage: "verified-empty", reason: "no-events" };
  }
  return {
    ...evidence,
    durable: input.events.length,
    coverage: "verified-persisted",
    reason: liquidity.length && input.events.length === 0 ? "historical-liquidity-decoded" : "historical-events-persisted",
  };
}

export type ReplayLoopInput = {
  chainId: number;
  controls: ReplayControls;
  poolBlock: bigint | null;
  eventCheckpoint: DiscoveryCheckpoint | null;
  now: () => Date;
  policy?: StoragePolicy;
  assertHeld: () => Promise<void> | void;
  loadPairs: () => Promise<{ pairs: string[]; complete: boolean }>;
  assess: (
    from: bigint,
    to: bigint,
    checkpointBlock: bigint | null,
  ) => Promise<{ rewound: boolean; ancestor: bigint | null; ancestorHash: string | null; record: CanonicalRecord[] }>;
  scan: (pairs: readonly string[], from: bigint, to: bigint) => Promise<HistoricalScan>;
  materialize: (logs: Log[]) => Promise<ReplayMaterial>;
  commit: (
    checkpoint: DiscoveryCheckpoint,
    events: HistoricalV2EventDraft[],
    canonical: CanonicalRecord[],
    liquidityEvents?: HistoricalV2LiquidityDraft[],
  ) => Promise<void>;
  /** In-memory Mint/Burn cache. Durable persist is commit() via HistoricalV2LiquidityEvent. */
  commitLiquidity?: (events: HistoricalV2LiquidityDraft[]) => Promise<void> | void;
  rewind: (checkpoint: DiscoveryCheckpoint, ancestorNumber: bigint, ancestorHash: string) => Promise<void>;
  rewindLiquidity?: (ancestorNumber: bigint, ancestorHash: string) => Promise<void> | void;
  recordCanonical?: (headers: CanonicalRecord[]) => void;
  /**
   * Reviewed hash for the first window's start block. Omitted calls use the
   * repository anchor. A null hash, a different start block, or a header that
   * disagrees with that hash fail closed before the event checkpoint moves.
   */
  anchor?: HistoricalCanonicalAnchor;
};

function report(
  stop: ReplayStop,
  reason: string,
  evidence: ReplayEvidence | null,
  windows: number,
  cursor: DiscoveryCheckpoint | null,
): ReplayReport {
  return {
    stop,
    reason,
    windows,
    eventBlock: cursor?.lastBlock ?? null,
    evidence,
    metricsDerived: false,
    eventCoverageVerified: stop === "completed-range",
  };
}

/**
 * Bounded replay. The event cursor moves only after commit resolves.
 * Unverified windows stop the invocation and leave the cursor where it was.
 */
export async function runHistoricalReplayLoop(input: ReplayLoopInput): Promise<ReplayReport> {
  let cursor = input.eventCheckpoint;
  let windows = 0;
  let latest: ReplayEvidence | null = null;
  const pairs = await input.loadPairs();
  if (!pairs.complete) return report("scan-incomplete", "catalog-incomplete", null, windows, cursor);
  const policy = input.policy ?? discoveryStoragePolicy();
  for (;;) {
    const plan = planV2HistoricalEvents({
      poolDiscoveryBlock: input.poolBlock,
      eventCheckpoint: cursor,
      startBlock: input.controls.from,
      requestedTarget: input.controls.to,
    });
    if (plan.blocked) return report("pool-discovery-behind", plan.blocked, latest, windows, cursor);
    if (plan.done) return report("completed-range", "range-covered", latest, windows, cursor);
    if (windows >= input.controls.maxWindows) return report("max-windows", "max-windows", latest, windows, cursor);
    windows += 1;
    await input.assertHeld();
    let canonical: { rewound: boolean; ancestor: bigint | null; ancestorHash: string | null; record: CanonicalRecord[] };
    try {
      canonical = await input.assess(plan.from, plan.to, cursor?.lastBlock ?? null);
    } catch (error) {
      if (error instanceof CanonicalAdvanceRefused) {
        return report("canonical-refused", error.reason, latest, windows, cursor);
      }
      throw error;
    }
    if (canonical.rewound) {
      if (canonical.ancestor == null || !canonical.ancestorHash) {
        return report("canonical-refused", "missing-ancestor-hash", latest, windows, cursor);
      }
      if (cursor) {
        const next = rewindEventCheckpoint(cursor, canonical.ancestor);
        await input.rewind(next, canonical.ancestor, canonical.ancestorHash);
        cursor = next;
      }
      await input.rewindLiquidity?.(canonical.ancestor, canonical.ancestorHash);
      return report("reorg", "canonical-reorg", latest, windows, cursor);
    }
    if (!cursor) {
      const anchor = assertFirstWindowAnchor({
        from: plan.from,
        headers: canonical.record,
        anchor: input.anchor,
      });
      if (!anchor.ok) return report("not-durable", anchor.missing, null, windows, cursor);
    }
    const scan = await input.scan(pairs.pairs, plan.from, plan.to);
    if (scan.status !== "complete") {
      return report("scan-incomplete", scan.reason, null, windows, cursor);
    }
    const materialized = scan.logs.length ? await input.materialize(scan.logs) : EMPTY_MATERIAL;
    const liquidityEvents = materialized.liquidityEvents ?? [];
    const evidence = classifyReplayEvidence({
      scanComplete: true,
      events: materialized.events,
      liquidityEvents,
      unmapped: materialized.unmapped,
      now: input.now(),
      policy,
    });
    latest = evidence;
    if (evidence.coverage === "unverified") return report("not-durable", evidence.reason, evidence, windows, cursor);
    const continuing = cursor != null && plan.from === cursor.lastBlock + 1n;
    const previous = continuing ? canonical.record.find((header) => header.number === cursor!.lastBlock) : undefined;
    const continuity = assertHistoricalCanonicalContinuity({
      from: plan.from,
      to: plan.to,
      headers: canonical.record,
      previousHash: previous?.hash ?? null,
      requirePrevious: continuing,
    });
    if (!continuity.ok) {
      return report("not-durable", continuity.reason, { ...evidence, durable: 0, coverage: "unverified", reason: continuity.reason }, windows, cursor);
    }
    const linked = canonicalHeadersForLinkedEvents(canonical.record, [...materialized.events, ...liquidityEvents]);
    if (!linked.ok) return report("not-durable", linked.reason, { ...evidence, durable: 0, coverage: "unverified", reason: linked.reason }, windows, cursor);
    const checkpoint = historicalEventCheckpoint({
      chainId: input.chainId,
      startBlock: cursor?.startBlock ?? input.controls.from,
      toBlock: plan.to,
    });
    await input.commit(checkpoint, materialized.events, linked.headers, liquidityEvents);
    await input.commitLiquidity?.(liquidityEvents);
    input.recordCanonical?.(canonical.record);
    cursor = checkpoint;
  }
}
