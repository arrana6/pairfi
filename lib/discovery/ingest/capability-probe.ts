/**
 * Credential-safe capability-probe policy.
 *
 * Live execution stays refused. This module never opens a socket, never reads
 * a credential file, and never prints an endpoint URL or API key.
 */
import {
  DRPC_FREE_RPS,
  VALIDATION_CLOUD_FREE_RPS,
  VALIDATION_CLOUD_PROBE_MAX_NOTIFICATIONS,
  VALIDATION_CLOUD_WSS_NOTIFICATION_CU,
  estimateProbeCu,
  type WeightedProvider,
} from "./provider-weights";
import { DiscoveryIngestError } from "./types";

export const CAPABILITY_PROBE_CHAIN_ID = 4663;
export const CAPABILITY_PROBE_MAX_WALL_CLOCK_MS = 10 * 60 * 1000;
export const CAPABILITY_PROBE_MAX_CONCURRENCY = 1;
export const CAPABILITY_PROBE_MAX_RETRIES = 0;

export const DRPC_PROBE_METHODS = [
  "eth_chainId",
  "eth_blockNumber",
  "eth_getBlockByNumber",
  "eth_getBlockByNumber",
  "eth_getLogs",
  "eth_getLogs",
  "eth_getLogs",
  "eth_getBlockReceipts",
] as const;

export const VALIDATION_CLOUD_PROBE_HTTPS_METHODS = [
  "eth_chainId",
  "eth_blockNumber",
  "eth_getBlockByNumber",
  "eth_getBlockByNumber",
  "eth_getLogs",
  "eth_getLogs",
  "eth_getLogs",
  "eth_getBlockReceipts",
] as const;

export const VALIDATION_CLOUD_PROBE_WSS_METHODS = ["eth_subscribe", "eth_unsubscribe"] as const;

export type CapabilityProbeProvider =
  | "drpc-rpc"
  | "validation-cloud-rpc"
  | "quicknode-block-receipts"
  | "goldsky-raw-blocks-logs";

export type CapabilityProbePlan = {
  provider: CapabilityProbeProvider;
  chainId: typeof CAPABILITY_PROBE_CHAIN_ID;
  maxHttpsRequests: number;
  maxWssSubscriptions: number;
  maxWssNotifications: number;
  maxCuOrCredits: number;
  maxWallClockMs: number;
  maxConcurrency: number;
  maxRetries: number;
  documentedRps: number | null;
  liveExecution: "refused";
  refusalReasons: string[];
};

export type CapabilityProbeEnv = {
  DISCOVERY_CAPABILITY_PROBE_LIVE?: string;
  DISCOVERY_CAPABILITY_PROBE_OWNER_APPROVAL?: string;
  DISCOVERY_DRPC_FREE_CUTOFF_CONFIRMED?: string;
  DISCOVERY_VALIDATION_CLOUD_FREE_CUTOFF_CONFIRMED?: string;
  DISCOVERY_QUICKNODE_HARD_LIMIT_CONFIRMED?: string;
  DISCOVERY_GOLDSKY_HARD_LIMIT_CONFIRMED?: string;
};

const SECRET_ENV_NAMES = [
  "DISCOVERY_RPC_URL",
  "DISCOVERY_VERIFY_RPC_URL",
  "DISCOVERY_DRPC_RPC_URL",
  "DISCOVERY_VALIDATION_CLOUD_RPC_URL",
  "DISCOVERY_VALIDATION_CLOUD_WSS_URL",
  "QUICKNODE_RPC_URL",
  "GOLDSKY_API_KEY",
] as const;

function flagTrue(value: string | undefined): boolean {
  return value?.trim().toLowerCase() === "true";
}

export function redactProbeSecrets(text: string): string {
  return text
    .replace(/https?:\/\/[^\s"'\\]+/gi, "[redacted-url]")
    .replace(/wss?:\/\/[^\s"'\\]+/gi, "[redacted-url]")
    .replace(/(api[_-]?key|token|secret)=([^&\s]+)/gi, "$1=[redacted]");
}

export function probeCredentialHandlesPresent(env: NodeJS.ProcessEnv = process.env): string[] {
  return SECRET_ENV_NAMES.filter((name) => Boolean(env[name]?.trim()));
}

export function drpcProbePlan(): CapabilityProbePlan {
  const estimate = estimateProbeCu("drpc-rpc", DRPC_PROBE_METHODS);
  return {
    provider: "drpc-rpc",
    chainId: CAPABILITY_PROBE_CHAIN_ID,
    maxHttpsRequests: 12,
    maxWssSubscriptions: 0,
    maxWssNotifications: 0,
    maxCuOrCredits: 2_000,
    maxWallClockMs: CAPABILITY_PROBE_MAX_WALL_CLOCK_MS,
    maxConcurrency: CAPABILITY_PROBE_MAX_CONCURRENCY,
    maxRetries: CAPABILITY_PROBE_MAX_RETRIES,
    documentedRps: DRPC_FREE_RPS,
    liveExecution: "refused",
    refusalReasons: [
      "Free-plan archive, Debug/Trace, and WebSocket are documented as unavailable.",
      "Robinhood mainnet and testnet are listed as Premium access.",
      "Free cutoff is not established from official billing docs alone.",
      "Robinhood Free eth_getLogs block range is not stated on the Robinhood method page.",
      `Conservative documented estimate for the proposed HTTPS calls is ${estimate.conservativeCu} CU, still subject to later approval.`,
      "Owner approval is required before any live request.",
    ],
  };
}

export function validationCloudProbePlan(): CapabilityProbePlan {
  const estimate = estimateProbeCu("validation-cloud-rpc", [
    ...VALIDATION_CLOUD_PROBE_HTTPS_METHODS,
    ...VALIDATION_CLOUD_PROBE_WSS_METHODS,
  ]);
  const notificationCu = VALIDATION_CLOUD_PROBE_MAX_NOTIFICATIONS * VALIDATION_CLOUD_WSS_NOTIFICATION_CU;
  const conservativeNotificationCu = Math.ceil(notificationCu * 1.25);
  return {
    provider: "validation-cloud-rpc",
    chainId: CAPABILITY_PROBE_CHAIN_ID,
    maxHttpsRequests: 12,
    maxWssSubscriptions: 1,
    maxWssNotifications: VALIDATION_CLOUD_PROBE_MAX_NOTIFICATIONS,
    maxCuOrCredits: 2_000,
    maxWallClockMs: CAPABILITY_PROBE_MAX_WALL_CLOCK_MS,
    maxConcurrency: CAPABILITY_PROBE_MAX_CONCURRENCY,
    maxRetries: CAPABILITY_PROBE_MAX_RETRIES,
    documentedRps: VALIDATION_CLOUD_FREE_RPS,
    liveExecution: "refused",
    refusalReasons: [
      "Free-plan hard cutoff is not stated on the billing page; Scale is pay-as-you-go above 50M CU.",
      "Quota-disable behavior appears in Admin API and changelog notes, which Free cannot call.",
      "Owner dashboard confirmation of Free plan, remaining CU, and cutoff is still required.",
      `Conservative documented estimate for the proposed HTTPS and WSS calls is ${estimate.conservativeCu + conservativeNotificationCu} CU, including at most ${VALIDATION_CLOUD_PROBE_MAX_NOTIFICATIONS} notifications at 10 CU each.`,
      "A 10-minute newHeads subscription without a notification cap can exceed 2,000 CU.",
      "Owner approval is required before any live request or subscription.",
    ],
  };
}

export function quicknodeProbePlan(): CapabilityProbePlan {
  return {
    provider: "quicknode-block-receipts",
    chainId: CAPABILITY_PROBE_CHAIN_ID,
    maxHttpsRequests: 0,
    maxWssSubscriptions: 0,
    maxWssNotifications: 0,
    maxCuOrCredits: 0,
    maxWallClockMs: CAPABILITY_PROBE_MAX_WALL_CLOCK_MS,
    maxConcurrency: CAPABILITY_PROBE_MAX_CONCURRENCY,
    maxRetries: CAPABILITY_PROBE_MAX_RETRIES,
    documentedRps: null,
    liveExecution: "refused",
    refusalReasons: [
      "Remaining credits, credit expiry, and account billing version are unconfirmed.",
      "Paid plans document overage and no hard spending cap.",
      "No stream is authorized.",
    ],
  };
}

export function goldskyProbePlan(): CapabilityProbePlan {
  return {
    provider: "goldsky-raw-blocks-logs",
    chainId: CAPABILITY_PROBE_CHAIN_ID,
    maxHttpsRequests: 0,
    maxWssSubscriptions: 0,
    maxWssNotifications: 0,
    maxCuOrCredits: 0,
    maxWallClockMs: CAPABILITY_PROBE_MAX_WALL_CLOCK_MS,
    maxConcurrency: CAPABILITY_PROBE_MAX_CONCURRENCY,
    maxRetries: CAPABILITY_PROBE_MAX_RETRIES,
    documentedRps: null,
    liveExecution: "refused",
    refusalReasons: [
      "Remaining Starter credits and any calendar expiry are unconfirmed.",
      "Starter allows one Turbo pipeline. One pipeline may declare multiple sources; size-S fitness for Raw Blocks plus Raw Logs is unmeasured.",
      "No pipeline is authorized.",
    ],
  };
}

export function capabilityProbePlan(provider: CapabilityProbeProvider): CapabilityProbePlan {
  if (provider === "drpc-rpc") return drpcProbePlan();
  if (provider === "validation-cloud-rpc") return validationCloudProbePlan();
  if (provider === "quicknode-block-receipts") return quicknodeProbePlan();
  return goldskyProbePlan();
}

export function refuseLiveCapabilityProbe(
  provider: CapabilityProbeProvider,
  env: CapabilityProbeEnv | NodeJS.ProcessEnv = process.env,
): never {
  const plan = capabilityProbePlan(provider);
  const reasons = [...plan.refusalReasons];
  if (flagTrue(env.DISCOVERY_CAPABILITY_PROBE_LIVE) || flagTrue(env.DISCOVERY_CAPABILITY_PROBE_OWNER_APPROVAL)) {
    reasons.push("Approval flags cannot override the current documentation and inventory blockers.");
  }
  if (provider === "drpc-rpc" && !flagTrue(env.DISCOVERY_DRPC_FREE_CUTOFF_CONFIRMED)) {
    reasons.push("dRPC Free cutoff remains unconfirmed.");
  }
  if (provider === "validation-cloud-rpc" && !flagTrue(env.DISCOVERY_VALIDATION_CLOUD_FREE_CUTOFF_CONFIRMED)) {
    reasons.push("Validation Cloud Free cutoff remains unconfirmed.");
  }
  if (provider === "quicknode-block-receipts" && !flagTrue(env.DISCOVERY_QUICKNODE_HARD_LIMIT_CONFIRMED)) {
    reasons.push("QuickNode hard spending limit remains unconfirmed.");
  }
  if (provider === "goldsky-raw-blocks-logs" && !flagTrue(env.DISCOVERY_GOLDSKY_HARD_LIMIT_CONFIRMED)) {
    reasons.push("Goldsky hard spending protection remains unconfirmed.");
  }
  throw new DiscoveryIngestError(
    "capability-probe-refused",
    redactProbeSecrets(`${provider} live capability probe is refused. ${reasons.join(" ")}`),
  );
}

export function dryRunCapabilityProbe(provider: CapabilityProbeProvider): CapabilityProbePlan {
  const plan = capabilityProbePlan(provider);
  if (plan.maxHttpsRequests > 12) {
    throw new DiscoveryIngestError("probe-bound", `${provider} HTTPS request bound exceeds 12.`);
  }
  if (plan.maxCuOrCredits > 2_000 && (provider === "drpc-rpc" || provider === "validation-cloud-rpc")) {
    throw new DiscoveryIngestError("probe-bound", `${provider} CU bound exceeds 2,000.`);
  }
  if (plan.maxConcurrency !== 1 || plan.maxRetries !== 0) {
    throw new DiscoveryIngestError("probe-bound", `${provider} concurrency or retry bound is unsafe.`);
  }
  if (provider === "drpc-rpc" || provider === "validation-cloud-rpc") {
    const methods =
      provider === "drpc-rpc"
        ? DRPC_PROBE_METHODS
        : [...VALIDATION_CLOUD_PROBE_HTTPS_METHODS, ...VALIDATION_CLOUD_PROBE_WSS_METHODS];
    const estimate = estimateProbeCu(provider as WeightedProvider, methods);
    const notificationCu =
      provider === "validation-cloud-rpc"
        ? Math.ceil(plan.maxWssNotifications * VALIDATION_CLOUD_WSS_NOTIFICATION_CU * 1.25)
        : 0;
    if (estimate.conservativeCu + notificationCu > plan.maxCuOrCredits) {
      throw new DiscoveryIngestError("probe-bound", `${provider} conservative CU estimate exceeds the probe cap.`);
    }
    if (provider === "validation-cloud-rpc" && plan.maxWssNotifications <= 0) {
      throw new DiscoveryIngestError("probe-bound", "Validation Cloud WSS probe requires a notification cap.");
    }
    if (methods.length > plan.maxHttpsRequests + plan.maxWssSubscriptions) {
      throw new DiscoveryIngestError("probe-bound", `${provider} planned calls exceed the request cap.`);
    }
  }
  return plan;
}
