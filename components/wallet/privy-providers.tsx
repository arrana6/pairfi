"use client";

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { PrivyProvider, usePrivy, useWallets, useLogin, useConnectWallet, useExportWallet, useModalStatus, useMfa, useMfaEnrollment, type ConnectedWallet, type User } from "@privy-io/react-auth";
import { WagmiProvider, createConfig } from "@privy-io/wagmi";
import { disconnect } from "wagmi/actions";
import { createStorage, http } from "wagmi";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WalletSessionContext } from "./session";
import { activeChain } from "@/lib/chain/config";
import { walletChains } from "@/lib/wallet/chains";
import { selectedWallet, walletError } from "@/lib/wallet/policy";
import { embeddedAddressFromAccounts, pairFiWalletSessionMode, rememberedWallets, resumePairFiWalletSession, signOutPairFi, subscribePairFiWalletSession } from "@/lib/wallet/logout";

function ownedEmbeddedAddress(user: User | null) {
  return embeddedAddressFromAccounts(user?.linkedAccounts ?? []);
}

function Session({ children, onFallback }: { children: ReactNode; onFallback: () => void }) {
  const { ready, authenticated, user, logout, getAccessToken } = usePrivy();
  const { wallets } = useWallets();
  const { isOpen } = useModalStatus();
  const { exportWallet } = useExportWallet();
  const { promptMfa, clear } = useMfa();
  const { showMfaEnrollmentModal } = useMfaEnrollment();
  // undefined restores only the authenticated user's own embedded wallet.
  // null explicitly clears selection; a missing external wallet never selects another.
  const [selection, setSelection] = useState<string | null | undefined>(undefined);
  const sessionMode = useSyncExternalStore(subscribePairFiWalletSession, () => pairFiWalletSessionMode(window.localStorage), () => "pending" as const);
  const signedOut = sessionMode !== "active";
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const controller = new AbortController();
    let first = true;
    const sync = async () => {
      try {
        const token = authenticated && !signedOut ? await getAccessToken() : null;
        if (cancelled) return;
        const response = await fetch("/api/auth/session", {
          method: token ? "POST" : "DELETE",
          headers: token ? { authorization: `Bearer ${token}` } : {},
          signal: controller.signal,
        });
        if (!cancelled && response.ok && first) { first = false; router.refresh(); }
      } catch { /* A missing or expired server session continues to fail closed. */ }
    };
    void sync();
    const timer = setInterval(() => void sync(), 4 * 60_000);
    return () => { cancelled = true; controller.abort(); clearInterval(timer); };
  }, [ready, authenticated, signedOut, user?.id, getAccessToken, router]);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, refetchOnWindowFocus: false, retry: 1 } } }));
  const [config] = useState(() => createConfig({
    chains: walletChains,
    transports: Object.fromEntries(walletChains.map((chain) => [chain.id, http(chain.rpcUrls.default.http[0])])),
    storage: createStorage({ key: "pairfi.public-wallet", storage: typeof window === "undefined" ? undefined : window.localStorage }),
  }));
  const activeAddress = signedOut ? null : selection === undefined ? (authenticated ? ownedEmbeddedAddress(user) : null) : selection;
  const pickWallet = useCallback(({ wallets: connected }: { wallets: ConnectedWallet[] }) => {
    if (signedOut) return undefined;
    return selectedWallet(connected, activeAddress);
  }, [activeAddress, signedOut]);
  const resume = () => { resumePairFiWalletSession(window.localStorage); };
  const fail = () => { setBusy(false); setError("Sign-in was cancelled or couldn’t finish. Please try again, or connect an existing wallet."); };
  const { login } = useLogin({
    onComplete: ({ user: signedInUser }) => { resume(); setSelection(ownedEmbeddedAddress(signedInUser)); setError(null); },
    onError: fail,
  });
  const { connectWallet } = useConnectWallet({
    onSuccess: ({ wallet }) => { resume(); setSelection(wallet.address); setError(null); },
    onError: fail,
  });
  async function safely(action: () => Promise<void>) {
    setError(null); setBusy(true);
    try { await action(); } catch (err) { setError(walletError(err)); } finally { setBusy(false); }
  }
  return (
    <QueryClientProvider client={queryClient}>
      <WagmiProvider config={config} setActiveWalletForWagmi={pickWallet}>
        <WalletSessionContext.Provider value={{
          // Authentication can begin before a wallet has finished initializing.
          ready, authenticated, busy: busy || isOpen, error,
          wallets: rememberedWallets(wallets.map((wallet) => ({ address: wallet.address, embedded: wallet.walletClientType === "privy" })), signedOut),
          selectedAddress: activeAddress,
          login: (method) => { setError(null); login({ loginMethods: [method] }); },
          connect: () => { setError(null); connectWallet({ walletChainType: "ethereum-only" }); },
          select: async (address) => { if (signedOut) return; if (selectedWallet(wallets, address)) { setSelection(address); setError(null); } },
          logout: () => safely(async () => {
            const cleared = await fetch("/api/auth/session", { method: "DELETE" });
            if (!cleared.ok) throw new Error("Sign-out could not finish. Please try again.");
            router.refresh();
            await signOutPairFi({
              wallets: wallets.map((wallet) => ({ address: wallet.address, embedded: wallet.walletClientType === "privy", disconnect: () => wallet.disconnect() })),
              disconnectWagmi: () => disconnect(config),
              logoutPrivy: logout,
              clearSelection: () => setSelection(null),
              clearQueries: () => queryClient.clear(),
              local: window.localStorage,
              session: window.sessionStorage,
            });
          }),
          security: () => safely(async () => {
            const wallet = selectedWallet(wallets, activeAddress);
            if (!authenticated || wallet?.walletClientType !== "privy") return;
            if (!user?.mfaMethods.length) { showMfaEnrollmentModal(); return; }
            await clear();
            await promptMfa();
            await exportWallet({ address: wallet.address });
          }),
          // Clearing selected authority is immediate, even if the provider cannot log out.
          fallback: () => { void safely(async () => {
            const cleared = await fetch("/api/auth/session", { method: "DELETE" });
            if (!cleared.ok) throw new Error("Sign-out could not finish. Please try again.");
            setSelection(null); queryClient.clear(); router.refresh(); onFallback();
          }); },
        }}>
          <TooltipProvider delayDuration={150}>{children}</TooltipProvider>
        </WalletSessionContext.Provider>
      </WagmiProvider>
    </QueryClientProvider>
  );
}

export default function SocialProviders(props: { children: ReactNode; onFallback: () => void }) {
  return (
    <PrivyProvider appId={process.env.NEXT_PUBLIC_PRIVY_APP_ID!} config={{
      loginMethods: ["google", "email"],
      appearance: { theme: "dark", accentColor: "#6ba3ba", walletChainType: "ethereum-only", walletList: ["metamask", "rabby_wallet", "detected_ethereum_wallets", "wallet_connect"] },
      embeddedWallets: { ethereum: { createOnLogin: "all-users" }, showWalletUIs: true },
      defaultChain: activeChain, supportedChains: walletChains,
      walletConnectCloudProjectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || undefined,
    }}>
      <Session {...props} />
    </PrivyProvider>
  );
}
