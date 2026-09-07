"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount, useSignMessage } from "wagmi";
import { createSiweMessage } from "viem/siwe";
import { api, ApiError } from "@/hooks/use-api";
import { activeChain } from "@/lib/chain/config";

export type AdminMe = {
  authenticated: boolean;
  wallet?: string;
  roles?: string[];
  label?: string | null;
  onChainRoles?: Record<string, boolean>;
};

export function useAdminSession() {
  const qc = useQueryClient();
  const { address } = useAccount();
  const { signMessageAsync } = useSignMessage();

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
      if (!address) throw new Error("Connect a wallet first");
      const { nonce } = await api<{ nonce: string }>("/api/admin/auth/nonce", { method: "POST" });
      const message = createSiweMessage({
        address,
        chainId: activeChain.id,
        domain: window.location.host,
        nonce,
        uri: window.location.origin,
        version: "1",
        statement: "Sign in to the PairFi admin control center. This signature does not send a transaction.",
      });
      const signature = await signMessageAsync({ message });
      return api<{ ok: boolean }>("/api/admin/auth/verify", { method: "POST", body: JSON.stringify({ message, signature }) });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin"] }),
  });

  const signOut = useMutation({
    mutationFn: () => api("/api/admin/auth/me", { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin"] }),
  });

  const sessionMismatch = me.data?.authenticated && address && me.data.wallet?.toLowerCase() !== address.toLowerCase();

  return { me: me.data, loading: me.isLoading, signIn, signOut, sessionMismatch: Boolean(sessionMismatch), refresh: () => qc.invalidateQueries({ queryKey: ["admin"] }) };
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
