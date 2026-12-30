/**
 * Local, flag-gated staged consume driver for DEXOMO discovery ingest.
 *
 * Additive: no existing production writer path is modified. Production
 * activation flags must remain false. Staging is not canonical state.
 */

import type { PrismaClient } from "@/lib/generated/prisma/client";
import { DiscoveryIngestError } from "./types";
import type { IngestCheckpoint, NormalizedBlockRecord } from "./types";
import type { PgIngestStaging } from "./pg-staging";
import type { VerificationHeader } from "./consumer";
import {
  assertLocalWriterConsumptionOnly,
  consumeStagedWindowThroughFence,
} from "./writer-consume";

export type LocalConsumeInput = {
  prisma: PrismaClient;
  staging: PgIngestStaging;
  chainId: number;
  venueId: string;
  from: bigint;
  to: bigint;
  checkpoint: IngestCheckpoint;
  verificationHeaders: ReadonlyMap<string, VerificationHeader>;
  source?: NormalizedBlockRecord["source"];
};

export type LocalConsumeStatus = "consumed" | "reorg-refused" | "incomplete";

export type LocalConsumeResult = {
  status: LocalConsumeStatus;
  nextCheckpoint: IngestCheckpoint;
  canonicalWrites: number;
  gapReason?: string;
};

const REORG_ERROR_CODES = new Set(["canonical-reorg", "unbounded-reorg", "parent-mismatch"]);

export async function consumeLocalStagedWindow(
  input: LocalConsumeInput,
): Promise<LocalConsumeResult> {
  assertLocalWriterConsumptionOnly();

  let records: NormalizedBlockRecord[];
  try {
    records = await input.staging.contiguous(
      input.chainId,
      input.from,
      input.to,
      input.source,
    );
  } catch (error) {
    if (error instanceof DiscoveryIngestError && error.code === "staging-gap") {
      const existing = await input.staging.readGap(input.chainId, input.from, input.to);
      if (!existing) {
        await input.staging.recordGap(input.chainId, input.from, input.to, "staging-gap");
      }
      return {
        status: "incomplete",
        nextCheckpoint: input.checkpoint,
        canonicalWrites: 0,
        gapReason: "staging-gap",
      };
    }
    throw error;
  }

  if (records.length === 0) {
    await input.staging.recordGap(
      input.chainId,
      input.from,
      input.to,
      "no-staged-records",
    );
    return {
      status: "incomplete",
      nextCheckpoint: input.checkpoint,
      canonicalWrites: 0,
      gapReason: "no-staged-records",
    };
  }

  try {
    const result = await input.prisma.$transaction(async (tx) => {
      return await consumeStagedWindowThroughFence({
        staging: input.staging,
        chainId: input.chainId,
        from: input.from,
        to: input.to,
        checkpoint: input.checkpoint,
        verificationHeaders: input.verificationHeaders,
        venueId: input.venueId,
        tx,
        source: input.source,
      });
    });

    await input.staging.saveCheckpoint(
      input.chainId,
      "staging",
      result.nextCheckpoint.lastBlock,
      result.nextCheckpoint.hash,
    );

    return {
      status: "consumed",
      nextCheckpoint: result.nextCheckpoint,
      canonicalWrites: result.canonicalWrites,
    };
  } catch (error) {
    if (error instanceof DiscoveryIngestError && REORG_ERROR_CODES.has(error.code)) {
      await input.staging.recordGap(
        input.chainId,
        input.from,
        input.to,
        error.code,
      );
      return {
        status: "reorg-refused",
        nextCheckpoint: input.checkpoint,
        canonicalWrites: 0,
        gapReason: error.code,
      };
    }
    throw error;
  }
}
