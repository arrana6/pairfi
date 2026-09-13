import { ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID } from "@/lib/chain/config";
import { browserHostname, isHostedVercelPreview, readWalletNetworkEnv, resolveWalletNetwork } from "@/lib/chain/wallet-network";

export type DataMode = "demo" | "live";

function configuredChainId(): number {
  return resolveWalletNetwork(readWalletNetworkEnv(), browserHostname()).chainId;
}

/**
 * PAIRFI_DATA_MODE=demo uses the PairFi indexer → Postgres (PairCreated / AssetRegistry).
 * PAIRFI_DATA_MODE=live uses Robinhood Chain DEX providers (GeckoTerminal / Uniswap) and never
 * fills gaps with indexer data.
 *
 * Unset defaults:
 *   31337 local  → demo (indexer)
 *   46630 testnet → demo (indexer) — PairFi-native markets must not depend on external DEX discovery
 *   4663  mainnet → live (DEX catalog; not enabled for this migration)
 */
export function dataMode(): DataMode {
  const raw = (process.env.PAIRFI_DATA_MODE ?? "").toLowerCase().trim();
  if (raw === "live" || raw === "demo") return raw;
  const chainId = configuredChainId();
  if (chainId === ROBINHOOD_CHAIN_ID) return "live";
  return "demo";
}

export function isLiveData(): boolean {
  return dataMode() === "live";
}

export function isDemoData(): boolean {
  return dataMode() === "demo";
}

export function isPairFiNativeDiscovery(): boolean {
  return isDemoData();
}

export function evaluatePreviewLockTrading(env: Record<string, string | undefined>): boolean {
  // Hosted Preview is always locked — wallet connect must not enable Launch/Buy/Sell.
  if (isHostedVercelPreview(env)) return true;
  const v = (env.PAIRFI_PREVIEW_LOCK_TRADING ?? "").toLowerCase().trim();
  return v === "true" || v === "1" || v === "yes";
}

export function evaluateV4TradingEnabled(env: Record<string, string | undefined>): boolean {
  // Public V4 execution stays off on hosted Preview even if the flag is mis-set.
  if (isHostedVercelPreview(env)) return false;
  const v = (env.PAIRFI_ENABLE_V4_TRADING ?? "").toLowerCase().trim();
  return v === "true" || v === "1" || v === "yes";
}

export function previewLockTrading(): boolean {
  return evaluatePreviewLockTrading(process.env);
}

/** Public V4 execution stays off until PairFi is deployed on 4663 and this flag is set. */
export function v4TradingEnabled(): boolean {
  return evaluateV4TradingEnabled(process.env);
}

export function walletChainId(): number {
  return configuredChainId();
}

export { ROBINHOOD_TESTNET_CHAIN_ID };
