import { http, createConfig, createStorage, type Config, type CreateConnectorFn } from "wagmi";
import { injected } from "wagmi/connectors";
import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import { injectedWallet, metaMaskWallet, rabbyWallet, walletConnectWallet, coinbaseWallet } from "@rainbow-me/rainbowkit/wallets";
import { activeChain, isLocalChain } from "@/lib/chain/config";
import { devWallet } from "@/lib/dev-wallet";
import { connectorChains } from "@/lib/wallet/chains";

const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;
const enableDevWallet = process.env.NEXT_PUBLIC_ENABLE_DEV_WALLET === "true" && isLocalChain;

const configs = new Map<boolean, Config>();

/**
 * wagmi config is created lazily on the client. WalletConnect is only enabled when a project id is set;
 * injected wallets (MetaMask, Rabby, etc.) always work. The Anvil dev wallet is local-chain only.
 */
export function getWagmiConfig(admin = false): Config {
  const existing = configs.get(admin);
  if (existing) return existing;
  const base: CreateConnectorFn[] = projectId
    ? connectorsForWallets(
        [
          { groupName: "Recommended", wallets: [metaMaskWallet, rabbyWallet, injectedWallet] },
          { groupName: "More", wallets: [walletConnectWallet, coinbaseWallet] },
        ],
        { appName: "PairFi", projectId },
      )
    : [injected()];
  const connectors = enableDevWallet && !admin ? [devWallet({ chain: activeChain }), ...base] : base;
  const chains = connectorChains(admin);
  const config = createConfig({
    storage: createStorage({ key: admin ? "pairfi.admin.external" : "pairfi.external", storage: typeof window === "undefined" ? undefined : window.localStorage }),
    chains,
    connectors,
    transports: Object.fromEntries(chains.map((chain) => [chain.id, http(chain.rpcUrls.default.http[0])])),
    ssr: true,
  });
  configs.set(admin, config);
  return config;
}

export const devWalletEnabled = enableDevWallet;
