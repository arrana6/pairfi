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
import { createSessionSync } from "@/lib/auth/session-sync";

function ownedEmbeddedAddress(user: User | null) {
  return embeddedAddressFromAccounts(user?.linkedAccounts ?? []);
}

function Session({ children, onFallback }: { children: ReactNode; onFallback: () => void }) {
  const { ready, authenticated, user, logout, getAccessToken } = usePrivy();
  const { wallets } = useWallets();
  const userId = user?.id;
  const { isOpen } = useModalStatus();
  const { exportWallet } = useExportWallet();
  const { promptMfa, clear } = useMfa();
  const { showMfaEnrollmentModal } = useMfaEnrollment();
  // undefined restores only the authenticated user's own embedded wallet.
  // null explicitly clears selection; a missing external wallet never selects another.
  const [selection, setSelection] = useState<{ userId: string | null; address: string | null | undefined }>({ userId: user?.id ?? null, address: undefined });
  const [verified, setVerified] = useState<{ userId: string; ownerId: string } | null>(null);
  const [syncSession] = useState(createSessionSync);
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const sessionMode = useSyncExternalStore(subscribePairFiWalletSession, () => pairFiWalletSessionMode(window.localStorage), () => "pending" as const);
  const signedOut = sessionMode !== "active";
  const serverAuthenticated = Boolean(ready && authenticated && !signedOut && userId && verified?.userId === userId);
  const identity = `${userId ?? ""}:${authenticated && !signedOut}`;
  const [previousIdentity, setPreviousIdentity] = useState(identity);
  if (previousIdentity !== identity) {
    setPreviousIdentity(identity);
    setVerified(null);
  }
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    let syncing = false;
    const sync = async () => {
      if (syncing) return;
      syncing = true;
      try {
        const token = authenticated && !signedOut ? await getAccessToken() : null;
        if (cancelled) return;
        const ownerId = await syncSession(token);
        if (!cancelled) {
          setVerified(ownerId && userId ? { userId, ownerId } : null);
          router.refresh();
        }
      } catch {
        if (!cancelled) { setVerified(null); router.refresh(); }
      } finally { syncing = false; }
    };
    void sync();
    const timer = setInterval(() => void sync(), 4 * 60_000);
    const onFocus = () => { void sync(); };
    window.addEventListener("focus", onFocus);
    return () => { cancelled = true; clearInterval(timer); window.removeEventListener("focus", onFocus); };
  }, [ready, authenticated, signedOut, userId, getAccessToken, router, syncSession, sessionAttempt]);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [signOutIncomplete, setSignOutIncomplete] = useState(false);
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, refetchOnWindowFocus: false, retry: 1 } } }));
  useEffect(() => {
    queryClient.clear();
  }, [user?.id, authenticated, signedOut, verified?.ownerId, queryClient]);
  const [config] = useState(() => createConfig({
    chains: walletChains,
    transports: Object.fromEntries(walletChains.map((chain) => [chain.id, http(chain.rpcUrls.default.http[0])])),
    storage: createStorage({ key: "pairfi.public-wallet", storage: typeof window === "undefined" ? undefined : window.localStorage }),
  }));
  const selectedAddress = selection.userId === (user?.id ?? null) ? selection.address : undefined;
  const candidate = selectedAddress === undefined ? (authenticated ? ownedEmbeddedAddress(user) : null) : selectedAddress;
  const activeAddress = signedOut ? null : selectedWallet(wallets, candidate)?.address ?? null;
  const pickWallet = useCallback(({ wallets: connected }: { wallets: ConnectedWallet[] }) => {
    if (signedOut) return undefined;
    return selectedWallet(connected, activeAddress);
  }, [activeAddress, signedOut]);
  const resume = () => { resumePairFiWalletSession(window.localStorage); };
  const fail = () => { setBusy(false); setError("Sign-in was cancelled or couldn’t finish. Please try again, or connect an existing wallet."); };
  const { login } = useLogin({
    onComplete: ({ user: signedInUser }) => { resume(); setSelection({ userId: signedInUser.id, address: undefined }); setSessionAttempt((attempt) => attempt + 1); setError(null); },
    onError: fail,
  });
  const { connectWallet } = useConnectWallet({
    onSuccess: ({ wallet }) => { resume(); setSelection({ userId: user?.id ?? null, address: wallet.address }); setError(null); },
    onError: fail,
  });
  async function safely(action: () => Promise<void>, failureMessage?: string) {
    setError(null); setBusy(true);
    try { await action(); } catch (err) { setError(failureMessage ?? walletError(err)); } finally { setBusy(false); }
  }
  async function endSession() {
    setVerified(null);
    // Local authority is removed before either the network or SDK can fail.
    const results = await Promise.allSettled([
      signOutPairFi({
        wallets: wallets.map((wallet) => ({ address: wallet.address, embedded: wallet.walletClientType === "privy", disconnect: () => wallet.disconnect() })),
        disconnectWagmi: () => disconnect(config),
        logoutPrivy: logout,
        clearSelection: () => setSelection({ userId: user?.id ?? null, address: null }),
        clearQueries: () => queryClient.clear(),
        local: window.localStorage,
        session: window.sessionStorage,
      }),
      syncSession(null),
    ]);
    router.refresh();
    const incomplete = results.some((result) => result.status === "rejected");
    setSignOutIncomplete(incomplete);
    if (incomplete) {
      throw new Error("Sign-out could not fully finish. Please try again.");
    }
  }
  return (
    <QueryClientProvider client={queryClient}>
      <WagmiProvider config={config} setActiveWalletForWagmi={pickWallet}>
        <WalletSessionContext.Provider value={{
          // Authentication can begin before a wallet has finished initializing.
          ready, authenticated: serverAuthenticated,
          ownerId: serverAuthenticated ? verified?.ownerId ?? null : null,
          busy: busy || isOpen, error, signOutIncomplete,
          wallets: rememberedWallets(wallets.map((wallet) => ({ address: wallet.address, embedded: wallet.walletClientType === "privy" })), signedOut),
          selectedAddress: activeAddress,
          login: (method) => { setError(null); login({ loginMethods: [method] }); },
          connect: () => { setError(null); connectWallet({ walletChainType: "ethereum-only" }); },
          select: async (address) => { if (signedOut) return; if (selectedWallet(wallets, address)) { setSelection({ userId: user?.id ?? null, address }); setError(null); } },
          logout: () => safely(endSession, "Signed out locally. The server or wallet provider could not finish signing out. Please retry sign-out."),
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
            await endSession();
            onFallback();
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
