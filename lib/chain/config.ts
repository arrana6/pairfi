import { defineChain, type Chain } from "viem";
import { LOCAL_CHAIN_ID, ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID } from "./ids";
import { browserHostname, readWalletNetworkEnv, resolveWalletNetwork } from "./wallet-network";

export { LOCAL_CHAIN_ID, ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID };
export {
  applyHostedWalletNetwork,
  hostedWalletPublicEnv,
  isHostedVercelDeployment,
  isHostedVercelPreview,
  isLocalhostRpc,
  resolveWalletNetwork,
  ROBINHOOD_TESTNET_EXPLORER_URL,
  ROBINHOOD_TESTNET_RPC_URL,
} from "./wallet-network";

/**
 * Wallet chain for wagmi / RainbowKit / /api/config.
 *
 * Hosted Vercel Preview never resolves to Local Anvil. Local development still
 * uses Anvil when NEXT_PUBLIC_CHAIN_ID=31337 (or unset outside Vercel).
 */
const resolved = resolveWalletNetwork(readWalletNetworkEnv(), browserHostname());

export const activeChain: Chain = defineChain({
  id: resolved.chainId,
  name: resolved.name,
  nativeCurrency: { name: "Ether", symbol: resolved.nativeSymbol, decimals: 18 },
  rpcUrls: { default: { http: [resolved.rpcUrl] } },
  blockExplorers: resolved.explorerUrl
    ? { default: { name: "Explorer", url: resolved.explorerUrl } }
    : undefined,
  testnet: resolved.testnet,
});

export const isLocalChain = resolved.local;
export const isTestnet = activeChain.testnet === true;

export function explorerUrl(kind: "tx" | "address" | "token" | "bytes32", value: string): string | null {
  if (kind === "bytes32") return null;
  const base = activeChain.blockExplorers?.default.url;
  if (!base) return null;
  const path = kind === "tx" ? "tx" : kind === "token" ? "token" : "address";
  return `${base.replace(/\/$/, "")}/${path}/${value}`;
}
