"use client";

import { useTransactionWallet } from "@/hooks/use-transaction-wallet";
import { TransactionHistory } from "@/components/transaction-history";
import { activeChain } from "@/lib/chain/config";

/**
 * Read-only transaction history view. It contains no trading controls and never signs or submits: statuses come from
 * saved records reconciled through a receipt-only reader. No indexing callback is passed, so no retry button is shown.
 */
export function TransactionsView() {
  const { address, isConnected, chainId, walletMismatch } = useTransactionWallet();
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Transactions</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Transactions submitted from this browser tab. Saved statuses are hints until a matching on-chain receipt is checked.
        </p>
      </div>
      {!isConnected || !address ? (
        <div data-testid="tx-connect-prompt" className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
          {walletMismatch ? "Choose wallet to see transactions for the selected account." : "Sign in to see transactions for this wallet."}
        </div>
      ) : chainId !== activeChain.id ? (
        <div data-testid="tx-wrong-chain" className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
          Switch to {activeChain.name} to see transactions for this network.
        </div>
      ) : (
        <TransactionHistory showEmpty />
      )}
    </div>
  );
}
