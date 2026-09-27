import { defineChain, type Chain } from "viem";
import { activeChain, ROBINHOOD_MAINNET_EXPLORER, ROBINHOOD_TESTNET_EXPLORER } from "@/lib/chain/config";
export const robinhoodTestnet = defineChain({
  id: 46630, name: "Robinhood Chain Testnet", testnet: true,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.testnet.chain.robinhood.com"] } },
  blockExplorers: { default: { name: "Explorer", url: ROBINHOOD_TESTNET_EXPLORER } },
});
export const robinhoodMainnet = defineChain({
  id: 4663, name: "Robinhood Chain Mainnet",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.mainnet.chain.robinhood.com"] } },
  blockExplorers: { default: { name: "Explorer", url: ROBINHOOD_MAINNET_EXPLORER } },
});
// Wallet network support does not enable PairFi contracts on that network.
export const walletChains: [Chain, ...Chain[]] = [activeChain, ...[robinhoodTestnet, robinhoodMainnet].filter((chain) => chain.id !== activeChain.id)];

/** Admin stays on the configured transaction chain. Public connectors may also see mainnet. */
export function connectorChains(admin: boolean): [Chain, ...Chain[]] {
  return admin ? [activeChain] : walletChains;
}
