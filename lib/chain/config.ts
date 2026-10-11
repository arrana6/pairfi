import { defineChain, type Chain } from "viem";

/**
 * Network configuration is fully environment-driven. Nothing here is hardcoded for production;
 * NEXT_PUBLIC_CHAIN_ID / NEXT_PUBLIC_RPC_URL / NEXT_PUBLIC_EXPLORER_URL select the target.
 */

export const ROBINHOOD_CHAIN_ID = 4663;
export const ROBINHOOD_TESTNET_CHAIN_ID = 46630;
export const LOCAL_CHAIN_ID = 31337;

/** Blank dashboard values are unset. Number("") is 0 and makes wagmi's public client undefined. */
function present(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

const envChainId = Number(present(process.env.NEXT_PUBLIC_CHAIN_ID) ?? LOCAL_CHAIN_ID);
const envRpc =
  present(process.env.NEXT_PUBLIC_RPC_URL) ??
  (envChainId === ROBINHOOD_TESTNET_CHAIN_ID
    ? "https://rpc.testnet.chain.robinhood.com"
    : "http://127.0.0.1:8545");
const envExplorer =
  present(process.env.NEXT_PUBLIC_EXPLORER_URL) ??
  (envChainId === ROBINHOOD_TESTNET_CHAIN_ID ? "https://explorer.testnet.chain.robinhood.com" : "");
const envName = present(process.env.NEXT_PUBLIC_CHAIN_NAME);

const KNOWN: Record<number, { name: string; testnet: boolean }> = {
  [ROBINHOOD_CHAIN_ID]: { name: "Robinhood Chain", testnet: false },
  [ROBINHOOD_TESTNET_CHAIN_ID]: { name: "Robinhood Chain Testnet", testnet: true },
  [LOCAL_CHAIN_ID]: { name: "Local Anvil", testnet: true },
};

export const activeChain: Chain = defineChain({
  id: envChainId,
  name: envName ?? KNOWN[envChainId]?.name ?? `Chain ${envChainId}`,
  nativeCurrency: { name: "Ether", symbol: present(process.env.NEXT_PUBLIC_NATIVE_SYMBOL) ?? "ETH", decimals: 18 },
  rpcUrls: { default: { http: [envRpc] } },
  blockExplorers: envExplorer
    ? { default: { name: "Explorer", url: envExplorer } }
    : undefined,
  testnet: KNOWN[envChainId]?.testnet ?? true,
});

export const isLocalChain = envChainId === LOCAL_CHAIN_ID;
export const isTestnet = activeChain.testnet === true;

export const ROBINHOOD_MAINNET_EXPLORER = "https://robinhoodchain.blockscout.com";
export const ROBINHOOD_TESTNET_EXPLORER = "https://explorer.testnet.chain.robinhood.com";

export function explorerOriginForChain(chainId: number): string | null {
  if (chainId === ROBINHOOD_CHAIN_ID) return ROBINHOOD_MAINNET_EXPLORER;
  if (chainId === ROBINHOOD_TESTNET_CHAIN_ID) return ROBINHOOD_TESTNET_EXPLORER;
  return activeChain.blockExplorers?.default.url ?? null;
}

export function explorerUrl(kind: "tx" | "address" | "token" | "bytes32", value: string, chainId?: number): string | null {
  if (kind === "bytes32") return null;
  const base = chainId != null ? explorerOriginForChain(chainId) : activeChain.blockExplorers?.default.url;
  if (!base) return null;
  const path = kind === "tx" ? "tx" : kind === "token" ? "token" : "address";
  return `${base.replace(/\/$/, "")}/${path}/${value}`;
}
