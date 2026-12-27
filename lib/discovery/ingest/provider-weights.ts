/**
 * Documented provider method weights and conservative probe estimates.
 *
 * These tables record public documentation retrieved on December 25, 2026.
 * They are not live-measured charges. Unknown methods use a conservative
 * default. Local estimates never authorize a live request.
 */
import { DiscoveryIngestError } from "./types";

export const DRPC_DOCUMENTED_DEFAULT_CU = 20;
export const DRPC_FREE_RATE_LIMIT_MIN_CU = 10;
export const VALIDATION_CLOUD_CONSERVATIVE_DEFAULT_CU = 80;
export const QUICKNODE_STREAM_DEFAULT_CREDITS_PER_BLOCK = {
  block: 20,
  "block-with-receipts": 40,
  receipts: 20,
  transactions: 20,
  logs: 20,
} as const;

/** dRPC compute-unit table: most methods 20 CU; a few identity methods 0 CU. */
export const DRPC_METHOD_CU: Record<string, number> = {
  eth_chainId: 0,
  net_version: 0,
  web3_clientVersion: 0,
  eth_blockNumber: 20,
  eth_getBlockByNumber: 20,
  eth_getBlockByHash: 20,
  eth_getLogs: 20,
  eth_getBlockReceipts: 20,
  eth_getTransactionReceipt: 20,
  eth_getTransactionByHash: 20,
  eth_call: 20,
  eth_getCode: 20,
  eth_getBalance: 20,
  eth_getStorageAt: 20,
  eth_subscribe: 20,
  eth_unsubscribe: 20,
  debug_traceTransaction: 20,
  debug_traceBlockByNumber: 20,
};

/**
 * Validation Cloud Robinhood Chain compute units from the chain overview.
 * WSS notifications are documented separately at 10 CU each.
 */
export const VALIDATION_CLOUD_WSS_NOTIFICATION_CU = 10;
export const VALIDATION_CLOUD_PROBE_MAX_NOTIFICATIONS = 8;
export const VALIDATION_CLOUD_ROBINHOOD_METHOD_CU: Record<string, number> = {
  eth_chainId: 10,
  net_version: 10,
  eth_blockNumber: 20,
  eth_feeHistory: 20,
  eth_subscribe: 20,
  eth_unsubscribe: 20,
  eth_call: 40,
  eth_getBalance: 40,
  eth_getBlockByHash: 40,
  eth_getBlockByNumber: 40,
  eth_getBlockReceipts: 40,
  eth_getCode: 40,
  eth_getStorageAt: 40,
  eth_getTransactionByHash: 40,
  eth_getTransactionReceipt: 40,
  eth_getLogs: 80,
  debug_traceTransaction: 80,
  debug_traceBlockByNumber: 80,
  debug_traceCall: 80,
};

export const VALIDATION_CLOUD_ROBINHOOD_GETLOGS_MAX_BLOCKS = 2_000n;
export const DRPC_FREE_GETLOGS_MAX_BLOCKS_OTHER_CHAINS = 100n;
export const DRPC_FREE_LOG_RESULT_CAP = 10_000;
export const DRPC_FREE_TIMEOUT_MS = 2_000;
export const DRPC_FREE_BATCH_LIMIT = 3;
export const DRPC_FREE_RPS = 25;
export const VALIDATION_CLOUD_FREE_RPS = 120;
export const DRPC_DOCUMENTED_FREE_CU = 50_000_000;
export const VALIDATION_CLOUD_DOCUMENTED_FREE_CU = 50_000_000;

export type WeightedProvider = "drpc-rpc" | "validation-cloud-rpc";

export function documentedMethodCu(provider: WeightedProvider, method: string): number {
  if (provider === "drpc-rpc") {
    return DRPC_METHOD_CU[method] ?? DRPC_DOCUMENTED_DEFAULT_CU;
  }
  return VALIDATION_CLOUD_ROBINHOOD_METHOD_CU[method] ?? VALIDATION_CLOUD_CONSERVATIVE_DEFAULT_CU;
}

/**
 * Conservative CU used for local probe accounting.
 * dRPC 0-CU methods still consume at least 10 CU of Free rate-limit budget.
 */
export function conservativeMethodCu(provider: WeightedProvider, method: string): number {
  const documented = documentedMethodCu(provider, method);
  if (provider === "drpc-rpc") {
    return Math.max(documented, DRPC_FREE_RATE_LIMIT_MIN_CU);
  }
  return documented;
}

export function estimateProbeCu(
  provider: WeightedProvider,
  methods: readonly string[],
  uncertaintyBps = 2_500,
): { documentedCu: number; conservativeCu: number } {
  if (!Number.isInteger(uncertaintyBps) || uncertaintyBps < 0) {
    throw new DiscoveryIngestError("malformed-quota", "Probe uncertainty must be a non-negative integer.");
  }
  let documentedCu = 0;
  let conservativeCu = 0;
  for (const method of methods) {
    documentedCu += documentedMethodCu(provider, method);
    conservativeCu += conservativeMethodCu(provider, method);
  }
  conservativeCu = Math.ceil(conservativeCu * (1 + uncertaintyBps / 10_000));
  return { documentedCu, conservativeCu };
}

export function quicknodeStreamCredits(dataset: keyof typeof QUICKNODE_STREAM_DEFAULT_CREDITS_PER_BLOCK, blocks: number): number {
  if (!Number.isInteger(blocks) || blocks < 0) {
    throw new DiscoveryIngestError("malformed-quota", "QuickNode stream block count must be a non-negative integer.");
  }
  return QUICKNODE_STREAM_DEFAULT_CREDITS_PER_BLOCK[dataset] * blocks;
}
