import { http, createConfig, type Config, type CreateConnectorFn } from "wagmi";
import { injected } from "wagmi/connectors";
import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import { injectedWallet, metaMaskWallet, rabbyWallet, walletConnectWallet, coinbaseWallet } from "@rainbow-me/rainbowkit/wallets";
import { activeChain, isLocalChain } from "@/lib/chain/config";
import { devWallet } from "@/lib/dev-wallet";

const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;
const enableDevWallet = process.env.NEXT_PUBLIC_ENABLE_DEV_WALLET === "true" && isLocalChain;

let config: Config | undefined;

/**
 * wagmi config is created lazily on the client. WalletConnect is only enabled when a project id is set;
 * injected wallets (MetaMask, Rabby, etc.) always work. The Anvil dev wallet is local-chain only.
 * Hosted Preview `activeChain` is Robinhood testnet 46630 — never Local Anvil.
 */
export function getWagmiConfig(): Config {
  if (config) return config;
  const base: CreateConnectorFn[] = projectId
    ? connectorsForWallets(
        [
          { groupName: "Recommended", wallets: [metaMaskWallet, rabbyWallet, injectedWallet] },
          { groupName: "More", wallets: [walletConnectWallet, coinbaseWallet] },
        ],
        { appName: "PairFi", projectId },
      )
    : [injected()];
  const connectors = enableDevWallet ? [devWallet({ chain: activeChain }), ...base] : base;
  config = createConfig({
    chains: [activeChain],
    connectors,
    transports: { [activeChain.id]: http(activeChain.rpcUrls.default.http[0]) },
    ssr: true,
  });
  return config;
}

export const devWalletEnabled = enableDevWallet;
