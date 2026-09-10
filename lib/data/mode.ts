import { LOCAL_CHAIN_ID } from "@/lib/chain/config";

export type DataMode = "demo" | "live";

/**
 * PAIRFI_DATA_MODE=demo uses the local indexer/Postgres (Anvil launched pairs).
 * PAIRFI_DATA_MODE=live uses Robinhood Chain providers and never fills gaps with demo data.
 * Unset: local chain → demo; any other chain id → live.
 */
export function dataMode(): DataMode {
  const raw = (process.env.PAIRFI_DATA_MODE ?? "").toLowerCase().trim();
  if (raw === "live" || raw === "demo") return raw;
  const chainId = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? LOCAL_CHAIN_ID);
  return chainId === LOCAL_CHAIN_ID ? "demo" : "live";
}

export function isLiveData(): boolean {
  return dataMode() === "live";
}

export function isDemoData(): boolean {
  return dataMode() === "demo";
}

export function previewLockTrading(): boolean {
  const v = (process.env.PAIRFI_PREVIEW_LOCK_TRADING ?? "").toLowerCase().trim();
  return v === "true" || v === "1" || v === "yes";
}
