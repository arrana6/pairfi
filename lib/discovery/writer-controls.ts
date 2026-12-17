/**
 * Live Discovery writer controls for `pnpm discovery:indexer` only.
 *
 * Production default, when DISCOVERY_VENUES, DISCOVERY_MAX_WINDOWS, and
 * DISCOVERY_RECOVERY are all unset: chain 4663, venues uniswap-v4 and
 * uniswap-v2 together, no window cap. That is the historical behavior.
 * Every production writer entry, including a bounded or recovery run, starts
 * only when WRITER_FENCING_MIGRATION_APPLIED and
 * LIVE_PRODUCTION_ACTIVATION_APPROVED are both true. Neither flag is read
 * from the environment, and the guard takes no caller override.
 *
 * Recovery and any explicit window cap refuse the uncapped dual-venue default.
 * History backfill and shard boot through the same two flags.
 *
 * DISCOVERY_MAX_WINDOWS counts indexing attempts, not blocks. One attempt can
 * still span LIVE_MAX_RANGE (2,000) blocks. A bounded or recovery run must
 * also set DISCOVERY_END_BLOCK. The historical uncapped default does not.
 * A successful empty batch consumes one window.
 * Eight-block confirmation stays in discoveryConfirmations() and is not changed here.
 */

export const DISCOVERY_WRITER_CHAIN_ID = 4663;

/** Stays false until a separate activation approval. Not an environment variable. */
export const LIVE_PRODUCTION_ACTIVATION_APPROVED = false;

/**
 * Bounded, recovery, and uncapped writer startup all require this constant.
 * There is no environment variable and no argument that can turn it on.
 */
function sourceFlagEnabled(flag: boolean): boolean {
  return flag === true;
}

export function assertLiveProductionActivation(): void {
  if (!sourceFlagEnabled(LIVE_PRODUCTION_ACTIVATION_APPROVED)) {
    throw new WriterConfigError(
      "Discovery writer startup requires LIVE_PRODUCTION_ACTIVATION_APPROVED. Bounded, recovery, and uncapped execution all require a separate production activation approval. Refusing before fence, database, and RPC.",
    );
  }
}

export const LIVE_VENUE_IDS = ["uniswap-v4", "uniswap-v2"] as const;

export type LiveVenueId = (typeof LIVE_VENUE_IDS)[number];

export class WriterConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WriterConfigError";
  }
}

export type LiveWriterControls = {
  chainId: typeof DISCOVERY_WRITER_CHAIN_ID;
  recovery: boolean;
  venues: readonly LiveVenueId[];
  maxWindows: number | null;
  /** Strict inclusive cap. Null only for the historical uncapped default. */
  endBlock: bigint | null;
  /** True only for the historical dual-venue, uncapped launch. */
  productionDefault: boolean;
};

export type IdleStopReason = "end_block_reached" | "once_caught_up" | "at_confirmed_head";

export function assertWriterChainEnv(env: Record<string, string | undefined>): typeof DISCOVERY_WRITER_CHAIN_ID {
  const raw = env.ROBINHOOD_CHAIN_ID;
  if (raw == null || raw === "") return DISCOVERY_WRITER_CHAIN_ID;
  if (raw !== String(DISCOVERY_WRITER_CHAIN_ID)) {
    throw new WriterConfigError(
      `Refusing ROBINHOOD_CHAIN_ID=${JSON.stringify(raw)}. The Discovery writer runs only on chain ${DISCOVERY_WRITER_CHAIN_ID}.`,
    );
  }
  return DISCOVERY_WRITER_CHAIN_ID;
}

function parseVenues(raw: string): readonly LiveVenueId[] {
  const parts = raw.split(",").map((part) => part.trim()).filter((part) => part.length > 0);
  if (parts.length === 0) {
    throw new WriterConfigError("DISCOVERY_VENUES is set but names no venue. Refusing implicit uniswap-v4+uniswap-v2.");
  }
  const seen = new Set<string>();
  const venues: LiveVenueId[] = [];
  for (const part of parts) {
    if (!LIVE_VENUE_IDS.includes(part as LiveVenueId)) {
      throw new WriterConfigError(
        `Invalid Discovery venue ${JSON.stringify(part)}. Expected one of: ${LIVE_VENUE_IDS.join(", ")}.`,
      );
    }
    if (seen.has(part)) throw new WriterConfigError(`Duplicate Discovery venue ${part}.`);
    seen.add(part);
    venues.push(part as LiveVenueId);
  }
  return venues;
}

/** Canonical positive base-10 integer. Rejects signs, zero, decimals, exponents, and hex. */
const MAX_DISCOVERY_END_BLOCK = 9223372036854775807n;

/** Required for a window cap or recovery. Rejects empty, signed, hex, decimal, and exponent forms. */
export function parseDiscoveryEndBlock(raw: string | undefined): bigint {
  if (raw == null || raw.trim() === "") {
    throw new WriterConfigError(
      "A bounded or recovery Discovery run requires DISCOVERY_END_BLOCK. Refusing an unset cap.",
    );
  }
  if (raw !== raw.trim() || !/^(0|[1-9][0-9]*)$/.test(raw)) {
    throw new WriterConfigError(
      `DISCOVERY_END_BLOCK must be a non-negative base-10 integer. Refusing ${JSON.stringify(raw)}.`,
    );
  }
  const block = BigInt(raw);
  if (block > MAX_DISCOVERY_END_BLOCK) {
    throw new WriterConfigError(
      `DISCOVERY_END_BLOCK is outside the PostgreSQL bigint range. Refusing ${JSON.stringify(raw)}.`,
    );
  }
  return block;
}

export type IndexingRange =
  | { action: "index"; from: bigint; to: bigint; latest: bigint }
  | { action: "exhausted"; latest: bigint; reason: "end_block_reached" | "before_confirmed_head" };

/**
 * Inclusive live range. An adaptive span cannot pass the end block, and a
 * confirmed head above that block is not a higher ceiling. An empty interval
 * is exhausted and has no `to`.
 */
export function clampIndexingRange(input: {
  from: bigint;
  confirmedHead: bigint;
  endBlock: bigint | null;
  span: bigint;
}): IndexingRange {
  const latest = input.endBlock != null && input.endBlock < input.confirmedHead ? input.endBlock : input.confirmedHead;
  if (input.from > latest) {
    const reason = input.endBlock != null && input.from > input.endBlock ? "end_block_reached" : "before_confirmed_head";
    return { action: "exhausted", latest, reason };
  }
  const span = input.span > 0n ? input.span : 1n;
  let to = input.from + span - 1n;
  if (to > latest) to = latest;
  if (input.endBlock != null && to > input.endBlock) to = input.endBlock;
  if (to < input.from) {
    const reason = input.endBlock != null && latest === input.endBlock ? "end_block_reached" : "before_confirmed_head";
    return { action: "exhausted", latest, reason };
  }
  return { action: "index", from: input.from, to, latest };
}

/** Fetch and prefetch both refuse a reversed interval or a block past the cap. */
export function assertForwardIndexingRange(from: bigint, to: bigint, endBlock: bigint | null): void {
  if (to < from) {
    throw new WriterConfigError(
      `Refusing a reversed Discovery indexing range ${from.toString()}..${to.toString()}.`,
    );
  }
  if (endBlock != null && (from > endBlock || to > endBlock)) {
    throw new WriterConfigError(
      `Refusing a Discovery range past DISCOVERY_END_BLOCK ${endBlock.toString()}.`,
    );
  }
}

export function parseMaxWindows(raw: string): number {
  if (!/^[1-9][0-9]*$/.test(raw)) {
    throw new WriterConfigError(
      `DISCOVERY_MAX_WINDOWS must be an explicit positive base-10 integer. Refusing ${JSON.stringify(raw)}.`,
    );
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new WriterConfigError(`DISCOVERY_MAX_WINDOWS is outside the safe integer range. Refusing ${JSON.stringify(raw)}.`);
  }
  return value;
}

export function resolveLiveWriterControls(env: Record<string, string | undefined>): LiveWriterControls {
  const chainId = assertWriterChainEnv(env);
  const recoveryRaw = env.DISCOVERY_RECOVERY;
  if (recoveryRaw != null && recoveryRaw.trim() !== "" && recoveryRaw.trim() !== "1") {
    throw new WriterConfigError(`DISCOVERY_RECOVERY must be unset or 1. Refusing ${JSON.stringify(recoveryRaw)}.`);
  }
  const recovery = recoveryRaw?.trim() === "1";

  const venuesPresent = env.DISCOVERY_VENUES != null;
  const windowsPresent = env.DISCOVERY_MAX_WINDOWS != null;
  const venuesRaw = env.DISCOVERY_VENUES?.trim() ?? "";
  const windowsRaw = env.DISCOVERY_MAX_WINDOWS ?? "";
  if (venuesPresent && venuesRaw === "") {
    throw new WriterConfigError("DISCOVERY_VENUES is set but empty. Refusing implicit uniswap-v4+uniswap-v2.");
  }
  if (windowsPresent && (windowsRaw === "" || windowsRaw !== windowsRaw.trim())) {
    throw new WriterConfigError(
      `DISCOVERY_MAX_WINDOWS must be an explicit positive base-10 integer. Refusing ${JSON.stringify(windowsRaw)}.`,
    );
  }

  const explicitVenues = venuesRaw.length > 0;
  const explicitWindows = windowsRaw.length > 0;
  if ((recovery || explicitWindows) && !explicitVenues) {
    throw new WriterConfigError(
      "A recovery or window-capped Discovery run requires DISCOVERY_VENUES. Refusing implicit uniswap-v4+uniswap-v2.",
    );
  }
  if (recovery && !explicitWindows) {
    throw new WriterConfigError("DISCOVERY_RECOVERY=1 requires DISCOVERY_MAX_WINDOWS. Refusing unlimited execution.");
  }

  const venues = explicitVenues ? parseVenues(venuesRaw) : LIVE_VENUE_IDS;
  const maxWindows = explicitWindows ? parseMaxWindows(windowsRaw) : null;
  if (recovery && venues.length !== 1) {
    throw new WriterConfigError("DISCOVERY_RECOVERY=1 requires exactly one venue. Refusing a second venue loop.");
  }
  if (maxWindows != null && venues.length !== 1) {
    throw new WriterConfigError(
      "DISCOVERY_MAX_WINDOWS requires exactly one venue so window accounting stays deterministic.",
    );
  }

  const bounded = recovery || maxWindows != null;
  return {
    chainId,
    recovery,
    venues,
    maxWindows,
    endBlock: bounded ? parseDiscoveryEndBlock(env.DISCOVERY_END_BLOCK) : null,
    productionDefault: !recovery && !explicitVenues && maxWindows == null,
  };
}

/**
 * What to do when the next range would start past the confirmed tip
 * (already clamped by DISCOVERY_END_BLOCK). A null reason means the
 * continuous uncapped writer should poll, which is the production default.
 * A window cap never polls forever.
 */
export function beginIndexingWindow(input: {
  from: bigint;
  latest: bigint;
  endBlock: bigint | null;
  once: boolean;
  budget: WindowBudget | null;
}): { action: "stop"; reason: IdleStopReason | "max_windows_reached" } | { action: "poll" } | { action: "index" } {
  if (input.budget?.isExhausted()) return { action: "stop", reason: "max_windows_reached" };
  if (input.from > input.latest) {
    const idle = idleIndexingStop({
      once: input.once,
      windowCap: input.budget?.cap ?? null,
      endBlock: input.endBlock,
      latest: input.latest,
    });
    if (idle) return { action: "stop", reason: idle };
    return { action: "poll" };
  }
  if (input.budget) {
    const charge = input.budget.tryCharge();
    if (!charge.ok) return { action: "stop", reason: charge.reason };
  }
  return { action: "index" };
}

export function idleIndexingStop(input: {
  once: boolean;
  windowCap: number | null;
  endBlock: bigint | null;
  latest: bigint;
}): IdleStopReason | null {
  if (input.endBlock != null && input.latest === input.endBlock) return "end_block_reached";
  if (input.once) return "once_caught_up";
  if (input.windowCap != null) return "at_confirmed_head";
  return null;
}

/**
 * Process-wide indexing-window budget.
 * A charge is one attempt: a successful persist, a failed attempt, or a reorg
 * restart each consume a charge. Completed persists cannot exceed the cap,
 * and retries cannot continue after the cap is exhausted.
 * Null is not represented here — callers omit the budget for uncapped production.
 */
export class WindowBudget {
  readonly cap: number;
  charged = 0;
  completed = 0;

  constructor(cap: number) {
    if (!Number.isSafeInteger(cap) || cap < 1) {
      throw new WriterConfigError("Window budget cap must be a positive integer.");
    }
    this.cap = cap;
  }

  isExhausted(): boolean {
    return this.charged >= this.cap;
  }

  tryCharge():
    | { ok: true; charged: number; cap: number }
    | { ok: false; reason: "max_windows_reached"; charged: number; cap: number } {
    if (this.charged >= this.cap) {
      return { ok: false, reason: "max_windows_reached", charged: this.charged, cap: this.cap };
    }
    this.charged += 1;
    return { ok: true, charged: this.charged, cap: this.cap };
  }

  /** Successful checkpoint-bearing window. Never moves the cap backward. */
  markCompleted(): void {
    if (this.completed >= this.charged) {
      throw new WriterConfigError("Refusing to record a completed window that was not charged.");
    }
    this.completed += 1;
  }
}

export type IndexedAttempt = "success" | "fail" | "reorg";

/**
 * Pure stand-in for the live loop's cap. Checkpoint moves forward only on
 * success. A failure leaves it unchanged. A reorg rewinds by one and still
 * consumes a charge. The next attempt after exhaustion does not run.
 */
export function runBudgetedAttempts(cap: number, steps: readonly IndexedAttempt[], checkpoint: bigint): {
  checkpoint: bigint;
  charged: number;
  completed: number;
  ran: IndexedAttempt[];
  stop: "max_windows_reached" | "steps_finished";
} {
  const budget = new WindowBudget(cap);
  let cursor = checkpoint;
  const ran: IndexedAttempt[] = [];
  for (const step of steps) {
    const charge = budget.tryCharge();
    if (!charge.ok) return { checkpoint: cursor, charged: budget.charged, completed: budget.completed, ran, stop: "max_windows_reached" };
    ran.push(step);
    if (step === "fail") continue;
    if (step === "reorg") {
      cursor = cursor > 0n ? cursor - 1n : 0n;
      continue;
    }
    cursor += 1n;
    budget.markCompleted();
  }
  return {
    checkpoint: cursor,
    charged: budget.charged,
    completed: budget.completed,
    ran,
    stop: budget.isExhausted() ? "max_windows_reached" : "steps_finished",
  };
}
