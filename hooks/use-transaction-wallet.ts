"use client";

import { useAccount, useConfig, useWalletClient } from "wagmi";
import { switchChain } from "wagmi/actions";
import type { Address } from "viem";
import { activeChain } from "@/lib/chain/config";
import { prepareWallet } from "@/lib/wallet/prepare";
import { useWalletSession } from "@/components/wallet/session";

/** All wallet origins use the same wagmi signer; no provider-specific trading paths. */
export function useTransactionWallet() {
  const config = useConfig();
  const account = useAccount();
  const { data: walletClient } = useWalletClient();
  const session = useWalletSession();
  const selected = !session || session.selectedAddress?.toLowerCase() === account.address?.toLowerCase();
  const walletMismatch = Boolean(session && account.isConnected && account.address && session.selectedAddress?.toLowerCase() !== account.address.toLowerCase());

  async function getSigningClient(expectedAddress: Address, allowSwitch = false) {
    if (!selected) throw new Error("Choose an active wallet before continuing.");
    return prepareWallet(config, expectedAddress, activeChain.id, allowSwitch);
  }
  return {
    address: selected ? account.address : undefined,
    chainId: account.chainId,
    isConnected: selected && account.isConnected,
    walletMismatch,
    walletClient: selected ? walletClient : undefined,
    getSigningClient,
    switchChain: (chainId: number) => switchChain(config, { chainId }),
    signMessage: async (message: string) => {
      if (!account.address) throw new Error("Sign in or connect a wallet first.");
      const client = await getSigningClient(account.address, true);
      return client.signMessage({ account: account.address, message });
    },
    sendTransaction: async (request: { to: Address; data?: `0x${string}`; value?: bigint }) => {
      if (!account.address) throw new Error("Sign in or connect a wallet first.");
      const client = await getSigningClient(account.address, true);
      return client.sendTransaction({ ...request, account: account.address, chain: activeChain });
    },
  };
}
