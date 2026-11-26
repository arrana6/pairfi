import { prisma } from "@/lib/db";

/**
 * Read-only coverage contract for Discovery.
 * A checkpoint, DiscoveryMetricCursor.through, or zero DiscoveryHistoryGap rows
 * do not prove history. since is set only for a gap-free live window.
 * Absence of a span means the range is unprocessed.
 */
export type CoverageSpanStatus =
  | "processed-empty"
  | "processed-swaps"
  | "failed"
  | "reorg-invalidated";

export type DiscoveryCompleteness = "canonical" | "incomplete" | "unverified" | "expired";

export function metricCursorSince(input: {
  complete: boolean;
  contiguous: boolean;
  previousSince: Date | null;
  windowFrom: Date;
}): Date | null {
  if (!input.complete) return null;
  if (input.contiguous && input.previousSince) return input.previousSince;
  return input.windowFrom;
}

/** Zero gaps are not proof. since must cover the candle, and raw tape must still exist. */
export function discoveryCandleCompleteness(input: {
  historyGaps: number;
  cursorSince: Date | null;
  cursorThrough: Date | null;
  firstOpen: Date | null;
  lastOpen: Date | null;
  nowMs: number;
  rawRetentionMs: number;
}): DiscoveryCompleteness {
  if (input.historyGaps > 0) return "incomplete";
  if (!input.firstOpen || !input.lastOpen) return "unverified";
  const covered =
    input.cursorSince != null &&
    input.cursorThrough != null &&
    input.firstOpen.getTime() >= input.cursorSince.getTime() &&
    input.lastOpen.getTime() <= input.cursorThrough.getTime();
  const rawExpired = input.lastOpen.getTime() < input.nowMs - input.rawRetentionMs;
  if (!covered) return rawExpired ? "expired" : "unverified";
  if (rawExpired) return "expired";
  return "canonical";
}

let coverageTableReady: Promise<void> | null = null;

export function ensureCoverageTable() {
  coverageTableReady ??= prisma.$executeRaw`
    CREATE TABLE IF NOT EXISTS "DiscoveryCoverageSpan" (
      "chainId" integer NOT NULL,
      "venueId" text NOT NULL,
      "fromBlock" bigint NOT NULL,
      "toBlock" bigint NOT NULL,
      "fromTime" timestamp,
      "toTime" timestamp,
      status text NOT NULL,
      swaps integer NOT NULL DEFAULT 0,
      "gapFree" boolean NOT NULL DEFAULT false,
      reason text,
      "checkedAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY ("chainId", "venueId", "fromBlock")
    )`.then(() => undefined);
  return coverageTableReady;
}

export async function recordCoverageSpan(input: {
  chainId: number;
  venueId: string;
  fromBlock: bigint;
  toBlock: bigint;
  fromTime?: Date | null;
  toTime?: Date | null;
  status: CoverageSpanStatus;
  swaps: number;
  gapFree: boolean;
  reason?: string | null;
}): Promise<void> {
  await ensureCoverageTable();
  await prisma.$executeRaw`
    INSERT INTO "DiscoveryCoverageSpan"
      ("chainId","venueId","fromBlock","toBlock","fromTime","toTime",status,swaps,"gapFree",reason,"checkedAt")
    VALUES (
      ${input.chainId}, ${input.venueId}, ${input.fromBlock}, ${input.toBlock},
      ${input.fromTime ?? null}, ${input.toTime ?? null}, ${input.status}, ${input.swaps},
      ${input.gapFree}, ${input.reason ?? null}, NOW()
    )
    ON CONFLICT ("chainId","venueId","fromBlock") DO UPDATE SET
      "toBlock" = excluded."toBlock",
      "fromTime" = excluded."fromTime",
      "toTime" = excluded."toTime",
      status = excluded.status,
      swaps = excluded.swaps,
      "gapFree" = excluded."gapFree",
      reason = excluded.reason,
      "checkedAt" = NOW()`;
}

export async function invalidateCoverageAfter(chainId: number, venueId: string, ancestor: bigint): Promise<void> {
  await ensureCoverageTable();
  await prisma.$executeRaw`
    UPDATE "DiscoveryCoverageSpan"
    SET status = 'reorg-invalidated', "gapFree" = false, reason = 'canonical rewind', "checkedAt" = NOW()
    WHERE "chainId" = ${chainId} AND "venueId" = ${venueId} AND "toBlock" > ${ancestor}
      AND status <> 'reorg-invalidated'`;
}
