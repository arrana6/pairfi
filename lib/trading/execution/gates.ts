/**
 * Execution approval gates. Source constants, not environment variables.
 * Testnet preparation is allowed. Signing and submission stay closed until a
 * separate operator approval. Mainnet execution stays closed.
 */
import { LIVE_TRADING_ENABLED } from "@/lib/trading/safety/live-gate";

export const TESTNET_EXECUTION_ENABLED = false;
export const MAINNET_EXECUTION_ENABLED = false;
export const TESTNET_RPC_APPROVED = false;
export const WALLET_SIGNING_APPROVED = false;

export type ExecutionGateStatus = {
  liveTradingEnabled: false;
  testnetExecutionEnabled: false;
  mainnetExecutionEnabled: false;
  testnetRpcApproved: false;
  walletSigningApproved: false;
  submission: "refused";
};

export function executionGateStatus(): ExecutionGateStatus {
  return {
    liveTradingEnabled: false,
    testnetExecutionEnabled: false,
    mainnetExecutionEnabled: false,
    testnetRpcApproved: false,
    walletSigningApproved: false,
    submission: "refused",
  };
}

export function executionSubmissionAllowed(chainId: number): boolean {
  if (LIVE_TRADING_ENABLED !== false) return false;
  if (TESTNET_EXECUTION_ENABLED !== false) return false;
  if (MAINNET_EXECUTION_ENABLED !== false) return false;
  if (TESTNET_RPC_APPROVED !== false) return false;
  if (WALLET_SIGNING_APPROVED !== false) return false;
  void chainId;
  return false;
}
