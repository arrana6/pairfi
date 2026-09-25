"use client";
import { createContext, useContext } from "react";
export type WalletSession = {
  ready: boolean;
  authenticated: boolean;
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
