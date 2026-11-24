/** Operator recovery for reorgs outside the automatic 64-block bound, and for orphaned PairFi launches.
 *
 * Automatic search stays at CANONICAL_REORG_BOUND. This module never raises that bound and never
 * selects an ancestor the caller did not supply.
 *
 * Procedure:
 * 1. The projector writes an open CanonicalRecovery row and stops. It does not keep polling.
 * 2. The operator records the checkpoint, stored headers, affected range, and error already on that row.
 * 3. The operator reads the proposed ancestor from an independent node and passes that header here.
 * 4. A hash, number, or parent mismatch is refused. No ancestor is guessed.
 * 5. Verification records the ancestor and does not move the checkpoint.
 *    Applying that decision sets the projector checkpoint to the ancestor.
 *    The indexing loop resumes at ancestor + 1. Verification does not delete canonical rows.
 * 6. Pair and Token rows are not deleted. isPrimary is not changed. Launches stay quarantined
 *    until a separate release matches the stored creation evidence.
 */

import { CANONICAL_REORG_BOUND, locateCommonAncestor, type CanonicalHeader } from "@/lib/indexer/canonical";
import { isQuarantineStorageError } from "@/lib/indexer/public-quarantine";

export class CanonicalRecoveryHalt extends Error {
  readonly projector: string;
  constructor(projector: string, message: string) {
    super(message);
    this.name = "CanonicalRecoveryHalt";
    this.projector = projector;
  }
}

/** Missing quarantine storage is operational, not a transient RPC failure. */
export class QuarantineStorageHalt extends CanonicalRecoveryHalt {
  constructor(projector: string, message: string) {
    super(projector, message);
    this.name = "QuarantineStorageHalt";
  }
}

export const HALTING_RECOVERY_STATUSES = ["open", "verified", "failed"] as const;

export type RecoveryStatus = "open" | "verified" | "applied" | "resumed" | "failed" | "refused";

export type StoredRecovery = {
  projector: string;
  chainId: number;
  status: string;
  checkpointNumber: bigint;
  checkpointHash: string | null;
  checkpointParentHash: string | null;
  proposedNumber: bigint | null;
  proposedHash: string | null;
  proposedParentHash: string | null;
};

export type RecoveryApplication =
  | { status: "applied"; idempotent: boolean; checkpoint: CanonicalHeader; resumeFrom: bigint }
  | { status: "failed"; reason: string }
  | { status: "halted"; reason: string };

/** Verified, open, and failed rows keep the projector stopped. Applied does not. */
export function recoveryBlocksProjector(status: string): boolean {
  return status === "open" || status === "verified" || status === "failed";
}

export function recoveryHaltMessage(status: string): string {
  if (status === "verified") return "Verified ancestor has not been applied to the projector checkpoint. Projector remains halted.";
  if (status === "failed") return "Canonical recovery failed and the projector remains halted.";
  return "Canonical recovery is open. Projector remains halted until an ancestor is verified and applied.";
}

/** Verification records the ancestor. It does not move the projector checkpoint. */
export function verificationPersists(decision: RecoveryDecision): { status: "verified"; resumeFrom: bigint; checkpointUpdated: false } | { status: "refused" } {
  if (decision.status !== "verified") return { status: "refused" };
  return { status: "verified", resumeFrom: resumeBlock(decision), checkpointUpdated: false };
}

function sameHeader(left: CanonicalHeader, right: CanonicalHeader): boolean {
  return left.number === right.number
    && left.hash.toLowerCase() === right.hash.toLowerCase()
    && left.parentHash.toLowerCase() === right.parentHash.toLowerCase();
}

function proposedHeader(record: StoredRecovery): CanonicalHeader | null {
  if (record.proposedNumber == null || !record.proposedHash || !record.proposedParentHash) return null;
  return { number: record.proposedNumber, hash: record.proposedHash, parentHash: record.proposedParentHash };
}

function recordedCheckpoint(record: StoredRecovery): CanonicalHeader | null {
  if (!record.checkpointHash || !record.checkpointParentHash) return null;
  return { number: record.checkpointNumber, hash: record.checkpointHash, parentHash: record.checkpointParentHash };
}

/**
 * Move the checkpoint to the verified ancestor. The indexing loops resume at ancestor + 1
 * because they read lastBlock/safeBlock and add one. No canonical rows are deleted here.
 */
export function planRecoveryApplication(record: StoredRecovery, current: CanonicalHeader | null): RecoveryApplication {
  const ancestor = proposedHeader(record);
  if (!ancestor) return { status: "halted", reason: "Verified ancestor is missing a block number, hash, or parent hash." };
  const resumeFrom = ancestor.number + 1n;
  if (record.status === "applied" || record.status === "resumed") {
    if (!current || !sameHeader(current, ancestor)) {
      return { status: "failed", reason: "Current canonical header no longer matches the applied ancestor." };
    }
    return { status: "applied", idempotent: true, checkpoint: ancestor, resumeFrom };
  }
  if (record.status !== "verified") return { status: "halted", reason: recoveryHaltMessage(record.status) };
  const recorded = recordedCheckpoint(record);
  if (!current || !recorded || !sameHeader(current, recorded)) {
    return { status: "failed", reason: "Current canonical header no longer matches the verified evidence." };
  }
  return { status: "applied", idempotent: false, checkpoint: ancestor, resumeFrom };
}

export function recoveryWriteTarget(projector: string): "IndexerState" | "DiscoveryIndexerState" | "refused" {
  if (projector === "native") return "IndexerState";
  if (projector.startsWith("discovery:")) return "DiscoveryIndexerState";
  return "refused";
}

export function isRecoveryStorageError(err: unknown): boolean {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  const walk = (value: unknown, depth: number) => {
    if (value == null || depth > 5 || seen.has(value)) return;
    if (typeof value === "string") {
      parts.push(value);
      return;
    }
    if (typeof value !== "object") return;
    seen.add(value);
    const record = value as Record<string, unknown>;
    if (typeof record.code === "string") parts.push(record.code);
    if (typeof record.message === "string") parts.push(record.message);
    if (record.meta != null) parts.push(JSON.stringify(record.meta));
    if ("cause" in record) walk(record.cause, depth + 1);
  };
  walk(err, 0);
  const blob = parts.join("\n");
  return /CanonicalRecovery/.test(blob) && /P2021|42P01|does not exist/i.test(blob);
}

/** Halt on quarantine or recovery storage loss. Other errors stay retryable. */
export function projectorFailureClass(err: unknown): "halt" | "retry" {
  if (err instanceof CanonicalRecoveryHalt) return "halt";
  if (isRecoveryStorageError(err) || isQuarantineStorageError(err)) return "halt";
  return "retry";
}

export type RecoveryProposal = {
  number: bigint;
  hash: string;
  parentHash: string;
};

export type RecoveryDecision =
  | { status: "verified"; ancestor: CanonicalHeader }
  | { status: "refused"; reason: string };

export function assessRecoveryAncestor(proposal: RecoveryProposal, independent: CanonicalHeader | null): RecoveryDecision {
  if (!independent) return { status: "refused", reason: "Ancestor was not read from an independent source." };
  if (independent.number !== proposal.number) return { status: "refused", reason: "Independent block number does not match the proposal." };
  if (independent.hash.toLowerCase() !== proposal.hash.toLowerCase()) return { status: "refused", reason: "Independent block hash does not match the proposal." };
  if (independent.parentHash.toLowerCase() !== proposal.parentHash.toLowerCase()) return { status: "refused", reason: "Independent parent hash does not match the proposal." };
  return { status: "verified", ancestor: independent };
}

/** Automatic search. The bound argument defaults to 64 and is not expanded on failure. */
export function automaticAncestor(stored: CanonicalHeader[], canonical: CanonicalHeader[], bound = CANONICAL_REORG_BOUND) {
  return locateCommonAncestor(stored, canonical, bound);
}

export function resumeBlock(decision: RecoveryDecision): bigint {
  if (decision.status !== "verified") throw new Error("Recovery cannot resume before the ancestor is verified.");
  return decision.ancestor.number + 1n;
}

export type QuarantinePlan = {
  pairId: string;
  deletePair: false;
  isPrimary: boolean;
  write: boolean;
};

/** Idempotent while active. A released row can start another episode and never rewrites isPrimary. */
export function planQuarantine(
  existing: { pairId: string; releasedAt?: Date | null } | null,
  pair: { pairId: string; isPrimary: boolean },
): QuarantinePlan {
  const active = existing != null && existing.releasedAt == null;
  return { pairId: pair.pairId, deletePair: false, isPrimary: pair.isPrimary, write: !active };
}

export type QuarantineEpisode = {
  id: string;
  blockNumber: string;
  blockHash: string | null;
  txHash: string;
  reason: string;
  quarantinedAt: string;
  releasedAt: string | null;
};

export type QuarantineRecord = {
  releasedAt: string | null;
  episodes: QuarantineEpisode[];
};

export function quarantineEpisodeId(subject: string, blockNumber: string, blockHash: string | null, txHash: string, sequence: number): string {
  return `${subject.toLowerCase()}:${blockNumber}:${(blockHash ?? "none").toLowerCase()}:${txHash.toLowerCase()}:${sequence}`;
}

export function readQuarantineEpisodes(evidence: unknown): QuarantineEpisode[] {
  if (!evidence || typeof evidence !== "object") return [];
  const episodes = (evidence as { episodes?: unknown }).episodes;
  if (!Array.isArray(episodes)) return [];
  return episodes.filter((value): value is QuarantineEpisode => {
    if (!value || typeof value !== "object") return false;
    const row = value as QuarantineEpisode;
    return typeof row.id === "string" && typeof row.txHash === "string" && typeof row.blockNumber === "string";
  });
}

/** Keeps a pre-episode row as the first episode so a later quarantine does not erase it. */
export function episodesFromLegacy(evidence: unknown, releasedAt: string | null): QuarantineEpisode[] {
  const parsed = readQuarantineEpisodes(evidence);
  if (parsed.length) return parsed;
  if (!evidence || typeof evidence !== "object") return [];
  const row = evidence as { txHash?: unknown; blockHash?: unknown; reason?: unknown };
  if (typeof row.txHash !== "string") return [];
  return [{
    id: `legacy:${row.txHash.toLowerCase()}`,
    blockNumber: "0",
    blockHash: typeof row.blockHash === "string" ? row.blockHash : null,
    txHash: row.txHash,
    reason: typeof row.reason === "string" ? row.reason : "orphaned-launch",
    quarantinedAt: releasedAt ?? new Date(0).toISOString(),
    releasedAt,
  }];
}

/**
 * An active record is left untouched. A released record gains a new episode and becomes
 * active again. Earlier episode objects are not replaced.
 */
export function openQuarantineEpisode(
  record: QuarantineRecord | null,
  episode: Omit<QuarantineEpisode, "id" | "releasedAt"> & { subject: string },
): { wrote: boolean; record: QuarantineRecord } {
  if (record && record.releasedAt == null) return { wrote: false, record };
  const prior = record?.episodes ?? [];
  const next: QuarantineEpisode = {
    id: quarantineEpisodeId(episode.subject, episode.blockNumber, episode.blockHash, episode.txHash, prior.length),
    blockNumber: episode.blockNumber,
    blockHash: episode.blockHash,
    txHash: episode.txHash,
    reason: episode.reason,
    quarantinedAt: episode.quarantinedAt,
    releasedAt: null,
  };
  return { wrote: true, record: { releasedAt: null, episodes: [...prior, next] } };
}

function episodeMatches(episode: QuarantineEpisode, confirmed: { txHash: string; blockHash: string }): boolean {
  return episode.txHash.toLowerCase() === confirmed.txHash.toLowerCase()
    && !!episode.blockHash
    && episode.blockHash.toLowerCase() === confirmed.blockHash.toLowerCase();
}

/**
 * Releases the active episode only when its own transaction and block hash match.
 * A second release of an already released episode changes nothing.
 */
export function releaseQuarantineEpisode(
  record: QuarantineRecord | null,
  confirmed: { txHash: string; blockHash: string },
  releasedAt: string,
): { status: "released" | "refused"; reason?: string; record: QuarantineRecord | null } {
  if (!record || record.episodes.length === 0) return { status: "refused", reason: "No quarantine record exists.", record };
  let index = -1;
  for (let i = record.episodes.length - 1; i >= 0; i--) {
    if (record.episodes[i]!.releasedAt == null) {
      index = i;
      break;
    }
  }
  if (index < 0) {
    const latest = record.episodes[record.episodes.length - 1]!;
    if (episodeMatches(latest, confirmed)) return { status: "released", record };
    return { status: "refused", reason: "Creation transaction does not match the quarantined launch.", record };
  }
  const active = record.episodes[index]!;
  if (active.txHash.toLowerCase() !== confirmed.txHash.toLowerCase()) {
    return { status: "refused", reason: "Creation transaction does not match the quarantined launch.", record };
  }
  if (!episodeMatches(active, confirmed)) {
    return { status: "refused", reason: "Creation block hash does not match the quarantined launch.", record };
  }
  const episodes = record.episodes.map((episode, i) => (i === index ? { ...episode, releasedAt } : episode));
  return { status: "released", record: { releasedAt, episodes } };
}

export function pairIsCanonical(quarantine: { releasedAt: Date | null } | null): boolean {
  return quarantine == null || quarantine.releasedAt != null;
}

export type ReleaseDecision = { status: "released" } | { status: "refused"; reason: string };

/** Release only when the operator's evidence matches the active episode. isPrimary stays put. */
export function planQuarantineRelease(
  stored: { txHash: string; blockHash: string | null; isPrimary: boolean; evidenceJson?: unknown } | null,
  confirmed: { txHash: string; blockHash: string },
): ReleaseDecision {
  if (!stored) return { status: "refused", reason: "No quarantine record exists." };
  const episodes = readQuarantineEpisodes(stored.evidenceJson);
  if (episodes.length) {
    const active = [...episodes].reverse().find((episode) => episode.releasedAt == null) ?? episodes[episodes.length - 1]!;
    const decision = releaseQuarantineEpisode(
      { releasedAt: active.releasedAt, episodes },
      confirmed,
      active.releasedAt ?? new Date(0).toISOString(),
    );
    return decision.status === "released"
      ? { status: "released" }
      : { status: "refused", reason: decision.reason ?? "Release evidence does not match." };
  }
  if (stored.txHash.toLowerCase() !== confirmed.txHash.toLowerCase()) return { status: "refused", reason: "Creation transaction does not match the quarantined launch." };
  if (!stored.blockHash || stored.blockHash.toLowerCase() !== confirmed.blockHash.toLowerCase()) return { status: "refused", reason: "Creation block hash does not match the quarantined launch." };
  return { status: "released" };
}
