import type { Abi, Address, ContractFunctionArgs, ContractFunctionName, Hash } from "viem";
import { activeChain } from "@/lib/chain/config";
import { isProtocolConfigured, protocolNotReadyReason, ZERO_ADDRESS } from "@/lib/chain/addresses";
import { humanizeError } from "@/lib/errors";
import { HOSTED_TRADING_LOCK_MESSAGE, hostedWriteBlocked } from "@/lib/preview/hosted-trading-lock";
import {
  browserTxRecordStore,
  INDEXING_DELAY_MESSAGE,
  receiptAttributable,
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

/** In-session guards: a hash's completion callback runs once; an identical write is not resubmitted while its outcome is open. */
const callbacksRun = new Set<string>();
const openSubmissions = new Map<string, Hash | "in-flight">();

/** Test seam: clears in-memory guards. */
export function resetTxGuardsForTests() {
  callbacksRun.clear();
  openSubmissions.clear();
}

const DEFAULT_INDEXING_TIMEOUT_MS = 20_000;

/**
 * Wallet write lifecycle shared by Launch, Buy, Sell, graduation, and secondary-pair signing.
 * The hosted lock runs before simulation, allowance checks, and writeContract.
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
  openSubmissions.set(key, "in-flight");

  const base = { chainId, account };
  let lastHash: Hash | null = null;
  let indexing: IndexingStatus = "indexed";
  let confirmedAny = false;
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

  try {
    setState({ stage: "preparing", label: `Checking wallet on ${activeChain.name}`, ...base });
    await getSigningClient(address, true);
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (step.skip && (await step.skip())) continue;

      setState({ stage: "preparing", label: step.label, ...base });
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
      setState({ stage: "wallet", label: step.label, ...base });
      const hash = await signer.writeContract({ ...(request as object), chain: activeChain } as never);
      lastHash = hash;
      openSubmissions.set(key, hash);
      save({ hash, label: step.label, stepIndex: i, chainStatus: "pending", indexing: "pending" });
      setState({ stage: "pending", hash, label: step.label, chainStatus: "pending", canRetry: false, ...base });

      // From here a failure is never a fabricated "failed receipt".
      let replacement: ReplacementInfo | null = null;
      let receipt: RawReceipt;
      try {
        receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: 1, onReplaced: (info) => { replacement = info; } });
      } catch (err) {
        const replaced = replacementFromError(err);
        if (replaced) {
          save({ hash, label: step.label, stepIndex: i, chainStatus: "replaced", indexing: "pending" });
          closeKey();
          setState({ stage: "failed", hash, label: step.label, chainStatus: "replaced", error: `Transaction was ${replaced} by another transaction with the same nonce. It did not execute.`, canRetry: !confirmedAny, ...base });
          return null;
        }
        save({ hash, label: step.label, stepIndex: i, chainStatus: "unknown", indexing: "pending" });
        // Outcome unknown: keep the submission open so it is not resubmitted.
        settledKey = true;
        setState({ stage: "pending", hash, label: step.label, chainStatus: "unknown", message: UNKNOWN_CONFIRMATION_MESSAGE, error: humanizeError(err), canRetry: false, ...base });
        return null;
      }

      let confirmedHash: Hash = hash;
      const rep = replacement as ReplacementInfo | null;
      if (rep) {
        const newHash = (rep.transaction?.hash ?? rep.transactionReceipt?.transactionHash) as Hash | undefined;
        if (rep.reason !== "repriced" || !newHash) {
          save({ hash, label: step.label, stepIndex: i, chainStatus: "replaced", indexing: "pending" });
          closeKey();
          setState({ stage: "failed", hash, replacedBy: newHash, label: step.label, chainStatus: "replaced", error: `Transaction was ${rep.reason} by another transaction with the same nonce. It did not execute.`, canRetry: !confirmedAny, ...base });
          return null;
        }
        confirmedHash = newHash;
      }

      if (!receiptAttributable(receipt, confirmedHash, account)) {
        save({ hash: confirmedHash, label: step.label, stepIndex: i, chainStatus: "unknown", indexing: "pending" });
        settledKey = true;
        setState({ stage: "pending", hash: confirmedHash, label: step.label, chainStatus: "unknown", message: "The receipt returned does not match this transaction or account. Status unknown.", canRetry: false, ...base });
        return null;
      }
      if (receipt.status !== "success") {
        save({ hash: confirmedHash, label: step.label, stepIndex: i, chainStatus: "reverted", indexing: "pending" });
        closeKey();
        setState({ stage: "failed", hash: confirmedHash, label: step.label, chainStatus: "reverted", error: "Transaction reverted on-chain.", canRetry: true, ...base });
        return null;
      }

      lastHash = confirmedHash;
      confirmedAny = true;
      openSubmissions.set(key, confirmedHash);
      save({ hash: confirmedHash, label: step.label, stepIndex: i, chainStatus: "confirmed", indexing: "pending" });
      // Intermediate steps stay busy so the next step is not raced; the final step is shown as confirmed immediately.
      setState({ stage: i === steps.length - 1 ? "confirmed" : "preparing", hash: confirmedHash, label: step.label, chainStatus: "confirmed", indexing: "pending", canRetry: false, ...base });

      const stepIndexing = await runCompletion(confirmedHash, i);
      if (stepIndexing === "delayed") indexing = "delayed";
      save({ hash: confirmedHash, label: step.label, stepIndex: i, chainStatus: "confirmed", indexing: stepIndexing });
      void runAnalytics(confirmedHash, i);
    }
    closeKey();
    if (!lastHash) {
      setState({ stage: "confirmed", label: steps[steps.length - 1]?.label, ...base, canRetry: false });
      return null;
    }
    setState({
      stage: "confirmed",
      hash: lastHash,
      label: steps[steps.length - 1]?.label,
      chainStatus: "confirmed",
      indexing,
      message: indexing === "delayed" ? INDEXING_DELAY_MESSAGE : undefined,
      canRetry: false,
      ...base,
    });
    return lastHash;
  } catch (err) {
    // Only pre-submission failures reach here (simulation, wallet rejection, write failure).
    closeKey();
    const message = humanizeError(err);
    const rejected = /rejected in wallet/i.test(message);
    if (confirmedAny && lastHash) {
      setState({ stage: "confirmed", hash: lastHash, chainStatus: "confirmed", indexing, error: `A later step did not run: ${message}`, canRetry: false, ...base });
      return lastHash;
    }
    const simulated = !rejected;
    setState({
      stage: "failed",
      error: simulated
        ? message.startsWith("Transaction failed")
          ? "Transaction simulation failed. Refresh the quote and try again."
          : `Transaction simulation failed. ${message}`
        : message,
      canRetry: true,
      ...base,
    });
    return null;
  }

  async function runCompletion(hash: Hash, stepIndex: number): Promise<IndexingStatus> {
    if (!onConfirmed) return "indexed";
    const once = `${chainId}:${account}:${hash.toLowerCase()}`;
    if (callbacksRun.has(once)) return "indexed";
    callbacksRun.add(once);
    const outcome = await settle(() => onConfirmed(hash, stepIndex), input.indexingTimeoutMs ?? DEFAULT_INDEXING_TIMEOUT_MS, input.schedule ?? defaultScheduler);
    if (outcome !== "ok") callbacksRun.delete(once); // allow a later manual indexing retry
    return outcome === "ok" ? "indexed" : "delayed";
  }

  async function runAnalytics(hash: Hash, stepIndex: number) {
    try {
      await input.onAnalytics?.(hash, stepIndex);
    } catch {
      /* analytics never affects transaction status */
    }
  }
}

/** Retry only the completion (indexing) callback for a confirmed hash. Never simulates, signs or submits. */
export async function retryIndexing(record: TxRecord, onConfirmed: (hash: Hash, stepIndex: number) => void | Promise<void>, opts: { store?: TxRecordStore | null; timeoutMs?: number; schedule?: Scheduler; now?: () => Date } = {}): Promise<IndexingStatus> {
  if (record.chainStatus !== "confirmed") return "pending";
  const outcome = await settle(() => onConfirmed(record.hash as Hash, record.stepIndex), opts.timeoutMs ?? DEFAULT_INDEXING_TIMEOUT_MS, opts.schedule ?? defaultScheduler);
  const indexing: IndexingStatus = outcome === "ok" ? "indexed" : "delayed";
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

function settle(run: () => void | Promise<void>, timeoutMs: number, schedule: Scheduler): Promise<"ok" | "failed" | "timeout"> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (s: "ok" | "failed" | "timeout") => {
      if (done) return;
      done = true;
      cancel();
      resolve(s);
    };
    const cancel = timeoutMs > 0 ? schedule(() => finish("timeout"), timeoutMs) : () => {};
    Promise.resolve()
      .then(run)
      .then(() => finish("ok"), () => finish("failed"));
  });
}

/** Reconcile a stored record from its receipt and release the in-session duplicate guard once the outcome is settled. */
export async function reconcileTransaction(...args: Parameters<typeof reconcileStoredTransaction>): Promise<ReconcileResult> {
  const result = await reconcileStoredTransaction(...args);
  if (result.status === "confirmed" || result.status === "reverted") openSubmissions.delete(result.record.key);
  return result;
}
