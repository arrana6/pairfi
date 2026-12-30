"use client";
import { createContext, useContext } from "react";
export type WalletSession = {
  ready: boolean;
  authenticated: boolean;
  /** Verified owner of the current server cookie; absent until the bridge accepts it. */
  ownerId?: string | null;
  signOutIncomplete?: boolean;
  busy: boolean;
  error: string | null;
  wallets: { address: string; embedded: boolean }[];
  selectedAddress: string | null;
  login: (method: "google" | "apple" | "email") => void;
  connect: () => void;
  select: (address: string) => Promise<void>;
  logout: () => Promise<void>;
  security: () => Promise<void>;
  fallback: () => void;
};
export const WalletSessionContext = createContext<WalletSession | null>(null);
export const useWalletSession = () => useContext(WalletSessionContext);
