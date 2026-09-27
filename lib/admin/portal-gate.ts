import { checksumAdminWallet, normalizeAdminWallet } from "@/lib/admin/siwe";

/** TanStack Query root for admin-only data. Sign-out clears this prefix, not public app cache. */
export const ADMIN_QUERY_ROOT = ["admin"] as const;

export const ADMIN_PORTAL_GATE_STATES = [
  "LOADING",
  "UNAUTHENTICATED",
  "SESSION_LOCKED_WALLET_DISCONNECTED",
  "SESSION_WALLET_MISMATCH",
  "WRONG_CHAIN",
  "AUTHENTICATED_AND_MATCHED",
] as const;

export type AdminPortalGateState = (typeof ADMIN_PORTAL_GATE_STATES)[number];

export type AdminPortalGateInput = {
  /** True until `/api/admin/auth/me` has resolved (do not render dashboard). */
  sessionLoading: boolean;
  /**
   * True once the client wallet connector has settled to connected or disconnected.
   * False during SSR/hydration and wagmi connecting/reconnecting.
   */
  walletReady: boolean;
  sessionAuthenticated: boolean;
  sessionWallet?: string | null;
  connectedWallet?: string | null;
  connectedChainId?: number;
  expectedChainId: number;
};

export function adminWalletsMatch(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return normalizeAdminWallet(a) === normalizeAdminWallet(b);
}

export function formatAdminWalletPreview(address: string): string {
  const checksummed = checksumAdminWallet(address);
  return `${checksummed.slice(0, 6)}…${checksummed.slice(-4)}`;
}

export function resolveAdminPortalGate(input: AdminPortalGateInput): AdminPortalGateState {
  if (input.sessionLoading) return "LOADING";
  if (input.walletReady && input.connectedWallet && input.connectedChainId !== input.expectedChainId) return "WRONG_CHAIN";
  if (!input.sessionAuthenticated || !input.sessionWallet) return "UNAUTHENTICATED";
  if (!input.walletReady) return "LOADING";
  if (!input.connectedWallet) return "SESSION_LOCKED_WALLET_DISCONNECTED";
  if (!adminWalletsMatch(input.sessionWallet, input.connectedWallet)) return "SESSION_WALLET_MISMATCH";
  return "AUTHENTICATED_AND_MATCHED";
}

export function adminPortalContentVisible(state: AdminPortalGateState): boolean {
  return state === "AUTHENTICATED_AND_MATCHED";
}

export function adminMutationsAllowed(state: AdminPortalGateState): boolean {
  return state === "AUTHENTICATED_AND_MATCHED";
}

export function adminIdentityVisible(state: AdminPortalGateState): boolean {
  return state === "AUTHENTICATED_AND_MATCHED";
}

export function adminSidebarVisible(state: AdminPortalGateState): boolean {
  return state === "AUTHENTICATED_AND_MATCHED";
}

export function adminReconnectUnlocksWithoutSiwe(input: {
  previous: AdminPortalGateState;
  next: AdminPortalGateState;
}): boolean {
  return (
    input.previous === "SESSION_LOCKED_WALLET_DISCONNECTED" &&
    input.next === "AUTHENTICATED_AND_MATCHED"
  );
}
