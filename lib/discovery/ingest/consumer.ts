/**
 * Offline writer consumer for staged normalized blocks.
 *
 * Verifies chain, headers, parent continuity, empty blocks, and receipts.
 * Does not write canonical tables, does not start the writer, and does not
 * move production checkpoints.
 */
import { CANONICAL_REORG_BOUND, headersLinked } from "@/lib/indexer/canonical";
import { recordContentFingerprint } from "./normalize";
import { projectorFingerprint } from "./project";
import { MemoryIngestStaging, refuseCanonicalWrite } from "./staging";
import {
  DISCOVERY_INGEST_CHAIN_ID,
  DiscoveryIngestError,
  type IngestCheckpoint,
  type NormalizedBlockRecord,
} from "./types";

export type IngestStagingWindowSource = {
  contiguous(
    chainId: number,
    from: bigint,
    to: bigint,
    source?: NormalizedBlockRecord["source"],
  ): NormalizedBlockRecord[] | Promise<NormalizedBlockRecord[]>;
};

export type VerificationHeader = {
  number: bigint;
  hash: string;
  parentHash: string;
};

export type IndependentCompletenessReport = {
  contiguous: boolean;
  headersMatch: boolean;
  emptyBlocksPresent: boolean;
  receiptsPresent: boolean;
  parentLinked: boolean;
  independentSourceMatch: boolean | null;
};

export function verifyNormalizedWindow(input: {
  records: readonly NormalizedBlockRecord[];
  verificationHeaders: ReadonlyMap<string, VerificationHeader>;
  previous?: VerificationHeader | null;
  independent?: readonly NormalizedBlockRecord[] | null;
}): IndependentCompletenessReport {
  if (input.records.length === 0) {
    throw new DiscoveryIngestError("empty-window", "Writer consumer refuses an empty staged window.");
  }
  const receiptsUnproven = input.records.some((record) => !record.receiptsPresent);
  if (receiptsUnproven && !input.independent) {
    throw new DiscoveryIngestError(
      "incomplete-receipts",
      "Checkpoint advancement requires receiptsPresent or independent verification.",
    );
  }
  if (receiptsUnproven && input.independent?.some((record) => !record.receiptsPresent)) {
    throw new DiscoveryIngestError(
      "incomplete-receipts",
      "Independent verification must itself include receipts before an unproven source can advance.",
    );
  }
  for (const record of input.records) {
    if (record.chainId !== DISCOVERY_INGEST_CHAIN_ID) {
      throw new DiscoveryIngestError("wrong-chain", "Staged record is not chain 4663.");
    }
    if (!record.receiptsPresent && !input.independent) {
      throw new DiscoveryIngestError("incomplete-receipts", "Checkpoint advancement requires receiptsPresent.");
    }
    const verified = input.verificationHeaders.get(record.number.toString());
    if (!verified) {
      throw new DiscoveryIngestError("unverified-header", `Verification RPC has no header for block ${record.number.toString()}.`);
    }
    if (verified.hash !== record.hash || verified.parentHash !== record.parentHash) {
      throw new DiscoveryIngestError("header-mismatch", "Staged header disagrees with verification RPC.");
    }
  }
  const headers = input.records.map((record) => ({
    number: record.number,
    hash: record.hash,
    parentHash: record.parentHash,
  }));
  if (input.previous) {
    const first = headers[0]!;
    if (first.number !== input.previous.number + 1n || first.parentHash !== input.previous.hash) {
      throw new DiscoveryIngestError("parent-mismatch", "Staged window does not continue the previous verified hash.");
    }
  }
  for (let i = 1; i < input.records.length; i += 1) {
    if (input.records[i]!.number !== input.records[i - 1]!.number + 1n) {
      throw new DiscoveryIngestError("staging-gap", "Staged window is not contiguous.");
    }
  }
  const parentLinked = headersLinked(headers);
  if (!parentLinked) {
    throw new DiscoveryIngestError("parent-mismatch", "Staged parent hashes are not linked.");
  }
  let independentSourceMatch: boolean | null = null;
  if (input.independent) {
    if (input.independent.length !== input.records.length) {
      throw new DiscoveryIngestError("completeness-mismatch", "Independent source length disagrees.");
    }
    independentSourceMatch = input.records.every(
      (record, index) => recordContentFingerprint(record) === recordContentFingerprint(input.independent![index]!),
    );
    if (!independentSourceMatch) {
      throw new DiscoveryIngestError("completeness-mismatch", "Independent source logs or headers disagree.");
    }
  }
  return {
    contiguous: true,
    headersMatch: true,
    emptyBlocksPresent: input.records.every((record) => Array.isArray(record.logs)),
    receiptsPresent: input.records.every((record) => record.receiptsPresent) || Boolean(input.independent?.every((record) => record.receiptsPresent)),
    parentLinked,
    independentSourceMatch,
  };
}

export function consumeStagedWindow(input: {
  staging: MemoryIngestStaging;
  chainId: number;
  from: bigint;
  to: bigint;
  checkpoint: IngestCheckpoint;
  verificationHeaders: ReadonlyMap<string, VerificationHeader>;
  independent?: readonly NormalizedBlockRecord[] | null;
}): {
  records: NormalizedBlockRecord[];
  nextCheckpoint: IngestCheckpoint;
  projector: string;
  completeness: IndependentCompletenessReport;
} {
  if (input.chainId !== DISCOVERY_INGEST_CHAIN_ID) {
    throw new DiscoveryIngestError("wrong-chain", "Writer consumer refuses a chain other than 4663.");
  }
  if (input.from !== input.checkpoint.lastBlock + 1n) {
    throw new DiscoveryIngestError(
      "checkpoint-discontinuity",
      "Writer consumer refuses a staged window that does not continue lastBlock + 1.",
    );
  }
  const records = input.staging.contiguous(input.chainId, input.from, input.to);
  const previous = input.verificationHeaders.get(input.checkpoint.lastBlock.toString()) ?? {
    number: input.checkpoint.lastBlock,
    hash: input.checkpoint.hash,
    parentHash: records[0]?.parentHash ?? input.checkpoint.hash,
  };
  const completeness = verifyNormalizedWindow({
    records,
    verificationHeaders: input.verificationHeaders,
    previous,
    independent: input.independent,
  });
  const last = records[records.length - 1]!;
  return {
    records,
    nextCheckpoint: {
      lastBlock: last.number,
      safeBlock: last.number,
      hash: last.hash,
    },
    projector: projectorFingerprint(records),
    completeness,
  };
}

export function detectReorg(input: {
  stored: VerificationHeader;
  observed: VerificationHeader;
  depth: bigint;
}): { reorg: boolean; refuse: boolean } {
  if (input.stored.hash === input.observed.hash && input.stored.parentHash === input.observed.parentHash) {
    return { reorg: false, refuse: false };
  }
  if (input.depth > CANONICAL_REORG_BOUND) {
    return { reorg: true, refuse: true };
  }
  return { reorg: true, refuse: false };
}

export function preserveCheckpointOnFailure<T>(checkpoint: IngestCheckpoint, run: () => T): { checkpoint: IngestCheckpoint; result?: T; error?: unknown } {
  try {
    return { checkpoint, result: run() };
  } catch (error) {
    return { checkpoint, error };
  }
}

export async function consumeDurableStagedWindow(input: {
  staging: IngestStagingWindowSource;
  chainId: number;
  from: bigint;
  to: bigint;
  checkpoint: IngestCheckpoint;
  verificationHeaders: ReadonlyMap<string, VerificationHeader>;
  independent?: readonly NormalizedBlockRecord[] | null;
  source?: NormalizedBlockRecord["source"];
}): Promise<{
  records: NormalizedBlockRecord[];
  nextCheckpoint: IngestCheckpoint;
  projector: string;
  completeness: IndependentCompletenessReport;
}> {
  const records = await input.staging.contiguous(input.chainId, input.from, input.to, input.source);
  const memory = new MemoryIngestStaging();
  for (const record of records) memory.write(record);
  return consumeStagedWindow({
    staging: memory,
    chainId: input.chainId,
    from: input.from,
    to: input.to,
    checkpoint: input.checkpoint,
    verificationHeaders: input.verificationHeaders,
    independent: input.independent,
  });
}

export function adapterCanonicalWriteGuard(): never {
  return refuseCanonicalWrite("CanonicalBlock");
}
