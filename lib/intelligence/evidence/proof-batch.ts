import type { ProofProgress, SwapProofTarget } from "./types";
import { verifySwapOnCanonicalChain } from "./canonical";

export const PROOF_BATCH_SIZE = 8;
export const PROOF_MAX_BATCHES_PER_RUN = 5;
export const PROOF_BATCH_DELAY_MS = 40;

function keyOf(txHash: string, logIndex: number): string {
  return `${txHash.toLowerCase()}:${logIndex}`;
}

function deduped(targets: SwapProofTarget[]): SwapProofTarget[] {
  const seen = new Set<string>();
  const ordered = [...targets].sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex || a.txHash.localeCompare(b.txHash));
  return ordered.filter((target) => {
    const key = keyOf(target.txHash, target.logIndex);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Verify a bounded page of swaps. Completed proofs are kept so a later run does not repeat those RPC calls. */
export async function verifySwapProofs(input: {
  targets: SwapProofTarget[];
  rpcUrl: string;
  prior?: ProofProgress | null;
  batchSize?: number;
  maxBatches?: number;
  delayMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}): Promise<ProofProgress> {
  const batchSize = input.batchSize ?? PROOF_BATCH_SIZE;
  const maxBatches = input.maxBatches ?? PROOF_MAX_BATCHES_PER_RUN;
  const delayMs = input.delayMs ?? PROOF_BATCH_DELAY_MS;
  const sleep = input.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const headerCache = new Map<number, string>();
  const proofs = [...(input.prior?.proofs ?? [])];
  const invalidated = new Set(input.prior?.invalidatedKeys ?? []);
  const doneKeys = new Set([...proofs.map((proof) => keyOf(proof.txHash, proof.logIndex)), ...invalidated]);
  const pending = deduped(input.targets).filter((target) => !doneKeys.has(keyOf(target.txHash, target.logIndex)));
  let attemptedBatches = 0;
  let stoppedEarly = false;
  while (pending.length > 0 && attemptedBatches < maxBatches) {
    const batch = pending.splice(0, batchSize);
    if (attemptedBatches > 0 && delayMs > 0) await sleep(delayMs);
    attemptedBatches += 1;
    for (const target of batch) {
      try {
        const proof = await verifySwapOnCanonicalChain({
          rpcUrl: input.rpcUrl,
          blockNumber: target.blockNumber,
          transactionHash: target.txHash,
          logIndex: target.logIndex,
          fetchImpl: input.fetchImpl,
          headerCache,
        });
        proofs.push({
          txHash: proof.transactionHash,
          logIndex: proof.logIndex,
          blockNumber: proof.blockNumber,
          blockHash: proof.blockHash,
          verifiedBy: "rpc-receipt",
          from: proof.from,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (/invalidated|does not match/i.test(message)) invalidated.add(keyOf(target.txHash, target.logIndex));
        else {
          pending.unshift(target);
          stoppedEarly = true;
          break;
        }
      }
    }
    if (stoppedEarly) break;
  }
  const remaining = pending.length;
  const cursor = proofs.length > 0 ? keyOf(proofs[proofs.length - 1]!.txHash, proofs[proofs.length - 1]!.logIndex) : input.prior?.cursor ?? null;
  return {
    done: remaining === 0 && !stoppedEarly,
    verified: proofs.length,
    remaining,
    invalidated: invalidated.size,
    cursor,
    proofs,
    invalidatedKeys: [...invalidated],
  };
}
