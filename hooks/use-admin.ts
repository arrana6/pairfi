"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount, useWalletClient } from "wagmi";
import { parseSiweMessage } from "viem/siwe";
import { api, ApiError } from "@/hooks/use-api";
import { activeChain } from "@/lib/chain/config";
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

export function useAdminSession() {
  const qc = useQueryClient();
  const { address, chainId, isConnected } = useAccount();
  const { data: walletClient, isLoading: walletClientLoading } = useWalletClient();

  const me = useQuery<AdminMe>({
    queryKey: ["admin", "me"],
    queryFn: async () => {
      try {
        return await api<AdminMe>("/api/admin/auth/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return { authenticated: false };
        throw e;
      }
    },
    staleTime: 30_000,
  });

  const signIn = useMutation({
    mutationFn: async () => {
      if (!address || !isConnected) {
        throw new AdminLoginError("Connect a wallet first.", "disconnected");
      }
      if (chainId !== activeChain.id) {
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
        credentials: "same-origin",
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
      if (parsed.chainId !== activeChain.id) {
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
        credentials: "same-origin",
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin"] }),
  });

  const signOut = useMutation({
    mutationFn: () => api("/api/admin/auth/me", { method: "DELETE", credentials: "same-origin" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin"] }),
  });

  const sessionMismatch = me.data?.authenticated && address && me.data.wallet?.toLowerCase() !== address.toLowerCase();
  const loginError = signIn.isError ? mapAdminLoginError(signIn.error) : null;

  return {
    me: me.data,
    loading: me.isLoading,
    signIn,
    signOut,
    sessionMismatch: Boolean(sessionMismatch),
    refresh: () => qc.invalidateQueries({ queryKey: ["admin"] }),
    loginError,
    walletReady: Boolean(isConnected && walletClient),
    walletClientLoading,
    connectedAddress: address,
    connectedChainId: chainId,
  };
}

export function useAdminQuery<T>(key: string, path: string, refetchInterval = 15_000) {
  return useQuery<T>({ queryKey: ["admin", key, path], queryFn: () => api<T>(path), refetchInterval });
}

export function useAdminMutation<TInput, TOut = unknown>(path: string, method: "POST" | "PATCH" = "POST", invalidate: string[] = []) {
  const qc = useQueryClient();
  return useMutation<TOut, Error, TInput>({
    mutationFn: (input) => api<TOut>(path, { method, body: JSON.stringify(input) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin"] });
      for (const k of invalidate) qc.invalidateQueries({ queryKey: [k] });
    },
  });
}

export async function logAdminAction(input: { action: string; target?: string; oldValue?: string; newValue?: string; txHash?: string }) {
  try {
    await api("/api/admin/audit", { method: "POST", body: JSON.stringify(input) });
  } catch {}
}
