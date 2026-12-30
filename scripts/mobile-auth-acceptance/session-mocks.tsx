/* eslint-disable @typescript-eslint/no-explicit-any -- SDK and API boundary fixtures intentionally include partial and invalid responses. */
import React, { useEffect, useSyncExternalStore } from "react";
export const A = "0x" + "1".repeat(40);
export const B = "0x" + "2".repeat(40);
export const owner = (id: string) => "usr_" + id.repeat(64);
const listeners = new Set<() => void>();
let state = { id: "a", authenticated: true, ready: true, walletReady: true, rejectLogout: false, rejectDisconnect: false };
export const audit = { refreshes: 0, disconnects: 0, logouts: 0, active: null as string | null };
export function patch(next: Partial<typeof state>) {
    state = { ...state, ...next };
    listeners.forEach((listener) => listener());
}
export function useFixture() {
    return useSyncExternalStore((listener) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
    }, () => state);
}
const wallet = (address: string) => ({
    address, walletClientType: "privy", chainType: "ethereum",
    disconnect: () => { audit.disconnects++; },
});
const user = () => ({
    id: "did:privy:" + state.id, mfaMethods: [],
    linkedAccounts: state.walletReady ? [{ ...wallet(state.id === "a" ? A : B), type: "wallet" }] : [],
});
const getAccessToken = async () => state.authenticated ? state.id : null;
const logout = async () => {
    audit.logouts++;
    if (state.rejectLogout)
        throw new Error("Fixture logout failure");
    patch({ authenticated: false });
};
export function usePrivy() {
    useFixture();
    return { ...state, user: state.authenticated ? user() : null, getAccessToken, logout };
}
export function useWallets() {
    useFixture();
    return { wallets: state.walletReady ? [wallet(state.id === "a" ? A : B)] : [], ready: state.walletReady };
}
export function useLogin(callbacks: {
    onComplete: (value: {
        user: ReturnType<typeof user>;
    }) => void;
}) {
    return { login: () => { patch({ authenticated: true }); callbacks.onComplete({ user: user() }); } };
}
export function useConnectWallet() { return { connectWallet: () => patch({ walletReady: true }) }; }
export function useModalStatus() { return { isOpen: false }; }
export function useExportWallet() { return { exportWallet: async () => { } }; }
export function useMfa() { return { promptMfa: async () => { }, clear: async () => { } }; }
export function useMfaEnrollment() { return { showMfaEnrollmentModal: () => { } }; }
export function PrivyProvider({ children }: {
    children: React.ReactNode;
}) { return children; }
export function WagmiProvider({ children, setActiveWalletForWagmi }: any) {
    const { wallets } = useWallets();
    const address = setActiveWalletForWagmi({ wallets })?.address ?? null;
    useEffect(() => { audit.active = address; }, [address]);
    return children;
}
export const createConfig = () => ({});
export const createStorage = () => ({});
export const http = () => ({});
export async function disconnect() {
    audit.disconnects++;
    if (state.rejectDisconnect)
        throw new Error("Fixture disconnect failure");
}
const router = { refresh: () => { audit.refreshes++; } };
export const useRouter = () => router;
export const activeChain = { id: 46630, name: "Local fixture", rpcUrls: { default: { http: ["http://127.0.0.1:43991/rpc"] } } };
export const walletChains = [activeChain];
Object.assign(window, { __sessionFixture: { patch, audit, getState: () => state } });
