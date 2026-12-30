/**
 * Shared execution interfaces for testnet-first trading.
 * Implementations in this package prepare unsigned work and refuse network
 * signing or submission until a later approval.
 */
import type { Address, Hash, Hex } from "viem";
import type { TradingVenueId } from "@/lib/trading/chains";

export type ExecutionStage =
  | "wallet"
  | "approval"
  | "quote"
  | "gas"
  | "prepare"
  | "sign"
  | "submit"
  | "receipt"
  | "failed";

export type WalletConnection = {
  address: Address;
  chainId: number;
};

export type TokenApprovalRequest = {
  chainId: number;
  token: Address;
  spender: Address;
  amount: bigint;
  swapAmount: bigint;
  owner: Address;
};

export type SwapQuoteRequest = {
  chainId: number;
  venueId: TradingVenueId;
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  fee?: number;
};

export type SwapQuote = {
  chainId: number;
  venueId: TradingVenueId;
  amountIn: bigint;
  amountOut: bigint;
  minOut: bigint;
  expiresAt: number;
  pool?: Address | null;
};

export type GasEstimate = {
  chainId: number;
  gas: bigint | null;
  refused: boolean;
  reason: string | null;
};

export type UnsignedTransaction = {
  chainId: number;
  to: Address;
  data: Hex;
  value: bigint;
  label: string;
};

export type PreparedExecution = {
  chainId: number;
  venueId: TradingVenueId;
  wallet: Address;
  approvals: UnsignedTransaction[];
  swap: UnsignedTransaction | null;
  quote: SwapQuote | null;
};

export type SubmissionResult = {
  submitted: false;
  hash: Hash | null;
  reason: string;
};

export type ReceiptResult = {
  confirmed: boolean;
  reverted: boolean;
  hash: Hash | null;
  reason: string | null;
};

export type ExecutionFailure = {
  stage: ExecutionStage;
  reverted: boolean;
  rejected: boolean;
  message: string;
};

export interface WalletConnector {
  connect(expectedChainId: number): Promise<WalletConnection>;
}

export interface TokenApprover {
  prepareApproval(request: TokenApprovalRequest): UnsignedTransaction;
}

export interface SwapQuoter {
  quote(request: SwapQuoteRequest): Promise<SwapQuote>;
}

export interface GasEstimator {
  estimate(tx: UnsignedTransaction): Promise<GasEstimate>;
}

export interface TransactionPreparer {
  prepare(input: PreparedExecution): PreparedExecution;
}

export interface WalletSigner {
  sign(tx: UnsignedTransaction): Promise<never>;
}

export interface TransactionSubmitter {
  submit(tx: UnsignedTransaction): Promise<SubmissionResult>;
}

export interface ReceiptConfirmer {
  confirm(hash: Hash, chainId: number): Promise<ReceiptResult>;
}

export interface ExecutionFailureHandler {
  handle(error: unknown, stage: ExecutionStage): ExecutionFailure;
}
