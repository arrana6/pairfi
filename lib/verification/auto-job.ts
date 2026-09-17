import { getAddress, type Address } from "viem";
import { ROBINHOOD_TESTNET_CHAIN_ID } from "./constants";
import { VerificationError, type VerificationOutcome } from "./types";

export type AutoVerifyResult = {
  outcome: VerificationOutcome;
  submitted: boolean;
  errorCode?: string;
  retryable?: boolean;
};

export type AutoVerifyFn = (address: Address) => Promise<AutoVerifyResult>;

export type TokenVerificationScheduler = {
  enqueue: (address: string) => { accepted: boolean; reason: string };
  idle: () => Promise<void>;
  reset: () => void;
  inflight: ReadonlySet<string>;
  completed: ReadonlyMap<string, AutoVerifyResult>;
  submissions: readonly string[];
  attempts: ReadonlyMap<string, number>;
};

function normalize(address: string): Address {
  return getAddress(address.trim().toLowerCase());
}

function envEnabled(): boolean {
  const raw = (process.env.PAIRFI_AUTO_VERIFY_TOKENS ?? "").toLowerCase().trim();
  if (raw === "false" || raw === "0" || raw === "no" || raw === "off") return false;
  return true;
}

function configuredChainId(): number {
  return Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? ROBINHOOD_TESTNET_CHAIN_ID);
}

function isTerminalSuccess(outcome: VerificationOutcome): boolean {
  return outcome === "VERIFIED" || outcome === "ALREADY_VERIFIED";
}

export function createTokenVerificationScheduler(opts?: {
  verify?: AutoVerifyFn;
  enabled?: boolean;
  chainId?: number;
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
  retryDelayMs?: number;
}): TokenVerificationScheduler {
  const inflight = new Set<string>();
  const completed = new Map<string, AutoVerifyResult>();
  const submissions: string[] = [];
  const attempts = new Map<string, number>();
  const running: Promise<void>[] = [];
  const maxAttempts = opts?.maxAttempts ?? 4;
  const retryDelayMs = opts?.retryDelayMs ?? 1_500;
  const sleep = opts?.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const enabled = opts?.enabled ?? envEnabled();
  const chainId = opts?.chainId ?? configuredChainId();
  const verify = opts?.verify ?? defaultVerify;

  function enqueue(address: string): { accepted: boolean; reason: string } {
    if (!enabled) return { accepted: false, reason: "disabled" };
    if (chainId !== ROBINHOOD_TESTNET_CHAIN_ID) return { accepted: false, reason: "wrong_chain" };
    let addr: Address;
    try {
      addr = normalize(address);
    } catch {
      return { accepted: false, reason: "invalid_address" };
    }
    const done = completed.get(addr);
    if (done && isTerminalSuccess(done.outcome)) return { accepted: false, reason: "already_done" };
    if (inflight.has(addr)) return { accepted: false, reason: "inflight" };
    inflight.add(addr);
    const task = run(addr).finally(() => {
      inflight.delete(addr);
      const idx = running.indexOf(task);
      if (idx >= 0) running.splice(idx, 1);
    });
    running.push(task);
    return { accepted: true, reason: "queued" };
  }

  async function run(address: Address): Promise<void> {
    let last: AutoVerifyResult = { outcome: "FAILED", submitted: false, retryable: true };
    for (let i = 1; i <= maxAttempts; i++) {
      attempts.set(address, i);
      try {
        const result = await verify(address);
        if (result.submitted) submissions.push(address);
        last = result;
        if (isTerminalSuccess(result.outcome)) {
          completed.set(address, result);
          return;
        }
        if (!result.retryable) {
          completed.set(address, result);
          return;
        }
      } catch (err) {
        const retryable = err instanceof VerificationError ? err.retryable : true;
        last = {
          outcome: "FAILED",
          submitted: false,
          errorCode: err instanceof VerificationError ? err.code : "UNKNOWN_FAILURE",
          retryable,
        };
        if (!retryable) {
          completed.set(address, last);
          return;
        }
      }
      if (i < maxAttempts) await sleep(retryDelayMs * i);
    }
    completed.set(address, last);
  }

  return {
    enqueue,
    idle: async () => {
      while (running.length) await Promise.all(running.slice());
    },
    reset: () => {
      inflight.clear();
      completed.clear();
      submissions.length = 0;
      attempts.clear();
      running.length = 0;
    },
    inflight,
    completed,
    submissions,
    attempts,
  };
}

async function defaultVerify(address: Address): Promise<AutoVerifyResult> {
  const { verifyTestnetPairFiToken } = await import("./workflow");
  const report = await verifyTestnetPairFiToken({
    address,
    submit: true,
    pollAttempts: 12,
    pollMs: 3_000,
  });
  return {
    outcome: report.outcome,
    submitted: report.submitted,
    retryable: false,
  };
}

const defaultScheduler = createTokenVerificationScheduler();

/**
 * Fire-and-forget. Must never throw: token indexing already succeeded.
 */
export function notifyTokenCreatedForVerification(address: string): void {
  try {
    const result = defaultScheduler.enqueue(address);
    if (result.accepted) {
      console.log(`[indexer] queued Blockscout verification for ${address.toLowerCase()}`);
    }
  } catch (err) {
    console.warn(
      `[indexer] token verification schedule skipped ${address}: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`,
    );
  }
}

export function tokenCreatedVerificationScheduler(): TokenVerificationScheduler {
  return defaultScheduler;
}
