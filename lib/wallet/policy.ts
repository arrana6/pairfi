/** Admin never mounts the social wallet provider. */
export function isAdminPath(path: string) {
  return path === "/admin" || path.startsWith("/admin/");
}

export type LinkedWalletAccount = {
  type: string;
  address?: string;
  walletClientType?: string;
  chainType?: string;
};

/** Embedded EVM address linked to the authenticated user. Social identity is not a wallet. */
export function embeddedWalletAddress(accounts: LinkedWalletAccount[] | null | undefined): string | null {
  const wallet = accounts?.find((account) => account.type === "wallet" && account.walletClientType === "privy" && account.chainType === "ethereum" && account.address);
  return wallet?.address ?? null;
}

export type WalletIdentity = { address: string; walletClientType: string };
/** A disappeared selection must not silently resolve to a different wallet. */
export function selectedWallet<T extends WalletIdentity>(wallets: T[], address: string | null): T | undefined {
  return address ? wallets.find((wallet) => wallet.address.toLowerCase() === address.toLowerCase()) : undefined;
}
export function assertWalletUnchanged(expected: string, actual?: string, chainId?: number, expectedChainId?: number) {
  if (!actual || expected.toLowerCase() !== actual.toLowerCase()) {
    throw new Error("Your active wallet changed. Review the account and try again.");
  }
  if (expectedChainId != null && chainId !== expectedChainId) {
    throw new Error("Wrong network. Switch to the PairFi transaction network and try again.");
  }
}
export function walletError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/reject|denied|cancel/i.test(message)) return "Request cancelled. You can try again when ready.";
  if (/insufficient funds/i.test(message)) return "Insufficient ETH to pay for gas.";
  if (/chain|network/i.test(message)) return "Wrong network or network unavailable. Check your wallet and try again.";
  return "We couldn’t complete that request. Please try again, or connect an existing wallet.";
}
