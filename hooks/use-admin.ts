"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useAccount, useWalletClient } from "wagmi";
import { parseSiweMessage } from "viem/siwe";
import { api, ApiError } from "@/hooks/use-api";
import { activeChain } from "@/lib/chain/config";
import { ADMIN_CHAIN_ID } from "@/lib/admin/roles";
import {
  ADMIN_QUERY_ROOT,
  adminMutationsAllowed,
  adminPortalContentVisible,
  resolveAdminPortalGate,
  type AdminPortalGateState,
} from "@/lib/admin/portal-gate";
import {
  AdminLoginError,
  assertMatchingSiweAddress,
  buildAdminSiweMessage,
  logAdminAuthDiagnostic,
  mapAdminLoginError,
  requestAdminWalletSignature,
} from "@/lib/admin/siwe";

export type AdminMe = {
  authenticated: boolean;
  wallet?: string;
  roles?: string[];
  label?: string | null;
  onChainRoles?: Record<string, boolean>;
};

function subscribeNoop() {
  return () => undefined;
}

function useClientHydrated() {
  return useSyncExternalStore(subscribeNoop, () => true, () => false);
}

export function useAdminSession() {
  const qc = useQueryClient();
  const router = useRouter();
  const hydrated = useClientHydrated();
  const { address, chainId, isConnected, status } = useAccount();
  const { data: walletClient, isLoading: walletClientLoading } = useWalletClient();

  const me = useQuery<AdminMe>({
    queryKey: [...ADMIN_QUERY_ROOT, "me"],
    queryFn: async () => {
      try {
        return await api<AdminMe>("/api/admin/auth/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return { authenticated: false };
        throw e;
      }
    },
    staleTime: 0,
    refetchInterval: 15_000,
    retry: false,
  });

  const signIn = useMutation({
    mutationFn: async () => {
      if (!address || !isConnected) {
        throw new AdminLoginError("Connect a wallet first.", "disconnected");
      }
      if (chainId !== ADMIN_CHAIN_ID || activeChain.id !== ADMIN_CHAIN_ID) {
        throw new AdminLoginError(
          `Wrong network. Switch your wallet to ${activeChain.name} (${activeChain.id}) and try again.`,
          "wrong_chain",
        );
      }
      if (!walletClient) {
        logAdminAuthDiagnostic("no_wallet_client", {
          chainId,
          host: window.location.host,
        });
        throw new AdminLoginError("Unable to request wallet signature.", "no_wallet_client");
      }
      const signer = walletClient;
      const signingAddress = address;

      logAdminAuthDiagnostic("nonce", { chainId, host: window.location.host });
      const { nonce } = await api<{ nonce: string }>("/api/admin/auth/nonce", {
        method: "POST",
        body: "{}",
        credentials: "include",
      });

      const message = buildAdminSiweMessage({
        address: signingAddress,
        chainId: activeChain.id,
        domain: window.location.host,
        uri: window.location.origin,
        nonce,
      });
      const parsed = parseSiweMessage(message);
      if (!parsed.address) throw new AdminLoginError("Unable to construct the sign-in message.", "siwe_parse");
      assertMatchingSiweAddress(parsed.address, signingAddress);
      if (parsed.chainId !== ADMIN_CHAIN_ID || activeChain.id !== ADMIN_CHAIN_ID) {
        throw new AdminLoginError(
          `Wrong network. Switch your wallet to ${activeChain.name} (${activeChain.id}) and try again.`,
          "wrong_chain",
        );
      }

      logAdminAuthDiagnostic("signature", { chainId, host: window.location.host });
      const signature = await requestAdminWalletSignature({
        walletClient: {
          signMessage: (args) => signer.signMessage(args),
        },
        address: signingAddress,
        message,
      });

      logAdminAuthDiagnostic("verify", { host: window.location.host });
      return api<{ ok: boolean }>("/api/admin/auth/verify", {
        method: "POST",
        body: JSON.stringify({ message, signature }),
        credentials: "include",
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [...ADMIN_QUERY_ROOT] }),
  });

  const clearAdminClientState = () => {
    qc.removeQueries({ queryKey: [...ADMIN_QUERY_ROOT] });
    qc.setQueryData([...ADMIN_QUERY_ROOT, "me"], { authenticated: false } satisfies AdminMe);
  };

  const signOut = useMutation({
    mutationFn: async () => {
      try {
        await api("/api/admin/auth/me", { method: "DELETE", credentials: "include" });
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return;
        throw e;
      }
    },
    onSuccess: () => {
      clearAdminClientState();
      router.replace("/admin");
    },
  });

  const walletReadyForGate = hydrated && status !== "reconnecting" && status !== "connecting";

  const portalGate: AdminPortalGateState = resolveAdminPortalGate({
    sessionLoading: me.isPending,
    walletReady: walletReadyForGate,
    sessionAuthenticated: Boolean(me.data?.authenticated) && !me.isError,
    sessionWallet: me.data?.wallet,
    connectedWallet: address,
    connectedChainId: chainId,
    expectedChainId: ADMIN_CHAIN_ID,
  });

  const portalUnlocked = adminPortalContentVisible(portalGate);
  const mutationsAllowed = adminMutationsAllowed(portalGate);
  const sessionMismatch = portalGate === "SESSION_WALLET_MISMATCH";
  const loginError = signIn.isError ? mapAdminLoginError(signIn.error) : me.isError ? mapAdminLoginError(me.error) : null;

  return {
    me: me.data,
    loading: portalGate === "LOADING",
    portalGate,
    portalUnlocked,
    mutationsAllowed,
    signIn,
    signOut,
    sessionMismatch,
    refresh: () => qc.invalidateQueries({ queryKey: [...ADMIN_QUERY_ROOT] }),
    loginError,
    walletReady: Boolean(isConnected && walletClient),
    walletClientLoading,
    connectedAddress: address,
    connectedChainId: chainId,
  };
}

export function useAdminQuery<T>(key: string, path: string, refetchInterval = 15_000) {
  const { portalUnlocked } = useAdminSession();
  return useQuery<T>({
    queryKey: [...ADMIN_QUERY_ROOT, key, path],
    queryFn: () => api<T>(path),
    refetchInterval: portalUnlocked ? refetchInterval : false,
    enabled: portalUnlocked,
  });
}

export function useAdminMutation<TInput, TOut = unknown>(path: string, method: "POST" | "PATCH" = "POST", invalidate: string[] = []) {
  const qc = useQueryClient();
  const { mutationsAllowed } = useAdminSession();
  const allowedRef = useRef(mutationsAllowed);
  useEffect(() => {
    allowedRef.current = mutationsAllowed;
  }, [mutationsAllowed]);

  return useMutation<TOut, Error, TInput>({
    mutationFn: (input) => {
      if (!allowedRef.current) {
        throw new AdminLoginError(
          "Admin session is locked. Reconnect the session wallet to continue.",
          "session_locked",
        );
      }
      return api<TOut>(path, { method, body: JSON.stringify(input) });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...ADMIN_QUERY_ROOT] });
      for (const k of invalidate) qc.invalidateQueries({ queryKey: [k] });
    },
  });
}

export async function logAdminAction(input: { action: string; target?: string; oldValue?: string; newValue?: string; txHash?: string }) {
  try {
    await api("/api/admin/audit", { method: "POST", body: JSON.stringify(input) });
  } catch {}
}
