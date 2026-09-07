import { http, createConfig, type Config } from "wagmi";
import { injected } from "wagmi/connectors";
import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import {
  injectedWallet,
  metaMaskWallet,
  rabbyWallet,
  walletConnectWallet,
  coinbaseWallet,
} from "@rainbow-me/rainbowkit/wallets";
import { activeChain } from "@/lib/chain/config";

const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;

let config: Config | undefined;

/**
 * wagmi config is created lazily on the client. WalletConnect is only enabled when a project id is set;
 * injected wallets (MetaMask, Rabby, etc.) always work.
 */
export function getWagmiConfig(): Config {
  if (config) return config;
  const connectors = projectId
    ? connectorsForWallets(
        [
          { groupName: "Recommended", wallets: [metaMaskWallet, rabbyWallet, injectedWallet] },
          { groupName: "More", wallets: [walletConnectWallet, coinbaseWallet] },
        ],
        { appName: "PairFi", projectId },
      )
    : [injected()];
  config = createConfig({
    chains: [activeChain],
    connectors,
    transports: { [activeChain.id]: http(activeChain.rpcUrls.default.http[0]) },
    ssr: true,
  });
  return config;
}
