/**
 * Offline execution adapters. These implement the shared trading interfaces
 * without RPC, wallet signing, or submission.
 */
import type { Hash } from "viem";
import { prepareErc20Approval } from "./prepare";
import {
  refuseExecutionSubmission,
  refuseGasEstimation,
  refuseReceiptConfirmation,
  refuseWalletSigning,
} from "./pipeline";
import { handleExecutionFailure } from "./failures";
import type {
  ExecutionFailureHandler,
  GasEstimator,
  ReceiptConfirmer,
  SwapQuote,
  SwapQuoteRequest,
  SwapQuoter,
  TokenApprovalRequest,
  TokenApprover,
  TransactionSubmitter,
  UnsignedTransaction,
  WalletConnector,
  WalletSigner,
} from "./types";

export const offlineWalletConnector: WalletConnector = {
  async connect() {
    throw new Error("Trading wallet connection requires approved testnet access.");
  },
};

export const offlineTokenApprover: TokenApprover = {
  prepareApproval(request: TokenApprovalRequest): UnsignedTransaction {
    return prepareErc20Approval(request);
  },
};

export const offlineSwapQuoter: SwapQuoter = {
  async quote(_request: SwapQuoteRequest): Promise<SwapQuote> {
    throw new Error("Swap quoting requires approved testnet RPC access.");
  },
};

export const offlineGasEstimator: GasEstimator = {
  async estimate(tx: UnsignedTransaction) {
    const refused = refuseGasEstimation();
    return { chainId: tx.chainId, gas: null, refused: refused.refused, reason: refused.reason };
  },
};

export const offlineWalletSigner: WalletSigner = {
  async sign() {
    refuseWalletSigning();
  },
};

export const offlineTransactionSubmitter: TransactionSubmitter = {
  async submit(tx: UnsignedTransaction) {
    return refuseExecutionSubmission(tx.chainId);
  },
};

export const offlineReceiptConfirmer: ReceiptConfirmer = {
  async confirm(_hash: Hash, _chainId: number) {
    const refused = refuseReceiptConfirmation();
    return { confirmed: false, reverted: false, hash: null, reason: refused.reason };
  },
};

export const offlineFailureHandler: ExecutionFailureHandler = {
  handle: handleExecutionFailure,
};
