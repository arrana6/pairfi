/**
 * Wallet / wagmi network selection.
 *
 * Hosted Vercel Preview and Production must never ask a browser wallet to use
 * Local Anvil (31337) or a localhost RPC. Those environments always use the
 * existing Robinhood Chain Testnet (46630) deployment.
 *
 * Local Anvil remains available only for explicit local development
 * (no Vercel preview/production env, and NEXT_PUBLIC_CHAIN_ID=31337).
 */
import {
  LOCAL_CHAIN_ID,
  ROBINHOOD_CHAIN_ID,
  ROBINHOOD_TESTNET_CHAIN_ID,
} from "./ids";

export { LOCAL_CHAIN_ID, ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID };

/** Official Robinhood Chain Testnet RPC from the existing project configuration. */
export const ROBINHOOD_TESTNET_RPC_URL = "https://rpc.testnet.chain.robinhood.com";
export const ROBINHOOD_TESTNET_EXPLORER_URL = "https://explorer.testnet.chain.robinhood.com";
export const ROBINHOOD_TESTNET_CHAIN_NAME = "Robinhood Chain Testnet";
export const LOCAL_ANVIL_RPC_URL = "http://127.0.0.1:8545";
export const LOCAL_ANVIL_CHAIN_NAME = "Local Anvil";
export const HOSTED_WALLET_FLAG = "NEXT_PUBLIC_PAIRFI_HOSTED_WALLET";

export type WalletNetworkEnv = Record<string, string | undefined>;

export type ResolvedWalletNetwork = {
  chainId: number;
  name: string;
  rpcUrl: string;
  explorerUrl: string;
  nativeSymbol: string;
  testnet: boolean;
  local: boolean;
};

const KNOWN: Record<number, { name: string; testnet: boolean }> = {
  [ROBINHOOD_CHAIN_ID]: { name: "Robinhood Chain", testnet: false },
  [ROBINHOOD_TESTNET_CHAIN_ID]: { name: ROBINHOOD_TESTNET_CHAIN_NAME, testnet: true },
  [LOCAL_CHAIN_ID]: { name: LOCAL_ANVIL_CHAIN_NAME, testnet: true },
};

export function isHostedVercelPreview(env: WalletNetworkEnv): boolean {
  return (env.VERCEL_ENV ?? "").trim().toLowerCase() === "preview";
}

export function isHostedVercelProduction(env: WalletNetworkEnv): boolean {
  return (env.VERCEL_ENV ?? "").trim().toLowerCase() === "production";
}

/**
 * True for Vercel Preview or Production builds/runtime.
 * `vercel dev` sets VERCEL=1 with VERCEL_ENV=development and stays local.
 */
export function isHostedVercelDeployment(env: WalletNetworkEnv): boolean {
  if ((env[HOSTED_WALLET_FLAG] ?? "").trim() === "1") return true;
  if (isHostedVercelPreview(env) || isHostedVercelProduction(env)) return true;
  const vercel = (env.VERCEL ?? "").trim();
  const vercelEnv = (env.VERCEL_ENV ?? "").trim().toLowerCase();
  return (vercel === "1" || vercel.toLowerCase() === "true") && vercelEnv !== "development";
}

/** Hosted Vercel app hostnames. Local next dev (localhost / 127.0.0.1) stays off this list. */
export function isHostedBrowserOrigin(hostname: string | undefined): boolean {
  if (!hostname) return false;
  const host = hostname.trim().toLowerCase();
  return host.endsWith(".vercel.app") || host.endsWith(".vercel.sh");
}

/**
 * Static process.env member access so Next can inline NEXT_PUBLIC_* into the client.
 * Passing `process.env` as an object does not inline those keys.
 */
export function readWalletNetworkEnv(): WalletNetworkEnv {
  return {
    NEXT_PUBLIC_CHAIN_ID: process.env.NEXT_PUBLIC_CHAIN_ID,
    NEXT_PUBLIC_RPC_URL: process.env.NEXT_PUBLIC_RPC_URL,
    NEXT_PUBLIC_EXPLORER_URL: process.env.NEXT_PUBLIC_EXPLORER_URL,
    NEXT_PUBLIC_CHAIN_NAME: process.env.NEXT_PUBLIC_CHAIN_NAME,
    NEXT_PUBLIC_NATIVE_SYMBOL: process.env.NEXT_PUBLIC_NATIVE_SYMBOL,
    NEXT_PUBLIC_PAIRFI_HOSTED_WALLET: process.env.NEXT_PUBLIC_PAIRFI_HOSTED_WALLET,
    VERCEL: process.env.VERCEL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
}

export function browserHostname(): string | undefined {
  return typeof window === "undefined" ? undefined : window.location.hostname;
}

export function isLocalhostRpc(url: string | undefined): boolean {
  if (!url) return false;
  const value = url.trim().toLowerCase();
  if (!value) return false;
  return (
    value.includes("localhost") ||
    value.includes("127.0.0.1") ||
    value.includes("0.0.0.0") ||
    value.includes("[::1]") ||
    value.includes("://anvil") ||
    value.includes("anvil:")
  );
}

function parseChainId(raw: string | undefined): number | null {
  if (raw == null || raw.trim() === "") return null;
  const id = Number(raw);
  if (!Number.isFinite(id) || id <= 0) return null;
  return id;
}

function robinhoodTestnetNetwork(env: WalletNetworkEnv): ResolvedWalletNetwork {
  const requestedRpc = env.NEXT_PUBLIC_RPC_URL?.trim() ?? "";
  const rpcUrl = requestedRpc && !isLocalhostRpc(requestedRpc) ? requestedRpc : ROBINHOOD_TESTNET_RPC_URL;
  const requestedExplorer = env.NEXT_PUBLIC_EXPLORER_URL?.trim() ?? "";
  const explorerUrl =
    requestedExplorer && !isLocalhostRpc(requestedExplorer) ? requestedExplorer : ROBINHOOD_TESTNET_EXPLORER_URL;
  return {
    chainId: ROBINHOOD_TESTNET_CHAIN_ID,
    name: env.NEXT_PUBLIC_CHAIN_NAME?.trim() || ROBINHOOD_TESTNET_CHAIN_NAME,
    rpcUrl,
    explorerUrl,
    nativeSymbol: env.NEXT_PUBLIC_NATIVE_SYMBOL?.trim() || "ETH",
    testnet: true,
    local: false,
  };
}

function localAnvilNetwork(env: WalletNetworkEnv): ResolvedWalletNetwork {
  const rpcUrl = env.NEXT_PUBLIC_RPC_URL?.trim() || LOCAL_ANVIL_RPC_URL;
  return {
    chainId: LOCAL_CHAIN_ID,
    name: env.NEXT_PUBLIC_CHAIN_NAME?.trim() || LOCAL_ANVIL_CHAIN_NAME,
    rpcUrl,
    explorerUrl: env.NEXT_PUBLIC_EXPLORER_URL?.trim() || "",
    nativeSymbol: env.NEXT_PUBLIC_NATIVE_SYMBOL?.trim() || "ETH",
    testnet: true,
    local: true,
  };
}

/**
 * Resolve the wallet/wagmi chain from environment.
 *
 * Hosted Vercel Preview/Production always returns Robinhood testnet 46630 and
 * never returns 31337 or a localhost RPC, even if those values were set by
 * mistake in the Vercel project env.
 */
export function resolveWalletNetwork(env: WalletNetworkEnv, hostname?: string): ResolvedWalletNetwork {
  if (isHostedVercelDeployment(env) || isHostedBrowserOrigin(hostname ?? env.PAIRFI_BROWSER_HOSTNAME)) {
    return robinhoodTestnetNetwork(env);
  }

  const requested = parseChainId(env.NEXT_PUBLIC_CHAIN_ID);
  if (requested === ROBINHOOD_TESTNET_CHAIN_ID) {
    return robinhoodTestnetNetwork(env);
  }
  if (requested === ROBINHOOD_CHAIN_ID) {
    return {
      chainId: ROBINHOOD_CHAIN_ID,
      name: env.NEXT_PUBLIC_CHAIN_NAME?.trim() || KNOWN[ROBINHOOD_CHAIN_ID].name,
      rpcUrl: env.NEXT_PUBLIC_RPC_URL?.trim() || "",
      explorerUrl: env.NEXT_PUBLIC_EXPLORER_URL?.trim() || "",
      nativeSymbol: env.NEXT_PUBLIC_NATIVE_SYMBOL?.trim() || "ETH",
      testnet: false,
      local: false,
    };
  }

  // Local development: Anvil when explicitly requested, or when no chain is set
  // outside a hosted Vercel deployment (next dev / docker compose).
  if (requested == null || requested === LOCAL_CHAIN_ID) {
    return localAnvilNetwork(env);
  }

  const known = KNOWN[requested];
  return {
    chainId: requested,
    name: env.NEXT_PUBLIC_CHAIN_NAME?.trim() || known?.name || `Chain ${requested}`,
    rpcUrl: env.NEXT_PUBLIC_RPC_URL?.trim() || "",
    explorerUrl: env.NEXT_PUBLIC_EXPLORER_URL?.trim() || "",
    nativeSymbol: env.NEXT_PUBLIC_NATIVE_SYMBOL?.trim() || "ETH",
    testnet: known?.testnet ?? true,
    local: requested === LOCAL_CHAIN_ID,
  };
}

/** NEXT_PUBLIC_* values that Next must inline for the client wallet config. */
export function hostedWalletPublicEnv(env: WalletNetworkEnv = process.env): Record<string, string> {
  if (!isHostedVercelDeployment(env)) return {};
  const network = resolveWalletNetwork(env);
  return {
    NEXT_PUBLIC_CHAIN_ID: String(network.chainId),
    NEXT_PUBLIC_CHAIN_NAME: network.name,
    NEXT_PUBLIC_RPC_URL: network.rpcUrl,
    NEXT_PUBLIC_EXPLORER_URL: network.explorerUrl,
    NEXT_PUBLIC_NATIVE_SYMBOL: network.nativeSymbol,
    NEXT_PUBLIC_PAIRFI_HOSTED_WALLET: "1",
  };
}

/**
 * Force hosted wallet NEXT_PUBLIC_* onto `env` before Next inlines them.
 * Used from next.config.ts so a mistaken Preview 31337 cannot reach the client.
 */
export function applyHostedWalletNetwork<T extends WalletNetworkEnv>(env: T): T {
  const hosted = hostedWalletPublicEnv(env);
  for (const [key, value] of Object.entries(hosted)) {
    (env as WalletNetworkEnv)[key as keyof WalletNetworkEnv] = value;
  }
  return env;
}
