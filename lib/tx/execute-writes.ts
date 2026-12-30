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
  markVerified,
  sessionVerification,
  resetSessionVerificationForTests,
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
 * - workflow guard: keyed by the intent (chain + account + exact steps). Held while a run is in flight and while ANY
 *   submission of that workflow is pending/unknown; released only when every outstanding submission is definitively
 *   settled (confirmed, reverted, or replaced-with-link) with matching identity. Storage adds a cross-refresh hint.
 * - incompleteWorkflows: steps confirmed in a workflow that did not complete; they are never auto-repeated and are
 *   only skipped or redone after re-reading current chain state through the step's `skip` reader.
 */
const indexed = new Set<string>();
const indexingInFlight = new Map<string, Promise<"ok" | "failed">>();
const inFlight = new Set<string>();
const outstanding = new Map<string, Set<string>>();
const addOutstanding = (key: string, hash: string) => {
  const set = outstanding.get(key) ?? new Set<string>();
  set.add(hash.toLowerCase());
  outstanding.set(key, set);
};
const settleOutstanding = (key: string, hash: string) => {
  const set = outstanding.get(key);
  if (!set) return;
  set.delete(hash.toLowerCase());
  if (set.size === 0) outstanding.delete(key);
};
/** Whether the workflow guard for this intent is held in memory (in flight or any outstanding submission). */
export function workflowGuardHeld(key: string): boolean {
  return inFlight.has(key) || (outstanding.get(key)?.size ?? 0) > 0;
}
const incompleteWorkflows = new Map<string, Map<number, Hash>>();

/** Test seam: clears in-memory guards. */
export function resetTxGuardsForTests() {
  resetSessionVerificationForTests();
  indexed.clear();
  indexingInFlight.clear();
  inFlight.clear();
  outstanding.clear();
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
    setState({ stage: "failed", error: notReady ?? protocolNotReadyReason(activeChain.id) ?? "DEXOMO contracts are not configured." });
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
  let storedOpen: string | null = null;
  try {
    storedOpen = store?.openFor(key) ?? null;
  } catch {
    storedOpen = null;
  }
  const open = inFlight.has(key) ? "in-flight" : ([...(outstanding.get(key) ?? [])][0] ?? storedOpen);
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
  inFlight.add(key);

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
      addOutstanding(key, hash);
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
          settleOutstanding(key, hash);
          return incomplete({ stage: "failed", hash, label: step.label, chainStatus: "replaced", error: `Transaction was ${replaced} by another transaction with the same nonce. It did not execute.`, canRetry: true });
        }
        progress[i].status = "unknown";
        save({ hash, label: step.label, stepIndex: i, chainStatus: "unknown", indexing: "pending" });
        return incomplete({ stage: "pending", hash, label: step.label, chainStatus: "unknown", message: UNKNOWN_CONFIRMATION_MESSAGE, error: humanizeError(err), canRetry: false });
      }

      let receiptHash: Hash = hash;
      let replaces: Hash | undefined;
      const rep = replacement as ReplacementInfo | null;
      if (rep) {
        const newHash = rep.transaction?.hash ?? rep.transactionReceipt?.transactionHash;
        if (rep.reason !== "repriced" || !isTxHash(newHash)) {
          progress[i].status = "replaced";
          save({ hash, label: step.label, stepIndex: i, chainStatus: "replaced", indexing: "pending", replacedBy: isTxHash(newHash) ? newHash : undefined });
          settleOutstanding(key, hash);
          return incomplete({ stage: "failed", hash, replacedBy: isTxHash(newHash) ? newHash : undefined, label: step.label, chainStatus: "replaced", error: `Transaction was ${rep.reason} by another transaction with the same nonce. It did not execute.`, canRetry: true });
        }
        // Repriced: the original is settled as REPLACED with a persisted link; the replacement carries the intent.
        save({ hash, label: step.label, stepIndex: i, chainStatus: "replaced", indexing: "pending", replacedBy: newHash });
        settleOutstanding(key, hash);
        addOutstanding(key, newHash);
        receiptHash = newHash;
        replaces = hash;
        progress[i].hash = newHash;
      }

      const verdict = classifyReceipt(receipt, receiptHash, account);
      if (verdict !== "confirmed" && verdict !== "reverted") {
        progress[i].status = "unknown";
        save({ hash: receiptHash, label: step.label, stepIndex: i, chainStatus: "unknown", indexing: "pending", replaces });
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
        markVerified(chainId, account, receiptHash, "reverted");
        save({ hash: receiptHash, label: step.label, stepIndex: i, chainStatus: "reverted", indexing: "pending", replaces });
        settleOutstanding(key, receiptHash);
        return incomplete({ stage: "failed", hash: receiptHash, label: step.label, chainStatus: "reverted", error: "Transaction reverted on-chain.", canRetry: true });
      }

      progress[i].status = "confirmed";
      confirmedSteps.set(i, receiptHash);
      markVerified(chainId, account, receiptHash, "confirmed");
      save({ hash: receiptHash, label: step.label, stepIndex: i, chainStatus: "confirmed", indexing: "pending", replaces });
      settleOutstanding(key, receiptHash);
      const final = i === steps.length - 1;
      // Intermediate steps stay busy so the next step is not raced; only the final step shows as confirmed.
      setState({ stage: final ? "confirmed" : "preparing", hash: receiptHash, label: step.label, chainStatus: "confirmed", indexing: "pending", canRetry: false, ...base, steps: snapshot(), workflow: final ? "complete" : "running" });

      const stepIndexing = await runCompletion(receiptHash, i);
      if (stepIndexing !== "indexed") indexing = "delayed";
      save({ hash: receiptHash, label: step.label, stepIndex: i, chainStatus: "confirmed", indexing: stepIndexing, replaces });
      void runAnalytics(receiptHash, i);
    }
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
  } finally {
    inFlight.delete(key);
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

/** The only data an indexing callback ever receives: no signer, wallet client, public client or steps. */
export type IndexingRef = Readonly<{ chainId: number; account: string; hash: string }>;
export type IndexingCallback = (ref: IndexingRef) => void | Promise<void>;

const indexingAllowlist = new Map<string, IndexingCallback>();
/** Register a non-signing indexing callback under an explicit id. Only registered callbacks can be retried by id. */
export function registerIndexingCallback(id: string, callback: IndexingCallback) {
  indexingAllowlist.set(id, callback);
}
export function unregisterIndexingCallbackForTests(id: string) {
  indexingAllowlist.delete(id);
}

/**
 * Retry only the completion (indexing) callback for a confirmed hash. Never simulates, signs or submits.
 * The callback receives a frozen {chainId, account, hash}. Shares the per-hash indexing lock: never runs in parallel
 * with an in-flight callback, never re-runs a succeeded one.
 */
export async function retryIndexing(record: TxRecord, callback: IndexingCallback, opts: { store?: TxRecordStore | null; timeoutMs?: number; schedule?: Scheduler; now?: () => Date } = {}): Promise<IndexingStatus> {
  if (record.chainStatus !== "confirmed") return "pending";
  const ref: IndexingRef = Object.freeze({ chainId: record.chainId, account: record.account.toLowerCase(), hash: record.hash.toLowerCase() });
  const indexing = await runIndexing(indexingId(record.chainId, record.account, record.hash), () => callback(ref), opts.timeoutMs ?? DEFAULT_INDEXING_TIMEOUT_MS, opts.schedule ?? defaultScheduler);
  try {
    opts.store?.save({ ...record, indexing, updatedAt: (opts.now ?? (() => new Date()))().toISOString() });
  } catch {
    /* best effort */
  }
  return indexing;
}

/** UI entry point: retry indexing only through an allowlisted callback id, and only for a receipt verified this session. */
export async function retryIndexingById(record: TxRecord, callbackId: string, opts: Parameters<typeof retryIndexing>[2] = {}): Promise<IndexingStatus | "not_allowed" | "unverified"> {
  const callback = indexingAllowlist.get(callbackId);
  if (!callback) return "not_allowed";
  if (sessionVerification(record.chainId, record.account, record.hash) !== "confirmed") return "unverified";
  return retryIndexing(record, callback, opts);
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
  // Settle only this submission; the workflow guard stays held while any other submission of it is outstanding.
  if (result.status === "confirmed" || result.status === "reverted" || result.status === "replaced") settleOutstanding(result.record.key, result.record.hash);
  return result;
}
