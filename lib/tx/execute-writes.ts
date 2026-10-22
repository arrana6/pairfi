import type { Abi, Address, ContractFunctionArgs, ContractFunctionName, Hash } from "viem";
import { activeChain } from "@/lib/chain/config";
import { isProtocolConfigured, protocolNotReadyReason, ZERO_ADDRESS } from "@/lib/chain/addresses";
import { humanizeError } from "@/lib/errors";
import { HOSTED_TRADING_LOCK_MESSAGE, hostedWriteBlocked } from "@/lib/preview/hosted-trading-lock";
import {
  browserTxRecordStore,
  INDEXING_DELAY_MESSAGE,
  classifyReceipt,
  isTxHash,
  reconcileStoredTransaction,
  submissionKey,
  UNKNOWN_CONFIRMATION_MESSAGE,
  type ChainStatus,
  type IndexingStatus,
  type RawReceipt,
  type ReconcileResult,
  type ReplacementInfo,
  type TxRecord,
  type TxRecordStore,
} from "@/lib/tx/confirmation";

export { INDEXING_DELAY_MESSAGE, UNKNOWN_CONFIRMATION_MESSAGE } from "@/lib/tx/confirmation";
export type { ChainStatus, IndexingStatus, TxRecord } from "@/lib/tx/confirmation";

export type TxStage = "idle" | "preparing" | "wallet" | "submitting" | "pending" | "confirmed" | "failed";

/**
 * `stage` drives the existing UI lifecycle. The chain receipt is authoritative for `chainStatus`;
 * indexing/analytics only ever change `indexing`, never a confirmed receipt.
 * - pending: submitted, no receipt yet            (stage "pending")
 * - unknown: receipt lookup failed (RPC/timeout)  (stage "pending": never shown as failed, never resubmittable)
 * - confirmed: success receipt for this hash, chain and account
 * - reverted: on-chain revert receipt             (stage "failed", retry allowed)
 * - replaced: the nonce was used by another tx    (stage "failed" unless repriced and successful)
 */
export type StepStatus = "skipped" | "pending" | "confirmed" | "reverted" | "replaced" | "unknown" | "not_executed";
export type StepProgress = { index: number; label: string; status: StepStatus; hash?: Hash };

export type TxState = {
  stage: TxStage;
  hash?: Hash;
  error?: string;
  label?: string;
  chainId?: number;
  account?: Address;
  chainStatus?: ChainStatus;
  indexing?: IndexingStatus;
  message?: string;
  /** False when another submission would duplicate a confirmed or possibly-mined transaction. */
  canRetry?: boolean;
  replacedBy?: Hash;
  /** Per-step receipts, tracked separately from overall workflow completion. */
  steps?: StepProgress[];
  /** "complete" only when every step is confirmed or verified-skipped; "incomplete" when a later step did not land. */
  workflow?: "running" | "complete" | "incomplete";
};

export type WriteStep<TAbi extends Abi = Abi> = {
  label: string;
  address: Address;
  abi: TAbi;
  functionName: ContractFunctionName<TAbi, "nonpayable" | "payable">;
  args?: ContractFunctionArgs<TAbi, "nonpayable" | "payable", ContractFunctionName<TAbi, "nonpayable" | "payable">>;
  value?: bigint;
  /** Skip this step when it is not needed (e.g. allowance already sufficient). */
  skip?: () => Promise<boolean>;
};

type WriteExecutor = {
  simulateContract: (args: never) => Promise<{ request: unknown }>;
  waitForTransactionReceipt: (args: { hash: Hash; confirmations: number; onReplaced?: (info: ReplacementInfo) => void }) => Promise<RawReceipt>;
  chain?: { id: number } | null;
};

type SigningClient = {
  writeContract: (args: never) => Promise<Hash>;
};

export type Scheduler = (fn: () => void, ms: number) => () => void;
const defaultScheduler: Scheduler = (fn, ms) => {
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
};

/**
 * In-session guards:
 * - indexing: one in-flight completion per chain/account/hash; the lock is held until the underlying promise
 *   settles (even after a caller's timeout), and a hash is "indexed" only after a callback actually succeeded.
 * - openSubmissions: an identical write is not resubmitted while its outcome is open (pending/unknown).
 * - incompleteWorkflows: steps confirmed in a workflow that did not complete; they are never auto-repeated and are
 *   only skipped or redone after re-reading current chain state through the step's `skip` reader.
 */
const indexed = new Set<string>();
const indexingInFlight = new Map<string, Promise<"ok" | "failed">>();
const openSubmissions = new Map<string, Hash | "in-flight">();
const incompleteWorkflows = new Map<string, Map<number, Hash>>();

/** Test seam: clears in-memory guards. */
export function resetTxGuardsForTests() {
  indexed.clear();
  indexingInFlight.clear();
  openSubmissions.clear();
  incompleteWorkflows.clear();
}

const DEFAULT_INDEXING_TIMEOUT_MS = 20_000;
const indexingId = (chainId: number, account: string, hash: string) => `${chainId}:${account.toLowerCase()}:${hash.toLowerCase()}`;

/**
 * Run (or join) the completion callback for one confirmed hash.
 * Returns "indexed" only if a callback for this identity actually succeeded; "pending" while one is still running;
 * "delayed" when it failed or this caller timed out.
 */
async function runIndexing(
  id: string,
  callback: () => void | Promise<void>,
  timeoutMs: number,
  schedule: Scheduler,
): Promise<IndexingStatus> {
  if (indexed.has(id)) return "indexed";
  const existing = indexingInFlight.get(id);
  if (existing) {
    const joined = await withTimeout(existing, timeoutMs, schedule);
    return joined === "ok" ? "indexed" : joined === "failed" ? "delayed" : "pending";
  }
  const run = Promise.resolve()
    .then(callback)
    .then(
      () => "ok" as const,
      () => "failed" as const,
    );
  indexingInFlight.set(id, run);
  void run.then((outcome) => {
    if (outcome === "ok") indexed.add(id);
    if (indexingInFlight.get(id) === run) indexingInFlight.delete(id);
  });
  const outcome = await withTimeout(run, timeoutMs, schedule);
  if (outcome === "ok") indexed.add(id);
  return outcome === "ok" ? "indexed" : "delayed";
}

/**
 * Wallet write lifecycle shared by Launch, Buy, Sell, graduation, and secondary-pair signing.
 * The hosted lock runs before simulation, allowance checks, and writeContract.
 * Returns the final step's hash only when the whole workflow completed; never an earlier approval hash.
 */
export async function executeWriteSteps<TAbi extends Abi = Abi>(input: {
  env?: Record<string, string | undefined>;
  address?: Address;
  walletClient: unknown;
  publicClient?: WriteExecutor | null;
  getSigningClient: (address: Address, allowSwitch?: boolean) => Promise<SigningClient>;
  steps: WriteStep<TAbi>[];
  onConfirmed?: (hash: Hash, stepIndex: number) => void | Promise<void>;
  /** Best-effort analytics. Failures never change transaction status. */
  onAnalytics?: (hash: Hash, stepIndex: number) => void | Promise<void>;
  setState: (state: TxState) => void;
  store?: TxRecordStore | null;
  indexingTimeoutMs?: number;
  schedule?: Scheduler;
  now?: () => Date;
}): Promise<Hash | null> {
  const { address, walletClient, publicClient, getSigningClient, steps, onConfirmed, setState } = input;
  if (hostedWriteBlocked(steps.map((step) => String(step.functionName)), input.env)) {
    setState({ stage: "failed", error: HOSTED_TRADING_LOCK_MESSAGE });
    return null;
  }
  if (!address || !walletClient || !publicClient) {
    setState({ stage: "failed", error: "Sign in or connect your wallet first." });
    return null;
  }
  const notReady = protocolNotReadyReason(activeChain.id);
  if (notReady || !isProtocolConfigured) {
    setState({ stage: "failed", error: notReady ?? protocolNotReadyReason(activeChain.id) ?? "PairFi contracts are not configured." });
    return null;
  }
  for (const step of steps) {
    if (!step.address || step.address === ZERO_ADDRESS) {
      setState({
        stage: "failed",
        error: `A required contract address is missing for "${step.label}". Refusing to send a transaction on the wrong or unconfigured chain.`,
      });
      return null;
    }
  }
  const chainId = activeChain.id;
  if (publicClient.chain && publicClient.chain.id !== chainId) {
    setState({ stage: "failed", error: `Receipt client is on chain ${publicClient.chain.id}, not ${activeChain.name}. Refusing to send.` });
    return null;
  }
  // Chain and account identity are captured once; a later wallet switch never re-attributes this operation.
  const account = address.toLowerCase() as Address;
  const store = input.store === undefined ? browserTxRecordStore() : input.store;
  const now = input.now ?? (() => new Date());
  const key = submissionKey(chainId, account, steps);
  const open = openSubmissions.get(key) ?? store?.openFor(key) ?? null;
  if (open) {
    setState({
      stage: "failed",
      error: "This transaction was already submitted and its outcome is still open. Check its status before submitting again.",
      hash: open === "in-flight" ? undefined : (open as Hash),
      chainId,
      account,
      canRetry: false,
    });
    return null;
  }
  // A previous run of this exact workflow confirmed some steps but did not complete.
  const priorConfirmed = incompleteWorkflows.get(key) ?? null;
  if (priorConfirmed) {
    for (const index of priorConfirmed.keys()) {
      if (!steps[index]?.skip) {
        setState({
          stage: "failed",
          error: `"${steps[index]?.label ?? "A step"}" already confirmed in an incomplete attempt and its current chain state cannot be re-read here. Refresh before trying again.`,
          hash: priorConfirmed.get(index),
          chainId,
          account,
          workflow: "incomplete",
          canRetry: false,
        });
        return null;
      }
    }
  }
  openSubmissions.set(key, "in-flight");

  const base = { chainId, account };
  const progress: StepProgress[] = steps.map((step, index) => ({ index, label: step.label, status: "not_executed" }));
  const snapshot = () => progress.map((p) => ({ ...p }));
  const confirmedSteps = new Map<number, Hash>();
  let indexing: IndexingStatus = "indexed";
  const save = (record: Omit<TxRecord, "version" | "key" | "chainId" | "account" | "updatedAt">) => {
    try {
      store?.save({ version: 2, key, chainId, account, updatedAt: now().toISOString(), ...record });
    } catch {
      /* storage is best effort */
    }
  };
  let settledKey = false;
  const closeKey = () => {
    if (!settledKey) openSubmissions.delete(key);
    settledKey = true;
  };
  const keepOpen = () => {
    settledKey = true;
  };
  /** A step did not land. Earlier confirmed steps are kept and the workflow is INCOMPLETE, never complete. */
  const incomplete = (failure: Partial<TxState> & { stage: TxStage }) => {
    if (confirmedSteps.size > 0) incompleteWorkflows.set(key, new Map(confirmedSteps));
    setState({ ...base, ...failure, steps: snapshot(), workflow: confirmedSteps.size > 0 ? "incomplete" : failure.workflow });
    return null;
  };

  try {
    setState({ stage: "preparing", label: `Checking wallet on ${activeChain.name}`, ...base, steps: snapshot(), workflow: "running" });
    await getSigningClient(address, true);
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      // `skip` re-reads current chain state (e.g. allowance). Steps confirmed earlier are only skipped through it.
      if (step.skip && (await step.skip())) {
        progress[i].status = "skipped";
        progress[i].hash = priorConfirmed?.get(i);
        continue;
      }

      setState({ stage: "preparing", label: step.label, ...base, steps: snapshot(), workflow: "running" });
      const { request } = await publicClient.simulateContract({
        account: address,
        address: step.address,
        abi: step.abi,
        functionName: step.functionName,
        args: step.args as readonly unknown[] | undefined,
        value: step.value,
        chain: activeChain,
      } as never);

      const signer = await getSigningClient(address);
      setState({ stage: "wallet", label: step.label, ...base, steps: snapshot(), workflow: "running" });
      const hash = await signer.writeContract({ ...(request as object), chain: activeChain } as never);
      openSubmissions.set(key, hash);
      progress[i] = { index: i, label: step.label, status: "pending", hash };
      save({ hash, label: step.label, stepIndex: i, chainStatus: "pending", indexing: "pending" });
      setState({ stage: "pending", hash, label: step.label, chainStatus: "pending", canRetry: false, ...base, steps: snapshot(), workflow: "running" });

      // From here a failure is never a fabricated "failed receipt".
      let replacement: ReplacementInfo | null = null;
      let receipt: RawReceipt;
      try {
        receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: 1, onReplaced: (info) => { replacement = info; } });
      } catch (err) {
        const replaced = replacementFromError(err);
        if (replaced) {
          progress[i].status = "replaced";
          save({ hash, label: step.label, stepIndex: i, chainStatus: "replaced", indexing: "pending" });
          closeKey();
          return incomplete({ stage: "failed", hash, label: step.label, chainStatus: "replaced", error: `Transaction was ${replaced} by another transaction with the same nonce. It did not execute.`, canRetry: true });
        }
        progress[i].status = "unknown";
        save({ hash, label: step.label, stepIndex: i, chainStatus: "unknown", indexing: "pending" });
        keepOpen();
        return incomplete({ stage: "pending", hash, label: step.label, chainStatus: "unknown", message: UNKNOWN_CONFIRMATION_MESSAGE, error: humanizeError(err), canRetry: false });
      }

      let receiptHash: Hash = hash;
      const rep = replacement as ReplacementInfo | null;
      if (rep) {
        const newHash = rep.transaction?.hash ?? rep.transactionReceipt?.transactionHash;
        if (rep.reason !== "repriced" || !isTxHash(newHash)) {
          progress[i].status = "replaced";
          save({ hash, label: step.label, stepIndex: i, chainStatus: "replaced", indexing: "pending" });
          closeKey();
          return incomplete({ stage: "failed", hash, replacedBy: isTxHash(newHash) ? newHash : undefined, label: step.label, chainStatus: "replaced", error: `Transaction was ${rep.reason} by another transaction with the same nonce. It did not execute.`, canRetry: true });
        }
        receiptHash = newHash;
        progress[i].hash = newHash;
      }

      const verdict = classifyReceipt(receipt, receiptHash, account);
      if (verdict !== "confirmed" && verdict !== "reverted") {
        progress[i].status = "unknown";
        save({ hash: receiptHash, label: step.label, stepIndex: i, chainStatus: "unknown", indexing: "pending" });
        keepOpen();
        return incomplete({
          stage: "pending",
          hash: receiptHash,
          label: step.label,
          chainStatus: "unknown",
          message: verdict === "mismatch" ? "The receipt returned does not match this transaction or account. Status unknown." : "The receipt returned is incomplete or has no recognised status. Status unknown; do not submit again.",
          canRetry: false,
        });
      }
      if (verdict === "reverted") {
        progress[i].status = "reverted";
        save({ hash: receiptHash, label: step.label, stepIndex: i, chainStatus: "reverted", indexing: "pending" });
        closeKey();
        return incomplete({ stage: "failed", hash: receiptHash, label: step.label, chainStatus: "reverted", error: "Transaction reverted on-chain.", canRetry: true });
      }

      progress[i].status = "confirmed";
      confirmedSteps.set(i, receiptHash);
      openSubmissions.set(key, receiptHash);
      save({ hash: receiptHash, label: step.label, stepIndex: i, chainStatus: "confirmed", indexing: "pending" });
      const final = i === steps.length - 1;
      // Intermediate steps stay busy so the next step is not raced; only the final step shows as confirmed.
      setState({ stage: final ? "confirmed" : "preparing", hash: receiptHash, label: step.label, chainStatus: "confirmed", indexing: "pending", canRetry: false, ...base, steps: snapshot(), workflow: final ? "complete" : "running" });

      const stepIndexing = await runCompletion(receiptHash, i);
      if (stepIndexing !== "indexed") indexing = "delayed";
      save({ hash: receiptHash, label: step.label, stepIndex: i, chainStatus: "confirmed", indexing: stepIndexing });
      void runAnalytics(receiptHash, i);
    }
    closeKey();
    incompleteWorkflows.delete(key);
    const finalIndex = steps.length - 1;
    const finalHash = confirmedSteps.get(finalIndex) ?? null;
    setState({
      stage: "confirmed",
      hash: finalHash ?? undefined,
      label: steps[finalIndex]?.label,
      chainStatus: finalHash ? "confirmed" : undefined,
      indexing: finalHash ? indexing : undefined,
      message: finalHash && indexing !== "indexed" ? INDEXING_DELAY_MESSAGE : undefined,
      canRetry: false,
      ...base,
      steps: snapshot(),
      workflow: "complete",
    });
    return finalHash;
  } catch (err) {
    // Only pre-submission failures of the current step reach here (simulation, wallet rejection, write failure).
    closeKey();
    const message = humanizeError(err);
    const rejected = /rejected in wallet/i.test(message);
    const error = rejected
      ? message
      : message.startsWith("Transaction failed")
        ? "Transaction simulation failed. Refresh the quote and try again."
        : `Transaction simulation failed. ${message}`;
    if (confirmedSteps.size > 0) {
      return incomplete({ stage: "failed", error: `Earlier step(s) confirmed, but the operation did not complete: ${error}`, canRetry: true });
    }
    setState({ stage: "failed", error, canRetry: true, ...base, steps: snapshot() });
    return null;
  }

  async function runCompletion(hash: Hash, stepIndex: number): Promise<IndexingStatus> {
    if (!onConfirmed) return "indexed";
    return runIndexing(indexingId(chainId, account, hash), () => onConfirmed(hash, stepIndex), input.indexingTimeoutMs ?? DEFAULT_INDEXING_TIMEOUT_MS, input.schedule ?? defaultScheduler);
  }

  async function runAnalytics(hash: Hash, stepIndex: number) {
    try {
      await input.onAnalytics?.(hash, stepIndex);
    } catch {
      /* analytics never affects transaction status */
    }
  }
}

/**
 * Retry only the completion (indexing) callback for a confirmed hash. Never simulates, signs or submits.
 * Shares the per-hash indexing lock: never runs in parallel with an in-flight callback, never re-runs a succeeded one.
 */
export async function retryIndexing(record: TxRecord, onConfirmed: (hash: Hash, stepIndex: number) => void | Promise<void>, opts: { store?: TxRecordStore | null; timeoutMs?: number; schedule?: Scheduler; now?: () => Date } = {}): Promise<IndexingStatus> {
  if (record.chainStatus !== "confirmed") return "pending";
  const indexing = await runIndexing(indexingId(record.chainId, record.account, record.hash), () => onConfirmed(record.hash as Hash, record.stepIndex), opts.timeoutMs ?? DEFAULT_INDEXING_TIMEOUT_MS, opts.schedule ?? defaultScheduler);
  try {
    opts.store?.save({ ...record, indexing, updatedAt: (opts.now ?? (() => new Date()))().toISOString() });
  } catch {
    /* best effort */
  }
  return indexing;
}

function replacementFromError(err: unknown): string | null {
  const e = err as { name?: string; reason?: string } | null;
  if (e && e.name === "TransactionReplacedError") return e.reason ?? "replaced";
  return null;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, schedule: Scheduler): Promise<T | "timeout"> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: T | "timeout") => {
      if (done) return;
      done = true;
      cancel();
      resolve(value);
    };
    const cancel = timeoutMs > 0 ? schedule(() => finish("timeout"), timeoutMs) : () => {};
    void promise.then(finish);
  });
}

/** Reconcile a stored record from its receipt and release the in-session duplicate guard once the outcome is settled. */
export async function reconcileTransaction(...args: Parameters<typeof reconcileStoredTransaction>): Promise<ReconcileResult> {
  const result = await reconcileStoredTransaction(...args);
  if (result.status === "confirmed" || result.status === "reverted") openSubmissions.delete(result.record.key);
  return result;
}
